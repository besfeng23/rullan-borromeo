import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const migrations = [
  "calibugan_portal_schema.sql", "calibugan_portal_enrollment_gate.sql",
  "calibugan_persistent_office_and_release_gate.sql", "calibugan_intake_recipient_enrollment.sql",
  "calibugan_matter_document_register.sql", "calibugan_authorized_case_search.sql",
  "calibugan_scoped_matter_detail.sql", "calibugan_password_only_account_gate.sql",
  "calibugan_explicit_live_client_access.sql",
];
const ids = Object.fromEntries(["author", "other", "new", "wrong", "inactive", "unverified", "staff", "review", "client"]
  .map((n, i) => [n, `20000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`]));
const address = name => `${name}@example.test`;
const hash = () => createHash("sha256").update(randomUUID()).digest("hex");
const denied = e => e.code === "42501";
const scalar = async (db, sql, args = []) => (await db.query(sql, args)).rows[0].value;

describe("recipient invitations and one-use recovery proofs · committed SQL", { concurrency: false }, () => {
  let pg, beforeMembers, afterMembers;
  const actor = (name, fn, { role = "authenticated", claims = {} } = {}) => pg.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({
      sub: ids[name] || null, role, aal: "aal1", is_anonymous: false, ...claims,
    })]);
    await tx.exec(`SET LOCAL ROLE ${role}`);
    return fn(tx);
  });
  const action = (name, op, input, scope = "live") => actor(name, tx => scalar(tx,
    "SELECT public.calibugan_portal_office_action($1,$2,$3::jsonb) AS value", [scope, op, JSON.stringify(input)]));
  async function matter(owner = "author", stage = "engaged", recipient = null, scope = "live") {
    const id = randomUUID();
    await action(owner, "case.create", { id, recipient, reference: id.slice(0, 8), title: "Fictional invitation matter",
      category: "Test", parties: "Fictional parties", summary: "Private intake note, never in an invitation." }, scope);
    if (stage !== "pending_conflict") await action(owner, "case.transition", {
      caseId: id, expected: "pending_conflict", stage: "conflict_cleared", reason: "Synthetic conflict decision.",
    }, scope);
    if (stage === "engaged") await action(owner, "case.transition", {
      caseId: id, expected: "conflict_cleared", stage: "engaged", reason: "Synthetic engagement decision.",
    }, scope);
    return id;
  }
  const create = (owner, caseId, recipient = "new", { scope = "live", verifier = hash(), request = randomUUID(), confirmed = true } = {}) =>
    actor(owner, async tx => ({ ...(await scalar(tx,
      "SELECT public.calibugan_portal_invitation_create($1,$2,$3,$4,$5,$6) AS value",
      [scope, caseId, address(recipient), verifier, request, confirmed])), verifier, request, caseId }));
  const check = (inv, recipient = "new", forEmail = false) => actor(null, tx => scalar(tx,
    "SELECT public.calibugan_portal_invitation_check($1,$2,$3) AS value", [inv.verifier, address(recipient), forEmail]), { role: "anon" });
  const accept = (inv, name = "new", consent = true) => actor(name, tx => scalar(tx,
    "SELECT public.calibugan_portal_invitation_accept($1,$2,$3) AS value", [inv.verifier, `Fictional ${name}`, consent]));
  const begin = (name, kind, verifier, inv = null, claims = {}) => actor(name, tx => scalar(tx,
    "SELECT public.calibugan_portal_finish_begin($1,$2,$3) AS value", [kind, verifier, inv?.verifier || null]), { claims });
  const claim = (name, verifier) => actor(name, tx => scalar(tx,
    "SELECT public.calibugan_portal_finish_claim($1) AS value", [verifier]));
  const amr = method => ({ amr: [{ method, timestamp: Math.floor(Date.now() / 1000) }] });

  before(async () => {
    pg = new PGlite();
    await pg.exec(`
      CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,email_confirmed_at timestamptz,
        deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated,anon;
    `);
    for (const name of migrations) await pg.exec(await readFile(`supabase/${name}`, "utf8"));
    for (const [name, id] of Object.entries(ids)) await pg.query(
      "INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,$3)",
      [id, address(name), name === "unverified" ? null : new Date()]);
    for (const [name, role, scope, active] of [
      ["author", "attorney", "live", true], ["other", "attorney", "live", true],
      ["staff", "attorney", "live", true], ["inactive", "client", "live", false],
      ["review", "review_operator", "review", true], ["client", "client", "live", true],
    ]) await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,active) VALUES($1,$2,$3,$4,$5)",
      [scope, ids[name], role, `Fictional ${name}`, active]);
    beforeMembers = (await pg.query("SELECT * FROM calibugan_portal.memberships ORDER BY scope,user_id")).rows;
    await pg.exec(await readFile("supabase/calibugan_client_onboarding.sql", "utf8"));
    afterMembers = (await pg.query("SELECT * FROM calibugan_portal.memberships ORDER BY scope,user_id")).rows;
  });
  after(async () => { if (pg) await pg.close(); });

  test("migration preserves every membership and keeps verifier, proof and audit tables private", async () => {
    assert.deepEqual(afterMembers, beforeMembers);
    for (const role of ["anon", "authenticated"]) for (const table of ["client_invitations", "client_invitation_events", "onboarding_finishes"])
      await assert.rejects(actor("author", tx => tx.query(`SELECT * FROM calibugan_portal.${table}`), { role }), denied);
    await assert.rejects(actor("author", tx => tx.query("SELECT calibugan_portal.invitation_valid($1)", [randomUUID()])), denied);
    await assert.rejects(actor("author", tx => tx.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('live',$1,'attorney','Denied')", [ids.new])), denied);
  });

  test("only the current owner can approve an invitation after conflict clearance", async () => {
    const pending = await matter("author", "pending_conflict"), ready = await matter();
    await assert.rejects(create("author", pending), denied);
    for (const name of ["other", "client", "new", "review"]) await assert.rejects(create(name, ready), denied);
    await assert.rejects(create("author", ready, "new", { confirmed: false }), denied);
    await assert.rejects(create("author", ready, "new", { scope: "review" }), denied);
    const assigned = await matter("author", "engaged", ids.client);
    await assert.rejects(create("author", assigned), denied);
    const inv = await create("author", ready);
    const listed = await actor("author", tx => scalar(tx,
      "SELECT public.calibugan_portal_invitation_list('live',$1) AS value", [ready]));
    assert.equal(listed[0].id, inv.id);
    assert.equal(listed[0].state, "pending");
    assert.equal("verifier" in listed[0], false);
    await assert.rejects(actor("other", tx => scalar(tx,
      "SELECT public.calibugan_portal_invitation_list('live',$1) AS value", [ready])), denied);
  });

  test("exact retry is idempotent and a changed request cannot replace the recipient", async () => {
    const inv = await create("author", await matter());
    assert.equal((await create("author", inv.caseId, "new", inv)).id, inv.id);
    await assert.rejects(create("author", inv.caseId, "wrong", inv), e => e.code === "23505");
    await assert.rejects(create("author", inv.caseId), e => e.code === "23505");
    assert.equal((await pg.query("SELECT event FROM calibugan_portal.client_invitation_events WHERE invitation_id=$1", [inv.id])).rows.length, 1);
  });

  test("anonymous preflight requires both secret verifier and exact email and only returns scope/expiry", async () => {
    const inv = await create("author", await matter());
    assert.deepEqual(Object.keys(await check(inv)).sort(), ["expiresAt", "scope"]);
    await assert.rejects(check(inv, "wrong"), denied);
    await assert.rejects(check({ ...inv, verifier: hash() }), denied);
    await check(inv, "new", true);
    await assert.rejects(check(inv, "new", true), e => e.code === "P0001");
    assert.equal((await check(inv)).scope, "live");
    await assert.rejects(actor(null, tx => scalar(tx,
      "SELECT public.calibugan_portal_invitation_accept($1,'Denied',true) AS value", [inv.verifier]), { role: "anon" }), denied);
  });

  test("wrong email, unverified identity, missing consent and deactivated issuer fail before any grant", async () => {
    const inv = await create("author", await matter());
    await assert.rejects(accept(inv, "wrong"), denied);
    await assert.rejects(accept(inv, "new", false), denied);
    const unverified = await create("author", await matter(), "unverified");
    await assert.rejects(accept(unverified, "unverified"), denied);
    await pg.query("UPDATE calibugan_portal.memberships SET active=false WHERE user_id=$1", [ids.author]);
    try { await assert.rejects(check(inv), denied); await assert.rejects(accept(inv), denied); }
    finally { await pg.query("UPDATE calibugan_portal.memberships SET active=true WHERE user_id=$1", [ids.author]); }
    assert.equal(await scalar(pg, "SELECT count(*)::int AS value FROM calibugan_portal.memberships WHERE user_id=$1", [ids.new]), 0);
  });

  test("acceptance grants client only, binds one matter and exposes only separately approved snapshots", async () => {
    const inv = await create("author", await matter());
    assert.deepEqual(await accept(inv), { scope: "live", state: "accepted" });
    const member = (await pg.query("SELECT role,active,client_access,display_name FROM calibugan_portal.memberships WHERE scope='live' AND user_id=$1", [ids.new])).rows[0];
    assert.deepEqual(member, { role: "client", active: true, client_access: false, display_name: "Fictional new" });
    assert.equal(await scalar(pg, "SELECT recipient_id AS value FROM calibugan_portal.office_cases WHERE id=$1", [inv.caseId]), ids.new);
    assert.deepEqual(await actor("new", tx => scalar(tx, "SELECT public.calibugan_portal_client('live') AS value")), []);
    await assert.rejects(actor("new", tx => scalar(tx, "SELECT public.calibugan_portal_office('live') AS value")), denied);
    const release = await actor("author", tx => scalar(tx,
      "SELECT public.calibugan_portal_publish_case('live',$1,'update','Approved update','Only approved content.',$2,NULL,NULL,NULL,true,$3) AS value",
      [ids.new, inv.caseId, randomUUID()]));
    const records = await actor("new", tx => scalar(tx, "SELECT public.calibugan_portal_client('live') AS value"));
    assert.deepEqual(records.map(x => x.id), [release]);
    assert.equal(JSON.stringify(records).includes("Private intake"), false);
    await assert.rejects(accept(inv), denied);
    await assert.rejects(check(inv), denied);
    assert.equal(await actor("author", tx => scalar(tx,
      "SELECT public.calibugan_portal_invitation_revoke('live',$1,true) AS value", [inv.id])), false);
    assert.equal(await actor("new", tx => scalar(tx, "SELECT public.calibugan_portal_enrolled() AS value")), true);
    assert.deepEqual((await pg.query("SELECT event FROM calibugan_portal.client_invitation_events WHERE invitation_id=$1 ORDER BY id", [inv.id])).rows.map(x => x.event), ["created", "accepted"]);
  });

  test("existing inactive membership or staff role cannot be reactivated or upgraded by an invitation", async () => {
    for (const name of ["inactive", "staff"]) {
      const inv = await create("author", await matter(), name);
      const before = (await pg.query("SELECT * FROM calibugan_portal.memberships WHERE user_id=$1", [ids[name]])).rows;
      await assert.rejects(accept(inv, name), denied);
      assert.deepEqual((await pg.query("SELECT * FROM calibugan_portal.memberships WHERE user_id=$1", [ids[name]])).rows, before);
      assert.equal(await scalar(pg, "SELECT recipient_id AS value FROM calibugan_portal.office_cases WHERE id=$1", [inv.caseId]), null);
    }
  });

  test("an already approved dual-access account keeps its exact membership on acceptance", async () => {
    await pg.query("UPDATE calibugan_portal.memberships SET client_access=true WHERE user_id=$1", [ids.staff]);
    const before = (await pg.query("SELECT * FROM calibugan_portal.memberships WHERE user_id=$1", [ids.staff])).rows;
    const inv = await create("author", await matter(), "staff");
    assert.deepEqual(await accept(inv, "staff"), { scope: "live", state: "accepted" });
    assert.deepEqual((await pg.query("SELECT * FROM calibugan_portal.memberships WHERE user_id=$1", [ids.staff])).rows, before);
    assert.equal(await scalar(pg, "SELECT recipient_id AS value FROM calibugan_portal.office_cases WHERE id=$1", [inv.caseId]), ids.staff);
  });

  test("revoked, expired, reassigned and closed matters cannot be redeemed", async () => {
    const revoked = await create("author", await matter());
    assert.equal(await actor("other", tx => scalar(tx,
      "SELECT public.calibugan_portal_invitation_revoke('live',$1,true) AS value", [revoked.id])), false);
    assert.equal(await actor("author", tx => scalar(tx,
      "SELECT public.calibugan_portal_invitation_revoke('live',$1,true) AS value", [revoked.id])), true);
    await assert.rejects(check(revoked), denied);
    const expired = await create("author", await matter());
    await pg.query("UPDATE calibugan_portal.client_invitations SET created_at=clock_timestamp()-interval '8 days',expires_at=clock_timestamp()-interval '1 day' WHERE id=$1", [expired.id]);
    await assert.rejects(accept(expired), denied);
    const replacement = await create("author", expired.caseId);
    assert.notEqual(replacement.id, expired.id);
    const reassigned = await create("author", await matter());
    await action("author", "case.recipient", { caseId: reassigned.caseId, recipient: ids.client, reason: "Separate approved recipient." });
    await assert.rejects(accept(reassigned), denied);
    const closed = await create("author", await matter());
    await action("author", "case.transition", { caseId: closed.caseId, expected: "engaged", stage: "closed", reason: "Matter closed." });
    await assert.rejects(check(closed), denied);
  });

  test("review invitation stays in review and never grants live or operator access", async () => {
    const inv = await create("review", await matter("review", "engaged", null, "review"), "wrong", { scope: "review" });
    assert.deepEqual(await accept(inv, "wrong"), { scope: "review", state: "accepted" });
    const rows = (await pg.query("SELECT scope,role FROM calibugan_portal.memberships WHERE user_id=$1", [ids.wrong])).rows;
    assert.deepEqual(rows, [{ scope: "review", role: "client" }]);
  });

  test("recovery proof requires fresh recovery AMR and current approved membership", async () => {
    for (const claims of [{}, amr("password"), { amr: [{ method: "recovery", timestamp: 1 }] }, { amr: { method: "recovery" } }])
      await assert.rejects(begin("author", "recovery", hash(), null, claims), denied);
    await assert.rejects(begin("unverified", "recovery", hash(), null, amr("recovery")), denied);
    await assert.rejects(begin("inactive", "recovery", hash(), null, amr("recovery")), denied);
    const proof = hash();
    assert.equal(await begin("author", "recovery", proof, null, amr("recovery")), true);
    await assert.rejects(claim("other", proof), denied);
    assert.equal(await claim("author", proof), true);
    await assert.rejects(claim("author", proof), denied);
  });

  test("invitation proof requires matching verified identity and becomes unusable on revocation or expiry", async () => {
    const inv = await create("author", await matter(), "client"), proof = hash();
    await assert.rejects(begin("new", "invitation", hash(), inv, amr("otp")), denied);
    await assert.rejects(begin("client", "invitation", hash(), inv, amr("password")), denied);
    assert.equal(await begin("client", "invitation", proof, inv, amr("magiclink")), true);
    await actor("author", tx => scalar(tx, "SELECT public.calibugan_portal_invitation_revoke('live',$1,true) AS value", [inv.id]));
    await assert.rejects(claim("client", proof), denied);
    const expired = hash();
    await begin("other", "recovery", expired, null, amr("recovery"));
    await pg.query("UPDATE calibugan_portal.onboarding_finishes SET expires_at=clock_timestamp()-interval '1 second' WHERE verifier=$1", [expired]);
    await assert.rejects(claim("other", expired), denied);
    const revokedAccount = hash();
    await begin("other", "recovery", revokedAccount, null, amr("recovery"));
    await pg.query("UPDATE calibugan_portal.memberships SET active=false WHERE user_id=$1", [ids.other]);
    try { await assert.rejects(claim("other", revokedAccount), denied); }
    finally { await pg.query("UPDATE calibugan_portal.memberships SET active=true WHERE user_id=$1", [ids.other]); }
  });

  test("rollback disables every new path while preserving enrollments and consent audit", async () => {
    const inv = await create("author", await matter(), "client");
    const members = (await pg.query("SELECT * FROM calibugan_portal.memberships ORDER BY scope,user_id")).rows;
    const audit = (await pg.query("SELECT * FROM calibugan_portal.client_invitation_events ORDER BY id")).rows;
    await pg.exec(await readFile("supabase/rollback/calibugan_client_onboarding.sql", "utf8"));
    await assert.rejects(check(inv), denied);
    await assert.rejects(accept(inv, "client"), denied);
    await assert.rejects(begin("author", "recovery", hash(), null, amr("recovery")), denied);
    assert.deepEqual((await pg.query("SELECT * FROM calibugan_portal.memberships ORDER BY scope,user_id")).rows, members);
    assert.deepEqual((await pg.query("SELECT * FROM calibugan_portal.client_invitation_events ORDER BY id")).rows, audit);
    assert.equal(await actor("author", tx => scalar(tx, "SELECT public.calibugan_portal_enrolled() AS value")), true);
  });
});
