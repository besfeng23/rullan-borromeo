import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Real committed portal SQL and PostgreSQL roles/RLS; only Supabase Auth's
// users/claim helpers are supplied locally. No hosted identity or data is used.
const migrations = [
  "calibugan_portal_schema.sql",
  "calibugan_portal_enrollment_gate.sql",
  "calibugan_persistent_office_and_release_gate.sql",
  "calibugan_intake_recipient_enrollment.sql",
  "calibugan_matter_document_register.sql",
  "calibugan_authorized_case_search.sql",
  "calibugan_scoped_matter_detail.sql",
  "calibugan_password_only_account_gate.sql",
];
const ids = Object.fromEntries(
  ["dual", "author", "client", "wrong", "review", "outsider", "inactive", "unverified"]
    .map((name, i) => [name, `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`]),
);
const denied = (error) => error.code === "42501";
const value = async (db, sql, args = []) => (await db.query(sql, args)).rows[0].value;

describe("explicit live client capability · committed SQL and RLS", { concurrency: false }, () => {
  let pg, beforeMembers, afterMembers, defaultFlags, reviewBefore, reviewAfter;
  let ownCase, receivedCase, pendingCase, updateToDual, documentToDual;
  let outboundToClient, unrelatedToClient, reviewRelease, fileId;

  const actor = (id, fn, { role = "authenticated", claims = {} } = {}) => {
    assert.ok(["authenticated", "anon"].includes(role));
    return pg.transaction(async (tx) => {
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({ sub: id, role, aal: "aal1", is_anonymous: false, ...claims }),
      ]);
      await tx.exec(`SET LOCAL ROLE ${role}`);
      return fn(tx);
    });
  };
  const officeAction = (id, op, input, scope = "live") => actor(id, (tx) => value(tx,
    "SELECT public.calibugan_portal_office_action($1,$2,$3::jsonb) AS value",
    [scope, op, JSON.stringify(input)]));
  const clientRecords = (id, scope = "live") => actor(id, (tx) => value(tx,
    "SELECT public.calibugan_portal_client($1) AS value", [scope]));
  const document = (id, release, scope = "live") => actor(id, (tx) => value(tx,
    "SELECT public.calibugan_portal_document($1,$2) AS value", [scope, release]));
  const access = (id) => actor(id, (tx) => value(tx,
    "SELECT public.calibugan_portal_access() AS value"));
  const office = (id, scope = "live") => actor(id, (tx) => value(tx,
    "SELECT public.calibugan_portal_office($1) AS value", [scope]));
  const recipientIds = (id, scope = "live") => actor(id, async (tx) =>
    (await tx.query("SELECT user_id FROM calibugan_portal.recipients($1)", [scope])).rows.map((r) => r.user_id));
  const publish = (owner, recipient, caseId, { confirmed = true, title = "Fictional approved update" } = {}) => actor(owner, (tx) => value(tx,
    "SELECT public.calibugan_portal_publish_case($1,$2,'update',$3,$4,$5,NULL,NULL,NULL,$6,$7) AS value",
    ["live", recipient, title, "A deliberately approved synthetic snapshot.", caseId, confirmed, randomUUID()]));
  const publishFile = () => actor(ids.author, (tx) => value(tx,
    "SELECT public.calibugan_portal_publish_file('live',$1,$2,$3,$4,$5,true,$6) AS value",
    [ids.dual, "Fictional approved document", "Only this document was approved.", receivedCase, fileId, randomUUID()]));
  async function createCase(owner, recipient, engage = true) {
    const id = randomUUID();
    await officeAction(owner, "case.create", {
      id, recipient, reference: `QA-${id.slice(0, 8)}`, title: `Fictional matter ${id.slice(0, 8)}`,
      category: "Synthetic test", parties: "Fictional Alpha and Beta", summary: "Owner-only intake notes.",
    });
    if (engage) {
      await officeAction(owner, "case.transition", { caseId: id, expected: "pending_conflict", stage: "conflict_cleared", reason: "Synthetic conflict decision." });
      await officeAction(owner, "case.transition", { caseId: id, expected: "conflict_cleared", stage: "engaged", reason: "Separate synthetic engagement decision." });
    }
    return id;
  }

  before(async () => {
    pg = new PGlite();
    await pg.exec(`
      CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE anon NOLOGIN;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (
        id uuid PRIMARY KEY, email_confirmed_at timestamptz,
        deleted_at timestamptz, banned_until timestamptz,
        is_anonymous boolean NOT NULL DEFAULT false
      );
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
      $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT nullif(auth.jwt()->>'sub','')::uuid
      $$;
      GRANT USAGE ON SCHEMA auth TO authenticated,anon;
    `);
    for (const name of migrations) await pg.exec(await readFile(`supabase/${name}`, "utf8"));
    for (const [name, id] of Object.entries(ids)) {
      await pg.query("INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,$2)",
        [id, name === "unverified" ? null : "2026-12-08T00:00:00Z"]);
    }
    for (const [name, scope, role, active] of [
      ["dual", "review", "review_operator", true],
      ["dual", "live", "attorney", true],
      ["author", "live", "attorney", true],
      ["client", "live", "client", true],
      ["wrong", "live", "client", true],
      ["review", "review", "review_operator", true],
      ["inactive", "live", "attorney", false],
      ["unverified", "live", "attorney", true],
    ]) await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,active) VALUES($1,$2,$3,$4,$5)",
      [scope, ids[name], role, `Fictional ${name} ${scope}`, active]);

    ownCase = await createCase(ids.dual, ids.client);
    reviewRelease = await actor(ids.review, (tx) => value(tx,
      "SELECT public.calibugan_portal_publish('review',$1,'update','Fictional review','Review-only notice','Synthetic review record.',NULL,NULL,NULL,true) AS value", [ids.dual]));
    beforeMembers = (await pg.query("SELECT scope,user_id,role,display_name,active FROM calibugan_portal.memberships ORDER BY scope,user_id")).rows;
    reviewBefore = await clientRecords(ids.dual, "review");
    await pg.exec(await readFile("supabase/calibugan_explicit_live_client_access.sql", "utf8"));
    afterMembers = (await pg.query("SELECT scope,user_id,role,display_name,active FROM calibugan_portal.memberships ORDER BY scope,user_id")).rows;
    defaultFlags = (await pg.query("SELECT client_access FROM calibugan_portal.memberships")).rows;
    reviewAfter = await clientRecords(ids.dual, "review");

    // This local installation grant is deliberately separate from the migration.
    await pg.query("UPDATE calibugan_portal.memberships SET client_access=true WHERE scope='live' AND user_id IN ($1,$2,$3)",
      [ids.dual, ids.inactive, ids.unverified]);
    receivedCase = await createCase(ids.author, ids.dual);
    pendingCase = await createCase(ids.author, ids.dual, false);
    const unrelatedCase = await createCase(ids.author, ids.client);
    await officeAction(ids.author, "entry.add", { id: randomUUID(), caseId: receivedCase, kind: "note", title: "Private strategy", body: "Never included in the client projection." });
    fileId = randomUUID();
    await actor(ids.author, (tx) => value(tx,
      "SELECT public.calibugan_portal_resource_action('live','file.add',$1::jsonb) AS value",
      [JSON.stringify({ id: fileId, caseId: receivedCase, name: "fictional-approved.pdf", mime: "application/pdf", base64: "JVBERi0xLjQKJUVPRgo=" })]));
    updateToDual = await publish(ids.author, ids.dual, receivedCase);
    documentToDual = await publishFile();
    outboundToClient = await publish(ids.dual, ids.client, ownCase);
    unrelatedToClient = await publish(ids.author, ids.client, unrelatedCase);
  });
  after(async () => { if (pg) await pg.close(); });

  test("clean migration replay preserves memberships/review records and grants no capability by default", () => {
    assert.deepEqual(afterMembers, beforeMembers);
    assert.ok(defaultFlags.length > 0 && defaultFlags.every((r) => r.client_access === false));
    assert.deepEqual(reviewAfter, reviewBefore);
    assert.deepEqual(reviewAfter.map((r) => r.id), [reviewRelease]);
  });

  test("only a live attorney row may hold the flag and callers cannot grant themselves access", async () => {
    for (const [scope, id] of [["live", ids.client], ["review", ids.review]]) {
      await assert.rejects(pg.query("UPDATE calibugan_portal.memberships SET client_access=true WHERE scope=$1 AND user_id=$2", [scope, id]),
        (error) => error.code === "23514");
    }
    await assert.rejects(actor(ids.author, (tx) => tx.query("UPDATE calibugan_portal.memberships SET client_access=true WHERE user_id=$1", [ids.author])), denied);
  });

  test("access projection exposes only the current active memberships and explicit boolean capability", async () => {
    const own = await access(ids.dual);
    assert.deepEqual(own.map((m) => [m.scope, m.role, m.client_access]), [
      ["live", "attorney", true], ["review", "review_operator", false],
    ]);
    assert.equal((await access(ids.author))[0].client_access, false);
    assert.equal((await access(ids.client))[0].client_access, false);
    assert.deepEqual(await access(ids.inactive), []);
    const direct = await actor(ids.dual, async (tx) => {
      assert.equal(await value(tx, "SELECT current_user::text AS value"), "authenticated");
      return (await tx.query("SELECT user_id FROM calibugan_portal.memberships")).rows;
    });
    assert.equal(direct.length, 2);
    assert.ok(direct.every((r) => r.user_id === ids.dual));
  });

  test("dual access sees its own approved incoming snapshots, excluding outbound and unrelated releases", async () => {
    const records = await clientRecords(ids.dual);
    assert.deepEqual(records.map((r) => r.id).sort(), [updateToDual, documentToDual].sort());
    assert.ok(!records.some((r) => [outboundToClient, unrelatedToClient, reviewRelease].includes(r.id)));
    assert.ok(!JSON.stringify(records).includes("Private strategy"));
    assert.equal((await document(ids.dual, documentToDual)).base64, "JVBERi0xLjQKJUVPRgo=");
    assert.equal(await document(ids.wrong, documentToDual), null);
    assert.equal(await document(ids.author, documentToDual), null);
    assert.deepEqual(await clientRecords(ids.wrong), []);
    assert.deepEqual((await clientRecords(ids.client)).map((r) => r.id).sort(), [outboundToClient, unrelatedToClient].sort());
  });

  test("recipient access does not open another attorney's office, raw file or internal mutation path", async () => {
    const own = await office(ids.dual);
    assert.deepEqual(own.cases.map((c) => c.id), [ownCase]);
    assert.deepEqual(own.files, []);
    const detail = await actor(ids.dual, (tx) => value(tx,
      "SELECT public.calibugan_portal_case_detail('live',$1) AS value", [receivedCase]));
    assert.deepEqual(detail.cases, []);
    assert.equal(await actor(ids.dual, (tx) => value(tx,
      "SELECT public.calibugan_portal_file('live',$1) AS value", [fileId])), null);
    await assert.rejects(officeAction(ids.dual, "entry.add", { id: randomUUID(), caseId: receivedCase, kind: "note", title: "Forbidden", body: "Wrong owner." }), denied);
    await assert.rejects(office(ids.client), denied);
    await assert.rejects(actor(ids.client, (tx) => tx.query("SELECT * FROM calibugan_portal.office_cases")), denied);
  });

  test("direct release reads obey RLS and direct release writes cannot bypass approval", async () => {
    const visible = await actor(ids.dual, async (tx) => (await tx.query("SELECT id FROM calibugan_portal.releases")).rows.map((r) => r.id));
    assert.ok(visible.includes(updateToDual) && visible.includes(outboundToClient));
    assert.ok(!visible.includes(unrelatedToClient));
    assert.deepEqual(await actor(ids.wrong, async (tx) => (await tx.query("SELECT id FROM calibugan_portal.releases")).rows), []);
    await assert.rejects(actor(ids.dual, (tx) => tx.query(
      "INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body) VALUES('live',$1,$1,'update','Forbidden','Unapproved','Unapproved')", [ids.dual])), denied);
    await assert.rejects(publish(ids.author, ids.dual, receivedCase, { confirmed: false }), denied);
    await assert.rejects(publish(ids.author, ids.dual, pendingCase), denied);
    await assert.rejects(publish(ids.author, ids.client, receivedCase), denied);
  });

  test("wrong scope, missing membership, anonymous and unverified identities remain denied", async () => {
    assert.deepEqual(await clientRecords(ids.review), []);
    await assert.rejects(office(ids.review), denied);
    assert.equal(await document(ids.dual, documentToDual, "review"), null);
    assert.deepEqual((await clientRecords(ids.dual, "review")).map((r) => r.id), [reviewRelease]);
    assert.deepEqual(await access(ids.outsider), []);
    assert.deepEqual(await access(ids.unverified), []);
    assert.deepEqual(await actor(ids.dual, (tx) => value(tx, "SELECT public.calibugan_portal_access() AS value"), { claims: { aal: "aal0" } }), []);
    await assert.rejects(actor(ids.dual, (tx) => value(tx, "SELECT public.calibugan_portal_access() AS value"), { role: "anon" }), denied);
    assert.equal(await actor(ids.client, (tx) => value(tx,
      "SELECT calibugan_portal.can_receive('live',$1) AS value", [ids.dual])), false);
    assert.deepEqual(await recipientIds(ids.client), []);
    const recipients = await recipientIds(ids.author);
    assert.ok(recipients.includes(ids.dual) && recipients.includes(ids.client));
    assert.ok(!recipients.includes(ids.author) && !recipients.includes(ids.review) && !recipients.includes(ids.inactive));
  });

  test("capability revocation takes effect on the next read/download without removing office or review access", async () => {
    await pg.query("UPDATE calibugan_portal.memberships SET client_access=false WHERE scope='live' AND user_id=$1", [ids.dual]);
    try {
      assert.equal((await access(ids.dual)).find((m) => m.scope === "live").client_access, false);
      assert.deepEqual(await clientRecords(ids.dual), []);
      assert.equal(await document(ids.dual, documentToDual), null);
      assert.ok(!(await recipientIds(ids.author)).includes(ids.dual));
      await assert.rejects(publish(ids.author, ids.dual, receivedCase), denied);
      assert.deepEqual((await office(ids.dual)).cases.map((c) => c.id), [ownCase]);
      assert.deepEqual((await clientRecords(ids.dual, "review")).map((r) => r.id), [reviewRelease]);
    } finally {
      await pg.query("UPDATE calibugan_portal.memberships SET client_access=true WHERE scope='live' AND user_id=$1", [ids.dual]);
    }
  });

  test("live membership deactivation denies both live views while leaving the separate review grant intact", async () => {
    await pg.query("UPDATE calibugan_portal.memberships SET active=false WHERE scope='live' AND user_id=$1", [ids.dual]);
    try {
      assert.deepEqual((await access(ids.dual)).map((m) => m.scope), ["review"]);
      assert.deepEqual(await clientRecords(ids.dual), []);
      assert.equal(await document(ids.dual, documentToDual), null);
      await assert.rejects(office(ids.dual), denied);
      assert.deepEqual((await clientRecords(ids.dual, "review")).map((r) => r.id), [reviewRelease]);
    } finally {
      await pg.query("UPDATE calibugan_portal.memberships SET active=true WHERE scope='live' AND user_id=$1", [ids.dual]);
    }
  });

  test("release revocation stops future downloads without granting recipient authority over the author's records", async () => {
    const release = await publishFile();
    assert.ok(await document(ids.dual, release));
    assert.equal(await actor(ids.dual, (tx) => value(tx,
      "SELECT public.calibugan_portal_revoke('live',$1,true) AS value", [release])), false);
    assert.equal(await actor(ids.author, (tx) => value(tx,
      "SELECT public.calibugan_portal_revoke('live',$1,true) AS value", [release])), true);
    assert.equal(await document(ids.dual, release), null);
    assert.ok(!(await clientRecords(ids.dual)).some((r) => r.id === release));
    assert.ok(await document(ids.dual, documentToDual));
  });

  test("additive rollback denies the new recipient capability while preserving client/review access and records", async () => {
    const counts = () => pg.query("SELECT (SELECT count(*) FROM calibugan_portal.memberships)::int AS memberships,(SELECT count(*) FROM calibugan_portal.office_cases)::int AS cases,(SELECT count(*) FROM calibugan_portal.releases)::int AS releases");
    const before = (await counts()).rows;
    await pg.exec(await readFile("supabase/rollback/calibugan_explicit_live_client_access.sql", "utf8"));
    assert.deepEqual((await counts()).rows, before);
    assert.equal(await value(pg, "SELECT client_access AS value FROM calibugan_portal.memberships WHERE scope='live' AND user_id=$1", [ids.dual]), true);
    assert.equal((await access(ids.dual)).find((m) => m.scope === "live").client_access, false);
    assert.deepEqual(await clientRecords(ids.dual), []);
    assert.equal(await document(ids.dual, documentToDual), null);
    assert.ok(!(await recipientIds(ids.author)).includes(ids.dual));
    assert.deepEqual((await office(ids.dual)).cases.map((c) => c.id), [ownCase]);
    assert.deepEqual((await clientRecords(ids.dual, "review")).map((r) => r.id), [reviewRelease]);
    assert.deepEqual((await clientRecords(ids.client)).map((r) => r.id).sort(), [outboundToClient, unrelatedToClient].sort());
  });
});
