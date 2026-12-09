import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const migrations = [
  "calibugan_portal_schema.sql", "calibugan_portal_enrollment_gate.sql",
  "calibugan_persistent_office_and_release_gate.sql", "calibugan_intake_recipient_enrollment.sql",
  "calibugan_matter_document_register.sql", "calibugan_authorized_case_search.sql",
  "calibugan_scoped_matter_detail.sql", "calibugan_password_only_account_gate.sql",
  "calibugan_explicit_live_client_access.sql", "calibugan_chunked_private_documents.sql",
  "calibugan_client_onboarding.sql", "calibugan_matter_recovery_export.sql", "calibugan_public_inquiries.sql",
];
const ids = Object.fromEntries(["owner", "other", "client", "new", "wrong", "inactive", "unverified", "banned", "deleted", "anonymous", "staff", "review"]
  .map((name, i) => [name, `81000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`]));
const matters = { own: randomUUID(), other: randomUUID(), review: randomUUID() };
const file = randomUUID(), chunked = randomUUID(), release = randomUUID(), document = randomUUID(), chunkRelease = randomUUID();
const inquiry = randomUUID(), key = randomBytes(32).toString("base64url");
const hash = value => createHash("sha256").update(value).digest("hex");
const denied = error => error.code === "42501";
const scalar = async (db, sql, args = []) => (await db.query(sql, args)).rows[0].value;
const emptyAuthor = { recipients: [], releases: [] };

// Every authenticated callable function is classified below. New RPCs must gain
// a behavioral authorization check instead of silently falling out of coverage.
const businessCalls = [];
function boundary(schema, name, args, values = [], expected) {
  businessCalls.push({ schema, name, sql: `SELECT ${schema}.${name}(${args}) AS value`, values, expected });
}
for (const schema of ["calibugan_portal", "public"]) {
  const isPublic = schema === "public", prefix = isPublic ? "calibugan_portal_" : "";
  for (const [privateName, publicName] of [["office_data", "office"], ["resources", null]]) {
    if (!isPublic || publicName) boundary(schema, prefix + (isPublic ? publicName : privateName), "'live'");
  }
  for (const [privateName, publicName] of [["case_detail", "case_detail"], ["file_read", "file"], ["export_matter", "export_matter"]])
    boundary(schema, prefix + (isPublic ? publicName : privateName), "'live',$1", [privateName === "file_read" ? file : matters.own]);
  boundary(schema, prefix + (isPublic ? "search" : "search_cases"), "'live','Synthetic',NULL");
  boundary(schema, prefix + (isPublic ? "office_action" : "office_change"), "'live','case.create',$1::jsonb", [JSON.stringify({ id: randomUUID(), reference: "Denied", title: "Denied", category: "Other", parties: "Denied", summary: "Denied" })]);
  boundary(schema, prefix + (isPublic ? "resource_action" : "resource_change"), "'live','file.add','{}'::jsonb");
  boundary(schema, prefix + "upload_begin", "'live','{}'::jsonb");
  boundary(schema, prefix + "upload_part", "'live',$1,0,'U3ludGhldGlj'", [chunked]);
  for (const op of ["upload_complete", "upload_cancel"]) boundary(schema, prefix + op, "'live',$1", [chunked]);
  boundary(schema, prefix + "file_part", isPublic ? "'live',$1,0" : "'live',$1,0,false", [chunked]);
  boundary(schema, prefix + (isPublic ? "document" : "read_document"), "'live',$1", [document], null);
  if (isPublic) boundary(schema, prefix + "document_part", "'live',$1,0", [chunkRelease], null);
  boundary(schema, prefix + "invitation_create", "'live',$1,'new@example.test',$2,$3,true", [matters.own, hash("synthetic invitation"), randomUUID()]);
  boundary(schema, prefix + "invitation_list", "'live',$1", [matters.own]);
  boundary(schema, prefix + "invitation_revoke", "'live',$1,true", [randomUUID()]);
  boundary(schema, prefix + (isPublic ? "revoke" : "revoke_checked"), "'live',$1,true", [release]);
  boundary(schema, prefix + "publish_file", "'live',$1,'Synthetic','Synthetic',$2,$3,true,$4", [ids.client, matters.own, file, randomUUID()]);
}
boundary("calibugan_portal", "publish_checked", "'live',$1,'update','Synthetic','Synthetic','Synthetic',NULL,NULL,NULL,true,$2,NULL,$3", [ids.client, matters.own, randomUUID()]);
boundary("calibugan_portal", "can_author", "'live'", [], false);
boundary("calibugan_portal", "can_receive", "'live',$1", [ids.client], false);
boundary("calibugan_portal", "recipients", "'live'", [], []);
businessCalls.at(-1).sql = "SELECT coalesce(jsonb_agg(x),'[]'::jsonb) AS value FROM calibugan_portal.recipients('live') x";
boundary("public", "calibugan_portal_publish", "'live',$1,'update','Synthetic','Synthetic','Synthetic',NULL,NULL,NULL,true", [ids.client]);
boundary("public", "calibugan_portal_publish_case", "'live',$1,'update','Synthetic','Synthetic',$2,NULL,NULL,NULL,true,$3", [ids.client, matters.own, randomUUID()]);
boundary("public", "calibugan_portal_access", "", [], []);
boundary("public", "calibugan_portal_client", "'live'", [], []);
boundary("public", "calibugan_portal_author", "'live'", [], emptyAuthor);
boundary("public", "calibugan_portal_inquiries", "'live'");
boundary("public", "calibugan_portal_inquiry_action", "'live','inquiry.dismiss',$1::jsonb", [JSON.stringify({ id: inquiry, reason: "Must be denied without MFA" })]);

describe("mandatory authenticator · cumulative SQL and direct API boundaries", { concurrency: false }, () => {
  let pg, beforeMigration, afterMigration;
  const actor = (name, fn, { aal = "aal2", role = "authenticated", claims = {} } = {}) => pg.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids[name] || null, role, aal, is_anonymous: false, ...claims })]);
    await tx.exec(`SET LOCAL ROLE ${role}`);
    return fn(tx);
  });
  const value = (name, sql, args = [], options) => actor(name, tx => scalar(tx, sql, args), options);
  const gate = (name, options) => value(name, "SELECT calibugan_portal.mfa() AS value", [], options);
  const enrolled = (name, options = { aal: "aal1" }) => value(name, "SELECT public.calibugan_portal_enrolled() AS value", [], options);
  const factor = (name, status = "verified", type = "totp") => pg.query("INSERT INTO auth.mfa_factors(id,user_id,factor_type,status) VALUES($1,$2,$3,$4)", [randomUUID(), ids[name], type, status]);
  const fingerprint = () => scalar(pg, `SELECT jsonb_build_object(
    'users',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM auth.users x),
    'memberships',(SELECT jsonb_agg(to_jsonb(x) ORDER BY scope,user_id) FROM calibugan_portal.memberships x),
    'cases',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM calibugan_portal.office_cases x),
    'releases',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM calibugan_portal.releases x),
    'factors',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM auth.mfa_factors x)) AS value`);
  const amr = method => ({ amr: [{ method, timestamp: Math.floor(Date.now() / 1000) }] });

  before(async () => {
    pg = new PGlite();
    await pg.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,email_confirmed_at timestamptz,
        deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
      -- No authenticator secrets or QR material are needed to exercise the gate.
      CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),factor_type text,status text);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated,anon;`);
    for (const migration of migrations) await pg.exec(await readFile("supabase/" + migration, "utf8"));
    for (const [name, id] of Object.entries(ids)) {
      await pg.query("INSERT INTO auth.users(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) VALUES($1,$2,$3,$4,$5,$6)",
        [id, name + "@example.test", name === "unverified" ? null : new Date(), name === "deleted" ? new Date() : null,
          name === "banned" ? new Date(Date.now() + 3600000) : null, name === "anonymous"]);
      if (!["new", "wrong"].includes(name)) await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,active,client_access) VALUES($1,$2,$3,$4,$5,$6)",
        [name === "review" ? "review" : "live", id, name === "review" ? "review_operator" : ["owner", "other", "staff"].includes(name) ? "attorney" : "client", "Synthetic " + name, name !== "inactive", name === "owner"]);
      if (!["client", "new", "wrong"].includes(name)) await factor(name);
    }
    for (const [id, owner, scope, recipient] of [[matters.own, "owner", "live", ids.client], [matters.other, "other", "live", ids.client], [matters.review, "review", "review", null]])
      await pg.query("INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage) VALUES($1,$2,$3,$4,$5,'Synthetic private matter','Other','Synthetic parties','PRIVATE_FACTS_MARKER','engaged')", [id, scope, ids[owner], recipient, id.slice(0, 8)]);
    await pg.query("INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content) VALUES($1,'live',$2,$3,'synthetic.pdf','application/pdf',convert_to('SYNTHETIC_PDF_BYTES','UTF8'))", [file, ids.owner, matters.own]);
    const bytes = "SYNTHETIC_CHUNK_BYTES";
    await pg.query("INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content,byte_count,content_sha256) VALUES($1,'live',$2,$3,'chunked.pdf','application/pdf',NULL,$4,$5)", [chunked, ids.owner, matters.own, bytes.length, hash(bytes)]);
    await pg.query("INSERT INTO calibugan_portal.document_uploads(id,scope,owner_id,case_id,name,mime,expected_bytes,expected_sha256,state,file_id,completed_at) VALUES($1,'live',$2,$3,'chunked.pdf','application/pdf',$4,$5,'complete',$1,now())", [chunked, ids.owner, matters.own, bytes.length, hash(bytes)]);
    await pg.query("INSERT INTO calibugan_portal.document_parts(upload_id,part_index,content) VALUES($1,0,convert_to($2,'UTF8'))", [chunked, bytes]);
    for (const [id, kind, fid] of [[release, "update", null], [document, "document", file], [chunkRelease, "document", chunked]])
      await pg.query("INSERT INTO calibugan_portal.releases(id,scope,author_id,recipient_id,kind,matter_label,title,body,case_id,file_id) VALUES($1,'live',$2,$3,$4,'Synthetic','Approved synthetic release','APPROVED_PROJECTION_MARKER',$5,$6)", [id, ids.owner, ids.client, kind, matters.own, fid]);
    await pg.query("INSERT INTO calibugan_portal.public_inquiry_settings(scope,owner_id,key_hash,active) VALUES('live',$1,$2,true)", [ids.owner, hash(key)]);
    await pg.query("INSERT INTO calibugan_portal.public_inquiries(id,scope,owner_id,payload) VALUES($1,'live',$2,$3::jsonb)", [inquiry, ids.owner, JSON.stringify({ name: "Synthetic inquiry", summary: "PRIVATE_INQUIRY_MARKER" })]);
    beforeMigration = await fingerprint();
    await pg.exec(await readFile("supabase/calibugan_required_authenticator.sql", "utf8"));
    afterMigration = await fingerprint();
  });
  after(async () => { await pg?.close(); });

  test("additive migration preserves users, factors, roles, cases and releases", () => {
    assert.deepEqual(afterMigration, beforeMigration);
  });

  test("AAL2 alone, pending factors and another user's factor cannot satisfy the gate", async () => {
    assert.equal(await gate("owner"), true);
    assert.equal(await gate("owner", { aal: "aal1" }), false);
    assert.equal(await gate("client"), false);
    await factor("client", "unverified"); assert.equal(await gate("client"), false);
    await factor("client", "verified", "phone"); assert.equal(await gate("client"), false);
    await pg.query("UPDATE auth.mfa_factors SET status='verified' WHERE user_id=$1 AND factor_type='totp'", [ids.client]);
    assert.equal(await gate("client"), true);
    for (const aal of [null, "", "aal3"]) assert.equal(await gate("owner", { aal }), false);
    for (const name of ["unverified", "banned", "deleted", "anonymous", "new", "wrong"]) assert.equal(await gate(name), false);
    assert.equal(await gate("owner", { claims: { is_anonymous: true } }), false);
    assert.equal(await gate("owner", { claims: { role: "anon" } }), false);
    assert.equal(await gate(null), false);
  });

  test("verified AAL1 bootstrap returns only own approval; membership rows stay hidden", async () => {
    assert.equal(await enrolled("owner"), true); assert.equal(await enrolled("client"), true);
    for (const name of ["new", "wrong", "inactive", "unverified", "banned", "deleted", "anonymous"]) assert.equal(await enrolled(name), false);
    assert.deepEqual(await actor("owner", tx => tx.query("SELECT * FROM calibugan_portal.memberships"), { aal: "aal1" }).then(r => r.rows), []);
    await assert.rejects(enrolled("owner", { role: "anon", aal: "aal1" }), denied);
    await assert.rejects(value("owner", "SELECT * FROM auth.mfa_factors"), denied);
  });

  test("every authenticated private RPC and helper denies AAL1 despite a verified factor", async () => {
    const before = await fingerprint();
    for (const entry of businessCalls) {
      const run = () => value("owner", entry.sql, entry.values, { aal: "aal1" });
      if (entry.expected === undefined) await assert.rejects(run(), denied, entry.schema + "." + entry.name);
      else assert.deepEqual(await run(), entry.expected, entry.schema + "." + entry.name);
    }
    assert.equal(await value("client", "SELECT calibugan_portal.file_part('live',$1,0,true) AS value", [chunkRelease], { aal: "aal1" }), null);
    assert.deepEqual(await fingerprint(), before);
    assert.deepEqual(await actor("client", tx => tx.query("SELECT * FROM calibugan_portal.releases"), { aal: "aal1" }).then(r => r.rows), []);
  });

  test("catalog, RLS and grants leave no unclassified authenticated bypass", async () => {
    const classified = businessCalls.map(x => x.schema + "." + x.name).concat([
      "calibugan_portal.verified_account", "calibugan_portal.mfa", "calibugan_portal.is_member",
      "calibugan_portal.invitation_accept", "calibugan_portal.finish_begin", "calibugan_portal.finish_claim",
      "public.calibugan_portal_enrolled", "public.calibugan_portal_invitation_accept", "public.calibugan_portal_finish_begin", "public.calibugan_portal_finish_claim",
      "public.calibugan_portal_invitation_check", "public.calibugan_public_inquiry_ready", "public.calibugan_public_inquiry_submit",
    ]);
    const functions = (await pg.query("SELECT n.nspname||'.'||p.proname AS name,has_function_privilege('anon',p.oid,'EXECUTE') AS anon FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE (n.nspname='calibugan_portal' OR (n.nspname='public' AND p.proname LIKE 'calibugan_%')) AND has_function_privilege('authenticated',p.oid,'EXECUTE') ORDER BY name")).rows;
    assert.deepEqual(functions.map(x => x.name), [...new Set(classified)].sort());
    assert.deepEqual(functions.filter(x => x.anon).map(x => x.name), ["public.calibugan_portal_invitation_check", "public.calibugan_public_inquiry_ready", "public.calibugan_public_inquiry_submit"]);
    const tables = (await pg.query("SELECT c.relname,c.relrowsecurity AS rls,has_any_column_privilege('authenticated',c.oid,'INSERT') AS insertable,has_any_column_privilege('authenticated',c.oid,'UPDATE') AS updatable,has_table_privilege('authenticated',c.oid,'DELETE') AS deletable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='calibugan_portal' AND c.relkind='r'")).rows;
    assert.equal(tables.length, 17); assert.ok(tables.every(x => x.rls && !x.insertable && !x.updatable && !x.deletable));
    for (const t of tables.filter(x => !["memberships", "releases"].includes(x.relname)))
      await assert.rejects(actor("owner", tx => tx.query(`SELECT * FROM calibugan_portal.${t.relname}`)), denied);
  });

  test("AAL2 preserves owner, recipient, client-only, review and cross-scope restrictions", async () => {
    const office = await value("owner", "SELECT public.calibugan_portal_office('live') AS value");
    assert.deepEqual(office.cases.map(x => x.id), [matters.own]);
    assert.ok(JSON.stringify(office).includes("PRIVATE_FACTS_MARKER"));
    const client = await value("client", "SELECT public.calibugan_portal_client('live') AS value");
    assert.equal(client.length, 3); assert.ok(!JSON.stringify(client).includes("PRIVATE_FACTS_MARKER"));
    await assert.rejects(value("client", "SELECT public.calibugan_portal_office('live') AS value"), denied);
    await assert.rejects(value("owner", "SELECT public.calibugan_portal_office('review') AS value"), denied);
    await assert.rejects(value("other", "SELECT public.calibugan_portal_export_matter('live',$1) AS value", [matters.own]), denied);
    assert.deepEqual((await value("review", "SELECT public.calibugan_portal_office('review') AS value")).cases.map(x => x.id), [matters.review]);
    assert.equal((await value("client", "SELECT public.calibugan_portal_document('live',$1) AS value", [document])).base64, Buffer.from("SYNTHETIC_PDF_BYTES").toString("base64"));
    assert.equal((await value("client", "SELECT public.calibugan_portal_document_part('live',$1,0) AS value", [chunkRelease])).base64, Buffer.from("SYNTHETIC_CHUNK_BYTES").toString("base64"));
    const snapshot = await value("owner", "SELECT public.calibugan_portal_export_matter('live',$1) AS value", [matters.own]);
    assert.equal(snapshot.case.id, matters.own);
    const newCase = randomUUID();
    assert.deepEqual(await value("owner", "SELECT public.calibugan_portal_office_action('live','case.create',$1::jsonb) AS value", [JSON.stringify({ id: newCase, recipient: null, reference: "MFA-INTAKE", title: "Synthetic MFA intake", category: "Other", parties: "Synthetic parties", summary: "Authorized intake with verified authenticator." })]), { id: newCase });
    assert.equal(await scalar(pg, "SELECT stage AS value FROM calibugan_portal.office_cases WHERE id=$1", [newCase]), "pending_conflict");
    await pg.query("UPDATE calibugan_portal.releases SET revoked_at=now() WHERE id=$1", [document]);
    assert.equal(await value("client", "SELECT public.calibugan_portal_document('live',$1) AS value", [document]), null);
    await pg.query("UPDATE calibugan_portal.memberships SET active=false WHERE user_id=$1", [ids.owner]);
    await assert.rejects(value("owner", "SELECT public.calibugan_portal_office('live') AS value"), denied);
    await pg.query("UPDATE calibugan_portal.memberships SET active=true WHERE user_id=$1", [ids.owner]);
  });

  test("removing the last verified TOTP invalidates private access even with stale AAL2", async () => {
    await pg.query("DELETE FROM auth.mfa_factors WHERE user_id=$1", [ids.owner]);
    assert.equal(await gate("owner"), false); assert.equal(await enrolled("owner"), true);
    await assert.rejects(value("owner", "SELECT public.calibugan_portal_office('live') AS value"), denied);
    assert.deepEqual(await value("owner", "SELECT public.calibugan_portal_access() AS value"), []);
    await factor("owner"); assert.equal(await gate("owner"), true);
  });

  test("one-use invitation bootstrap at AAL1 binds only the approved recipient and exposes no matter", async () => {
    const matter = randomUUID(), verifier = hash(randomUUID());
    await pg.query("INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,file_ref,title,category,parties,summary,stage) VALUES($1,'live',$2,'INVITE-NEW','Never exposed during bootstrap','Other','Private parties','Private summary','conflict_cleared')", [matter, ids.owner]);
    await value("owner", "SELECT public.calibugan_portal_invitation_create('live',$1,'new@example.test',$2,$3,true) AS value", [matter, verifier, randomUUID()]);
    const check = await value(null, "SELECT public.calibugan_portal_invitation_check($1,'new@example.test',false) AS value", [verifier], { role: "anon", aal: "aal1" });
    assert.deepEqual(Object.keys(check).sort(), ["expiresAt", "scope"]);
    for (const name of ["wrong", "unverified"]) await assert.rejects(value(name, "SELECT public.calibugan_portal_invitation_accept($1,'New client',true) AS value", [verifier], { aal: "aal1" }), denied);
    const finish = hash(randomUUID());
    await value("new", "SELECT public.calibugan_portal_finish_begin('invitation',$1,$2) AS value", [finish, verifier], { aal: "aal1", claims: amr("otp") });
    assert.equal(await value("new", "SELECT public.calibugan_portal_finish_claim($1) AS value", [finish], { aal: "aal1" }), true);
    const accepted = await value("new", "SELECT public.calibugan_portal_invitation_accept($1,'New client',true) AS value", [verifier], { aal: "aal1" });
    assert.deepEqual(accepted, { scope: "live", state: "accepted" });
    assert.equal(await enrolled("new"), true); assert.equal(await gate("new", { aal: "aal1" }), false);
    assert.deepEqual(await value("new", "SELECT public.calibugan_portal_access() AS value", [], { aal: "aal1" }), []);
    assert.deepEqual(await value("new", "SELECT public.calibugan_portal_client('live') AS value", [], { aal: "aal1" }), []);
    await assert.rejects(value("new", "SELECT public.calibugan_portal_invitation_accept($1,'New client',true) AS value", [verifier], { aal: "aal1" }), denied);
    const row = (await pg.query("SELECT role,active,client_access FROM calibugan_portal.memberships WHERE scope='live' AND user_id=$1", [ids.new])).rows[0];
    assert.deepEqual(row, { role: "client", active: true, client_access: false });
    await factor("new"); assert.equal(await gate("new"), true);
  });

  test("AAL1 invitation bootstrap cannot reactivate membership or grant staff client access", async () => {
    for (const name of ["inactive", "staff"]) {
      const matter = randomUUID(), verifier = hash(randomUUID());
      await pg.query("INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,file_ref,title,category,parties,summary,stage) VALUES($1,'live',$2,$3,'Synthetic invitation','Other','Private','Private','conflict_cleared')", [matter, ids.owner, matter.slice(0, 8)]);
      await value("owner", "SELECT public.calibugan_portal_invitation_create('live',$1,$2,$3,$4,true) AS value", [matter, name + "@example.test", verifier, randomUUID()]);
      const before = await fingerprint();
      await assert.rejects(value(name, "SELECT public.calibugan_portal_invitation_accept($1,'Must preserve role',true) AS value", [verifier], { aal: "aal1" }), denied);
      assert.deepEqual(await fingerprint(), before);
    }
  });

  test("recovery keeps fresh-email and single-use binding at AAL1 without unlocking business data", async () => {
    const verifier = hash(randomUUID());
    await assert.rejects(value("owner", "SELECT public.calibugan_portal_finish_begin('recovery',$1,NULL) AS value", [verifier], { aal: "aal1" }), denied);
    await assert.rejects(value("owner", "SELECT public.calibugan_portal_finish_begin('recovery',$1,NULL) AS value", [verifier], { aal: "aal1", claims: { amr: [{ method: "recovery", timestamp: 1 }] } }), denied);
    await assert.rejects(value("wrong", "SELECT public.calibugan_portal_finish_begin('recovery',$1,NULL) AS value", [verifier], { aal: "aal1", claims: amr("recovery") }), denied);
    assert.equal(await value("owner", "SELECT public.calibugan_portal_finish_begin('recovery',$1,NULL) AS value", [verifier], { aal: "aal1", claims: amr("recovery") }), true);
    await assert.rejects(value("client", "SELECT public.calibugan_portal_finish_claim($1) AS value", [verifier], { aal: "aal1" }), denied);
    assert.equal(await value("owner", "SELECT public.calibugan_portal_finish_claim($1) AS value", [verifier], { aal: "aal1" }), true);
    await assert.rejects(value("owner", "SELECT public.calibugan_portal_finish_claim($1) AS value", [verifier], { aal: "aal1" }), denied);
    await assert.rejects(value("owner", "SELECT public.calibugan_portal_office('live') AS value", [], { aal: "aal1" }), denied);
  });

  test("public consultation capability remains anonymous; its private inbox still requires MFA", async () => {
    assert.equal(await value(null, "SELECT public.calibugan_public_inquiry_ready($1) AS value", [key], { role: "anon", aal: "aal1" }), true);
    const payload = { name: "Synthetic visitor", email: "visitor@example.test", phone: "", category: "Other", parties: "", summary: "Synthetic consultation outline only.", consent: true };
    const args = [key, randomUUID(), JSON.stringify(payload), hash(randomUUID()), hash(randomUUID())];
    const receipt = await value(null, "SELECT public.calibugan_public_inquiry_submit($1,$2,$3::jsonb,$4,$5) AS value", args, { role: "anon", aal: "aal1" });
    assert.deepEqual(Object.keys(receipt).sort(), ["received", "reference"]);
    await assert.rejects(value(null, "SELECT public.calibugan_portal_inquiries('live') AS value", [], { role: "anon", aal: "aal1" }), denied);
    await assert.rejects(value("owner", "SELECT public.calibugan_portal_inquiries('live') AS value", [], { aal: "aal1" }), denied);
    assert.equal((await value("owner", "SELECT public.calibugan_portal_inquiries('live') AS value")).items.length, 2);
  });

  test("narrow rollback retains enrolled factors and all data while restoring the prior database gate", async () => {
    const before = await fingerprint();
    await pg.exec(await readFile("supabase/rollback/calibugan_required_authenticator.sql", "utf8"));
    assert.deepEqual(await fingerprint(), before);
    assert.equal(await gate("owner", { aal: "aal1" }), true);
    assert.equal(await gate("unverified", { aal: "aal1" }), false);
    assert.equal(await enrolled("owner"), true);
    await assert.rejects(value("client", "SELECT public.calibugan_portal_office('live') AS value", [], { aal: "aal1" }), denied);
    await pg.exec(await readFile("supabase/calibugan_required_authenticator.sql", "utf8"));
    assert.deepEqual(await fingerprint(), before);
    assert.equal(await gate("owner", { aal: "aal1" }), false);
    assert.equal(await gate("owner"), true);
  });
});
