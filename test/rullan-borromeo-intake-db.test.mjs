import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const key = randomBytes(32).toString("base64url");
const digest = value => createHash("sha256").update(value).digest("hex");
const legacy = "calibugan";
const firm = "rullan_borromeo";
const owners = { [legacy]: randomUUID(), [firm]: randomUUID() };
const sample = {
  name: "Fictional requester", email: "test@example.invalid", phone: "", category: "Other",
  parties: "", summary: "Synthetic consultation for database verification.", consent: true,
};

describe("Rullan-Borromeo and legacy consultation inboxes", { concurrency: false }, () => {
  let db, historical;
  const migrate = async name => db.exec(await readFile("supabase/" + name + ".sql", "utf8"));
  async function as(role, owner, statement, args = []) {
    return db.transaction(async tx => {
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({ role, sub: owner || null, aal: "aal2", is_anonymous: false })
      ]);
      await tx.exec("SET LOCAL ROLE " + role);
      const result = await tx.query(statement, args);
      return result.rows[0]?.value;
    });
  }
  const ready = (route, secret = key) =>
    as("anon", null, `SELECT public.${route}_public_inquiry_ready($1) AS value`, [secret]);
  const submit = (route, id = randomUUID(), payload = sample, network = digest(randomUUID())) =>
    as("anon", null, `SELECT public.${route}_public_inquiry_submit($1,$2,$3::jsonb,$4,$5) AS value`,
      [key, id, JSON.stringify(payload), network, digest(randomUUID())]);
  const inbox = route => as("authenticated", owners[route],
    "SELECT public.calibugan_portal_inquiries('live') AS value");
  const action = (route, op, fields) => as("authenticated", owners[route],
    "SELECT public.calibugan_portal_inquiry_action('live',$1,$2::jsonb) AS value",
    [op, JSON.stringify(fields)]);
  const denied = { code: "42501" };

  before(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email_confirmed_at timestamptz,
        deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean DEFAULT false);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated,anon;
    `);
    for (const name of ["calibugan_portal_schema", "calibugan_portal_enrollment_gate",
      "calibugan_persistent_office_and_release_gate", "calibugan_intake_recipient_enrollment",
      "calibugan_password_only_account_gate", "calibugan_public_inquiries"]) await migrate(name);
    for (const id of Object.values(owners)) {
      await db.query("INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,now())", [id]);
      await db.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('live',$1,'attorney','Fictional attorney')", [id]);
    }
    await db.query("INSERT INTO calibugan_portal.public_inquiry_settings(owner_id,key_hash,active) VALUES($1,$2,true)",
      [owners[legacy], digest(key)]);
    const id = randomUUID();
    historical = { id, receipt: await submit(legacy, id) };
    await migrate("rullan_borromeo_public_inquiries");
  });
  after(async () => { await db?.close(); });

  test("unbound firm cannot receive; legacy history and exact retries survive the migration", async () => {
    assert.equal(await ready(legacy), true);
    assert.deepEqual(await submit(legacy, historical.id), historical.receipt);
    assert.equal(await ready(firm), false);
    await assert.rejects(submit(firm), denied);
    assert.deepEqual((await inbox(legacy)).items.map(x => x.id), [historical.id]);
    assert.deepEqual((await inbox(firm)).items, []);
  });

  test("binding requires a distinct, active and email-confirmed attorney; tables and routing helper remain private", async () => {
    await db.query("INSERT INTO calibugan_portal.rullan_borromeo_inquiry_destination(owner_id,active) VALUES($1,true)", [owners[legacy]]);
    assert.equal(await ready(firm), false);
    await db.query("UPDATE calibugan_portal.rullan_borromeo_inquiry_destination SET owner_id=$1", [owners[firm]]);
    assert.equal(await ready(firm, randomBytes(32).toString("base64url")), false);
    for (const role of ["anon", "authenticated"]) {
      await assert.rejects(as(role, owners[firm], "SELECT owner_id AS value FROM calibugan_portal.rullan_borromeo_inquiry_destination"), denied);
      await assert.rejects(as(role, owners[firm], "SELECT * FROM calibugan_portal.inquiry_destination('rullan-borromeo',$1)", [key]), denied);
    }
    await db.query("UPDATE auth.users SET email_confirmed_at=NULL WHERE id=$1", [owners[firm]]);
    assert.equal(await ready(firm), false);
    await assert.rejects(submit(firm), denied);
    await db.query("UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1", [owners[firm]]);
    await db.query("UPDATE calibugan_portal.memberships SET active=false WHERE user_id=$1", [owners[firm]]);
    assert.equal(await ready(firm), false);
    assert.equal(await ready(legacy), true);
    await db.query("UPDATE calibugan_portal.memberships SET active=true WHERE user_id=$1", [owners[firm]]);
    assert.equal(await ready(firm), true);
    assert.deepEqual(await inbox(firm), { enabled:true, count:0, items:[] });
  });

  test("both routes admit concurrently, preserve exact receipts, and isolate review and case import", async () => {
    const newId = randomUUID(), oldId = randomUUID();
    const [newReceipt, oldReceipt] = await Promise.all([submit(firm, newId), submit(legacy, oldId)]);
    assert.equal(newReceipt.received, true);
    assert.equal(oldReceipt.received, true);
    assert.deepEqual(await submit(firm, newId), newReceipt);
    for (const [route,id] of [[firm,historical.id],[legacy,newId],[firm,oldId]]) {
      await assert.rejects(submit(route,id), { code:"23505" });
    }
    await assert.rejects(submit(firm,newId,{...sample, phone:"12345678"}), { code:"23505" });
    await assert.rejects(submit(firm,randomUUID(),{...sample,owner_id:owners[legacy]}), { code:"22023" });
    assert.deepEqual((await inbox(firm)).items.map(x => x.id), [newId]);
    assert.deepEqual(new Set((await inbox(legacy)).items.map(x => x.id)), new Set([historical.id,oldId]));
    const fields = {id:newId, caseId:randomUUID(), reference:"QA-CASE", title:"Fictional case",
      category:"Other", parties:"Fictional parties", summary:"Synthetic office review."};
    await assert.rejects(action(legacy, "inquiry.import", fields), denied);
    await assert.rejects(action(firm, "inquiry.dismiss", {id:oldId,reason:"Synthetic review"}), denied);
    const imported = await action(firm, "inquiry.import", fields);
    assert.equal(imported.caseId, fields.caseId);
    assert.deepEqual(await action(firm, "inquiry.import", fields), imported);
    assert.deepEqual((await db.query("SELECT owner_id,stage FROM calibugan_portal.office_cases WHERE id=$1",[fields.caseId])).rows,
      [{owner_id:owners[firm],stage:"pending_conflict"}]);
    assert.equal((await action(legacy,"inquiry.dismiss",{id:oldId,reason:"Synthetic review"})).state, "dismissed");
  });

  test("server rate limits remain effective and deactivating one intake keeps the other open", async () => {
    const network = digest(randomUUID());
    for (let i = 0; i < 3; i++) await submit(firm, randomUUID(), sample, network);
    await assert.rejects(submit(firm, randomUUID(), sample, network), { code:"PIR01" });
    await db.exec("UPDATE calibugan_portal.rullan_borromeo_inquiry_destination SET active=false");
    assert.equal(await ready(firm), false);
    assert.equal(await ready(legacy), true);
    await assert.rejects(submit(firm), denied);
    assert.equal((await submit(legacy)).received, true);
    await db.exec("UPDATE calibugan_portal.rullan_borromeo_inquiry_destination SET active=true");
    await db.exec("UPDATE calibugan_portal.public_inquiry_settings SET active=false");
    assert.equal(await ready(legacy), false);
    assert.equal(await ready(firm), true);
    assert.equal((await submit(firm)).received, true);
  });
});
