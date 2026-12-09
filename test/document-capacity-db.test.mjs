import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const value = async (db, sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
const code = (expected) => (error) => error.code === expected;
const ids = Object.fromEntries(["owner", "other", "third", "gateway", "scanner", "client"].map((name, index) =>
  [name, `74000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`]));
const migrations = ["calibugan_portal_schema.sql", "calibugan_portal_enrollment_gate.sql",
  "calibugan_persistent_office_and_release_gate.sql", "calibugan_intake_recipient_enrollment.sql",
  "calibugan_matter_document_register.sql", "calibugan_authorized_case_search.sql",
  "calibugan_scoped_matter_detail.sql", "calibugan_password_only_account_gate.sql",
  "calibugan_explicit_live_client_access.sql", "calibugan_chunked_private_documents.sql",
  "calibugan_client_onboarding.sql", "calibugan_matter_recovery_export.sql", "calibugan_public_inquiries.sql",
  "calibugan_required_authenticator.sql", "calibugan_private_object_documents.sql",
  "calibugan_document_scan_worker.sql", "calibugan_private_document_capacity.sql"];

// Real PostgreSQL functions/transactions/roles; Storage rows are metadata
// fixtures. These tests do not provision or delete provider objects.
describe("private document capacity and retained transfer accounting", { concurrency: false }, () => {
  let pg;
  const matters = {};
  const bytes = Buffer.from("%PDF-1.7\nSynthetic retained capacity fixture\n%%EOF\n");
  const actor = (who, fn, operation = "") => pg.transaction(async (tx) => {
    await tx.query("SELECT set_config('request.jwt.claims',$1,true),set_config('storage.operation',$2,true)",
      [JSON.stringify({ sub: who, role: "authenticated", aal: [ids.gateway, ids.scanner].includes(who) ? "aal1" : "aal2", is_anonymous: false }), operation]);
    await tx.exec("SET LOCAL ROLE authenticated");
    return fn(tx);
  });
  const rpc = (who, name, args = []) => actor(who, (tx) => value(tx,
    `SELECT public.calibugan_portal_${name}(${args.map((_, i) => "$" + (i + 1)).join(",")}) AS value`, args));
  const begin = (id, { who = ids.owner, size = bytes.length, sha256 = hash(bytes), name = "synthetic.pdf" } = {}) =>
    rpc(who, "upload_begin", ["live", { id, caseId: matters[who], name, mime: "application/pdf", size, sha256 }]);
  const cancel = (id, who = ids.owner) => rpc(who, "upload_cancel", ["live", id]);
  const usage = async (kind, who = ids.owner) => Number(await value(pg,
    `SELECT calibugan_portal.${kind}($1)::text AS value`, [who]));
  const budgets = () => pg.exec(`UPDATE calibugan_portal.document_storage_policy SET
    original_owner_budget_bytes=104857600,original_total_budget_bytes=262144000,
    staging_owner_budget_bytes=104857600,staging_total_budget_bytes=262144000`);
  const prepare = (id, content = bytes, index = 0) => rpc(ids.owner, "object_part_prepare",
    ["live", id, index, content.length, hash(content)]);
  async function storedPart(id, content = bytes) {
    const descriptor = await prepare(id, content);
    await actor(ids.gateway, (tx) => tx.query("INSERT INTO storage.objects(bucket_id,name,metadata) VALUES($1,$2,$3)",
      [descriptor.bucket, descriptor.path, { size: content.length }]), "object.upload");
    await rpc(ids.gateway, "object_part_commit", [descriptor.leaseToken, content.length, hash(content), randomUUID()]);
    return descriptor;
  }

  before(async () => {
    pg = new PGlite();
    await pg.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
      CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),factor_type text,status text);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated,anon;
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets(id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
      CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text NOT NULL REFERENCES storage.buckets(id),name text NOT NULL,metadata jsonb,UNIQUE(bucket_id,name));
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      CREATE FUNCTION storage.allow_any_operation(operations text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('storage.operation',true)=ANY(operations),false) $$;
      GRANT USAGE ON SCHEMA storage TO authenticated,anon;
      GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated;`);
    for (const migration of migrations) await pg.exec(await readFile("supabase/" + migration, "utf8"));
    for (const [name, id] of Object.entries(ids)) {
      await pg.query("INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())", [id, name + "@capacity.invalid"]);
      if (["owner", "other", "third", "client"].includes(name)) {
        await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,client_access) VALUES('live',$1,$2,$3,false)",
          [id, name === "client" ? "client" : "attorney", "Synthetic " + name]);
        // Factor metadata only; no authenticator secret is needed in this test.
        await pg.query("INSERT INTO auth.mfa_factors(id,user_id,factor_type,status) VALUES($1,$2,'totp','verified')", [randomUUID(), id]);
      }
    }
    for (const name of ["gateway", "scanner"]) await pg.query("INSERT INTO calibugan_portal.document_principals(user_id,kind) VALUES($1,$2)", [ids[name], name]);
    for (const who of [ids.owner, ids.other, ids.third]) {
      const id = randomUUID(); matters[who] = id;
      await rpc(who, "office_action", ["live", "case.create", { id, recipient: ids.client, reference: "CAPACITY",
        title: "Synthetic capacity matter", category: "Test", parties: "Synthetic parties", summary: "No real client data." }]);
      await rpc(who, "office_action", ["live", "case.transition", { caseId: id, expected: "pending_conflict", stage: "conflict_cleared", reason: "Synthetic review." }]);
      await rpc(who, "office_action", ["live", "case.transition", { caseId: id, expected: "conflict_cleared", stage: "engaged", reason: "Synthetic acceptance." }]);
    }
  });
  after(async () => { await pg?.close(); });

  test("defaults preserve logical allowances and legacy behavior; old unbudgeted helpers are denied", async () => {
    const policy = (await pg.query("SELECT * FROM calibugan_portal.document_storage_policy")).rows[0];
    for (const name of ["original_owner_budget_bytes", "staging_owner_budget_bytes"]) assert.equal(Number(policy[name]), 104857600);
    for (const name of ["original_total_budget_bytes", "staging_total_budget_bytes"]) assert.equal(Number(policy[name]), 262144000);
    const id = randomUUID(), started = await begin(id);
    assert.equal(started.state, "uploading");
    assert.equal(await value(pg, "SELECT storage_mode AS value FROM calibugan_portal.document_uploads WHERE id=$1", [id]), "database");
    await cancel(id);
    assert.equal(await usage("object_staging_usage"), 0);
    for (const sql of [
      "SELECT calibugan_portal.upload_begin('live','{}')",
      "SELECT calibugan_portal.upload_begin_pre_object('live','{}')",
      "SELECT calibugan_portal.object_part_prepare('live',NULL,0,1,'x')",
      "SELECT calibugan_portal.object_part_commit('x',1,'x',NULL)",
      "SELECT calibugan_portal.object_finalize_prepare('live',NULL)",
      "SELECT calibugan_portal.object_finalize_commit('x',1,'x',NULL)",
      "SELECT calibugan_portal.object_migrate_prepare('live',NULL)",
      "SELECT calibugan_portal.upload_cancel('live',NULL)",
      "SELECT calibugan_portal.resource_change('live','file.add','{}')",
      "SELECT calibugan_portal.object_staging_usage(NULL)",
    ]) await assert.rejects(actor(ids.owner, (tx) => tx.exec(sql)), code("42501"));
  });

  test("object mode is independent of the legacy database-size fuse", async () => {
    const old = await value(pg, "SELECT pg_get_functiondef('calibugan_portal.upload_begin_pre_object(text,jsonb)'::regprocedure) AS value");
    // Simulate the legacy capacity gate without allocating 400 MB of test data.
    await pg.exec(`CREATE OR REPLACE FUNCTION calibugan_portal.upload_begin_pre_object(s text,p jsonb) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
      BEGIN RAISE EXCEPTION 'Synthetic legacy database capacity fuse' USING ERRCODE='PDC02'; END $$;`);
    try {
      await assert.rejects(begin(randomUUID()), code("PDC02"));
      await pg.query("UPDATE calibugan_portal.document_storage_policy SET staging_enabled=true,uploads_enabled=true,gate_activated_at=clock_timestamp(),activation_evidence_sha256=$1", ["a".repeat(64)]);
      const id = randomUUID();
      assert.equal((await begin(id)).storage, "object");
      assert.equal(await usage("object_original_usage"), bytes.length);
      assert.equal(await usage("object_staging_usage"), bytes.length);
      await cancel(id);
      assert.equal(await usage("object_original_usage"), 0);
      assert.equal(await usage("object_staging_usage"), 0);
    } finally { await pg.exec(old); }
  });

  test("object begin preserves validation, permission and exact idempotency without double reservation", async () => {
    const id = randomUUID(), started = await begin(id);
    assert.deepEqual(await begin(id), started);
    assert.equal(await usage("object_original_usage"), bytes.length);
    assert.equal(await usage("object_staging_usage"), bytes.length);
    await assert.rejects(begin(id, { name: "changed.pdf" }), code("23505"));
    await assert.rejects(begin(randomUUID(), { name: "wrong.txt" }), code("22023"));
    await assert.rejects(rpc(ids.client, "upload_begin", ["live", {}]), code("42501"));
    await cancel(id);
    await assert.rejects(begin(id), code("PDC04"));
  });

  test("authority revoked at the capacity-lock boundary cannot create an object reservation", async () => {
    const originalLock = await value(pg, "SELECT pg_get_functiondef('calibugan_portal.lock_document_capacity()'::regprocedure) AS value");
    const id = randomUUID();
    // PGlite serializes sessions. Inject the revocation at the exact lock-return
    // boundary to model authority changing during a wait; this is not evidence
    // of a real multi-session PostgreSQL scheduling test.
    await pg.exec(`CREATE OR REPLACE FUNCTION calibugan_portal.lock_document_capacity() RETURNS void
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
      BEGIN
       PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-document-budget',0));
       UPDATE auth.mfa_factors SET status='unverified' WHERE user_id=auth.uid();
      END $$;`);
    try {
      await assert.rejects(begin(id), code("42501"));
      assert.equal(await value(pg, "SELECT count(*)::int AS value FROM calibugan_portal.document_uploads WHERE id=$1", [id]), 0);
      assert.equal(await value(pg, "SELECT count(*)::int AS value FROM auth.mfa_factors WHERE user_id=$1 AND status='verified'", [ids.owner]), 1,
        "failed reservation rolls the synthetic revocation back with its transaction");
    } finally { await pg.exec(originalLock); }
  });

  test("prepared staging stays charged after cancellation even before a provider object exists", async () => {
    await pg.query("UPDATE calibugan_portal.document_storage_policy SET staging_owner_budget_bytes=$1,staging_total_budget_bytes=$1", [bytes.length * 3]);
    for (let n = 1; n <= 3; n++) {
      const id = randomUUID(); await begin(id); await prepare(id); await cancel(id);
      assert.equal(await usage("document_usage"), 0);
      assert.equal(await usage("object_staging_usage"), bytes.length * n);
      assert.equal(await usage("object_original_usage"), 0);
    }
    assert.equal(await value(pg, "SELECT count(*)::int AS value FROM storage.objects"), 0);
    await assert.rejects(begin(randomUUID()), code("PDS08"));
    await budgets();
  });

  test("expiry frees only unallocated remainder and cannot erase prepared staging holds", async () => {
    const baseline = await usage("object_staging_usage");
    const id = randomUUID(), size = 1048576 + bytes.length;
    await begin(id, { size, sha256: "b".repeat(64) });
    await prepare(id, Buffer.alloc(1048576), 0);
    assert.equal(await usage("object_staging_usage"), baseline + size);
    await pg.query("UPDATE calibugan_portal.document_uploads SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
    const next = randomUUID(); await begin(next); await cancel(next);
    assert.equal(await value(pg, "SELECT state AS value FROM calibugan_portal.document_uploads WHERE id=$1", [id]), "expired");
    assert.equal(await usage("object_staging_usage"), baseline + 1048576);
    assert.equal(await usage("object_original_usage"), 0);
  });

  test("a cancelled finalization remains charged once despite multiple leases and no original object", async () => {
    const id = randomUUID(); await begin(id); await storedPart(id);
    const a = await rpc(ids.owner, "object_finalize_prepare", ["live", id]);
    const b = await rpc(ids.owner, "object_finalize_prepare", ["live", id]);
    assert.notEqual(a.leaseToken, b.leaseToken);
    assert.equal(a.path, b.path);
    await cancel(id);
    assert.equal(await usage("object_original_usage"), bytes.length);
    assert.equal(await value(pg, "SELECT count(*)::int AS value FROM storage.objects WHERE bucket_id='calibugan-private-originals'"), 0);
    await pg.query("UPDATE calibugan_portal.document_storage_policy SET original_owner_budget_bytes=$1,original_total_budget_bytes=$1", [bytes.length]);
    await assert.rejects(begin(randomUUID()), code("PDS08"));
    await budgets();
  });

  test("completion keeps its staging copy charged and exact begin replay reports quarantine", async () => {
    const stagingBefore = await usage("object_staging_usage"), originalBefore = await usage("object_original_usage");
    const id = randomUUID(); await begin(id); await storedPart(id);
    const prepared = await rpc(ids.owner, "object_finalize_prepare", ["live", id]);
    await actor(ids.gateway, (tx) => tx.query("INSERT INTO storage.objects(bucket_id,name,metadata) VALUES($1,$2,$3)",
      [prepared.bucket, prepared.path, { size: bytes.length }]), "object.upload");
    await rpc(ids.gateway, "object_finalize_commit", [prepared.leaseToken, bytes.length, hash(bytes), randomUUID()]);
    const replay = await begin(id);
    assert.equal(replay.state, "complete"); assert.equal(replay.availability, "quarantined");
    assert.equal(await usage("object_staging_usage"), stagingBefore + bytes.length);
    assert.equal(await usage("object_original_usage"), originalBefore + bytes.length);
    await assert.rejects(cancel(id), code("23505"));
  });

  test("global physical budget rejects competing owners at the last available reservation", async () => {
    const existing = await usage("object_staging_usage", null);
    await pg.query("UPDATE calibugan_portal.document_storage_policy SET staging_owner_budget_bytes=$1,staging_total_budget_bytes=$2", [bytes.length, existing + bytes.length]);
    const first = randomUUID(), second = randomUUID();
    const attempts = await Promise.allSettled([begin(first, { who: ids.other }), begin(second, { who: ids.third })]);
    assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
    const failure = attempts.find((r) => r.status === "rejected");
    assert.equal(failure.reason.code, "PDS08");
    const won = attempts[0].status === "fulfilled" ? [first, ids.other] : [second, ids.third];
    await cancel(...won); await budgets();
  });

  test("unchanged 100 MiB logical owner allowance still rejects additional object reservations", async () => {
    const started = [];
    for (let n = 0; n < 4; n++) {
      const id = randomUUID(); await begin(id, { who: ids.other, size: 26214400, sha256: "c".repeat(64) }); started.push(id);
    }
    assert.equal(await usage("document_usage", ids.other), 104857600);
    await assert.rejects(begin(randomUUID(), { who: ids.other }), code("PDC01"));
    for (const id of started) await cancel(id, ids.other);
  });
});
