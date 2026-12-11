import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { textSnapshot } from "../app/document-snapshot.mjs";
import { createPortalService } from "../app/portal-service.mjs";
import { createPrivateDocumentStore } from "../app/private-document-store.mjs";
import { documentAction, DOCUMENT_LIMITS } from "../app/portal-documents.mjs";
import { createScannerRepository } from "../services/document-scanner/src/repository.mjs";
import { processClaim } from "../services/document-scanner/src/worker.mjs";
import { createClamdClient } from "../services/document-scanner/src/clamd.mjs";

import { assessDocuments } from "../scripts/check-document-readiness.mjs";
import { createScannerMonitor } from "../services/document-scanner/src/monitor.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const ids = Object.fromEntries(["owner", "client", "other", "gateway", "scanner", "secondClient"].map((key, i) => [key, `74000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`]));
const migrations = ["calibugan_portal_schema.sql", "calibugan_portal_enrollment_gate.sql",
  "calibugan_persistent_office_and_release_gate.sql", "calibugan_intake_recipient_enrollment.sql",
  "calibugan_matter_document_register.sql", "calibugan_authorized_case_search.sql", "calibugan_scoped_matter_detail.sql",
  "calibugan_password_only_account_gate.sql", "calibugan_explicit_live_client_access.sql", "calibugan_chunked_private_documents.sql",
  "calibugan_client_onboarding.sql", "calibugan_matter_recovery_export.sql", "calibugan_public_inquiries.sql",
  "calibugan_required_authenticator.sql", "calibugan_current_sessions.sql", "calibugan_matter_access.sql", "calibugan_private_object_documents.sql", "calibugan_document_scan_worker.sql",
  "calibugan_private_document_capacity.sql", "calibugan_document_sessions.sql", "calibugan_document_publication.sql"];
const cfg = { authUrl: "https://synthetic.supabase.co", authKey: "synthetic-public-key-not-a-credential" };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

// A valid one-page raster PDF crosses the 1 MiB boundary. It contains only a
// generated solid image, and can also be submitted to an optional real ClamD.
function syntheticPdf() {
  const pixels = Buffer.alloc(1024 * 512 * 3, 221), stream = Buffer.from("q\n512 0 0 256 40 250 cm\n/Scan Do\nQ\n");
  const objects = [Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"), Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Scan 5 0 R >> >> /Contents 4 0 R >>"),
    Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`), stream, Buffer.from("endstream")]),
    Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1024 /Height 512 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`), pixels, Buffer.from("\nendstream")])];
  const pieces = [Buffer.from("%PDF-1.7\n% Synthetic integration original; no client information\n")], offsets = [0];
  let length = pieces[0].length;
  for (let index = 0; index < objects.length; index++) {
    offsets.push(length); const part = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), objects[index], Buffer.from("\nendobj\n")]); pieces.push(part); length += part.length;
  }
  pieces.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(n => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(pieces);
}

async function databaseFixture({legacy=false}={}) {
  const db = new PGlite();
  try {
    // Only provider-shaped metadata is simulated. All roles, SQL functions,
    // policies, RPC argument names and resulting state below are real PGlite SQL.
    await db.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
      CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),factor_type text,status text);
      CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),aal text,factor_id uuid,not_after timestamptz);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated,anon;
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets(id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
      CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text NOT NULL REFERENCES storage.buckets(id),name text NOT NULL,metadata jsonb,UNIQUE(bucket_id,name));
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      CREATE FUNCTION storage.allow_any_operation(operations text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('storage.operation',true)=ANY(operations),false) $$;
      GRANT USAGE ON SCHEMA storage TO authenticated,anon;
      GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated,anon;
      CREATE POLICY unrelated_broad_storage_policy ON storage.objects TO PUBLIC USING(true) WITH CHECK(true);`);
    const boundary=migrations.indexOf("calibugan_current_sessions.sql");
    const apply=async files=>{for(const migration of files)await db.exec(await readFile(new URL("../supabase/"+migration,import.meta.url),"utf8"));};
    await apply(migrations.slice(0,boundary));
    for (const [name, id] of Object.entries(ids)) await db.query("INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())", [id, name + "@integration.invalid"]);
    for (const name of ["owner", "other", "client", "secondClient"]) {
      await db.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,client_access) VALUES('live',$1,$2,$3,false)", [ids[name], ["client","secondClient"].includes(name) ? "client" : "attorney", "Synthetic " + name]);
      // Only factor metadata is needed; this fixture contains no TOTP secret.
      await db.query("INSERT INTO auth.mfa_factors(id,user_id,factor_type,status) VALUES($1,$2,'totp','verified')", [randomUUID(), ids[name]]);
    }
    const sessions={};
    for(const [key,id] of Object.entries(ids)){
      sessions[id]=randomUUID();
      const machine=["gateway","scanner"].includes(key);
      await db.query("INSERT INTO auth.sessions(id,user_id,aal,factor_id) VALUES($1,$2,$3,(SELECT id FROM auth.mfa_factors WHERE user_id=$2 LIMIT 1))",
        [sessions[id],id,machine?"aal1":"aal2"]);
    }
    let historical;
    if(legacy){
      historical={caseId:randomUUID(),fileId:randomUUID(),releaseId:randomUUID(),bytes:Buffer.from("%PDF-1.7\nApproved historical specimen\n%%EOF\n")};
      await db.query("INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage) VALUES($1,'live',$2,$3,'OLD-A','Retained matter','Fixture','Fictional','Historical','engaged')",[historical.caseId,ids.owner,ids.client]);
      await db.query("INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content) VALUES($1,'live',$2,$3,'Historical.pdf','application/pdf',$4)",[historical.fileId,ids.owner,historical.caseId,historical.bytes]);
      await db.query("INSERT INTO calibugan_portal.releases(id,scope,author_id,recipient_id,kind,matter_label,title,body,file_id,case_id,request_id) VALUES($1,'live',$2,$3,'document','Retained matter','Prior approval','Approved',$4,$5,$6)",[historical.releaseId,ids.owner,ids.client,historical.fileId,historical.caseId,randomUUID()]);
    }
    await apply(migrations.slice(boundary));
    for (const kind of ["gateway", "scanner"]) await db.query("INSERT INTO calibugan_portal.document_principals(user_id,kind) VALUES($1,$2)", [ids[kind], kind]);
    // Operator-only activation in an empty synthetic database, never a claim of
    // operational acceptance or a mutation of the hosted provider.
    await db.query("UPDATE calibugan_portal.document_storage_policy SET staging_enabled=true,uploads_enabled=true,activation_evidence_sha256=$1,gate_activated_at=clock_timestamp()", [hash("Synthetic local integration activation only")]);
    const actor = (who, action, operation = "", { aal = [ids.gateway, ids.scanner].includes(who) ? "aal1" : "aal2" } = {}) => db.transaction(async tx => {
      await tx.query("SELECT set_config('request.jwt.claims',$1,true),set_config('storage.operation',$2,true)", [JSON.stringify({ sub: who, role: "authenticated", aal, session_id:sessions[who], is_anonymous: false }), operation]);
      await tx.exec("SET LOCAL ROLE authenticated"); return action(tx);
    });
    // Use named arguments exactly as PostgREST does. Positional mock adapters
    // would hide wrong JS payload keys and are deliberately not used here.
    const rpc = (who, name, body = {}, identity = {}) => {
      assert.match(name, /^[a-z_][a-z0-9_]*$/);
      const args = Object.entries(body); for (const [key] of args) assert.match(key, /^[a-z_][a-z0-9_]*$/);
      return actor(who, async tx => (await tx.query(`SELECT public.calibugan_portal_${name}(${args.map(([key], index) => `"${key}" => $${index + 1}`).join(",")}) AS result`, args.map(([, value]) => value))).rows[0].result, "", identity);
    };
    return { db, actor, rpc, historical };
  } catch (error) { await db.close(); throw error; }
}

function storageHttpFixture({ actor, rpc }) {
  const bytesByObject = new Map(), calls = [], denied = [], failures = [];
  const tokens = new Map(Object.entries(ids).map(([name, id]) => ["synthetic-token-" + name, id]));
  const auth = name => ({ getToken: async () => "synthetic-token-" + name, invalidate() {} });
  const transport = { calls, denied, failures, afterRangeRead: null, auth };
  transport.fetch = async (url, options = {}) => {
    const target = new URL(url), headers = new Headers(options.headers), who = tokens.get(headers.get("authorization")?.replace(/^Bearer /, ""));
    assert.equal(target.origin, cfg.authUrl, "The entire provider boundary stays inside this fixture");
    assert.equal(headers.get("apikey"), cfg.authKey);
    if (!who) return json({ code: "42501" }, 401);
    const method = options.method || "GET", rpcPrefix = "/rest/v1/rpc/calibugan_portal_";
    if (target.pathname.startsWith(rpcPrefix)) {
      const name = target.pathname.slice(rpcPrefix.length); calls.push({ kind: "rpc", name, who });
      assert.equal(method, "POST");
      try { return json(await rpc(who, name, JSON.parse(options.body))); }
      catch (error) { failures.push({ kind: "rpc", name, code: error.code }); return json({ code: error.code }, error.code === "42501" ? 403 : 400); }
    }
    const prefixes = { "/storage/v1/object/info/authenticated/": "object.get_authenticated_info", "/storage/v1/object/authenticated/": "object.get_authenticated", "/storage/v1/object/": "object.upload" };
    const prefix = Object.keys(prefixes).find(p => target.pathname.startsWith(p));
    assert.ok(prefix, "Unexpected provider path");
    const [bucket, ...segments] = target.pathname.slice(prefix.length).split("/").map(decodeURIComponent), path = segments.join("/"), operation = prefixes[prefix];
    calls.push({ kind: "storage", operation, bucket, who, ranged: headers.has("range") });
    if (operation === "object.upload") {
      assert.equal(method, "POST"); assert.equal(headers.get("x-upsert"), "false");
      const bytes = Buffer.from(options.body), id = randomUUID();
      try {
        await actor(who, tx => tx.query("INSERT INTO storage.objects(id,bucket_id,name,metadata) VALUES($1,$2,$3,$4)", [id, bucket, path, { size: bytes.length, mimetype: headers.get("content-type"), updatedAt: new Date().toISOString() }]), operation);
        bytesByObject.set(id, bytes); return json({ Id: id });
      } catch (error) {
        if (error.code === "23505") return json({ code: "Duplicate" }, 409);
        denied.push({ operation, who, code: error.code }); return json({ code: error.code }, 403);
      }
    }
    assert.equal(method, "GET");
    // Query under the current machine/user and the exact Storage operation.
    // Restrictive RLS determines whether any metadata or bytes may be returned.
    const row = await actor(who, async tx => (await tx.query("SELECT id,bucket_id,name,metadata FROM storage.objects WHERE bucket_id=$1 AND name=$2", [bucket, path])).rows[0], operation);
    if (!row) { denied.push({ operation, who, code: "not_visible" }); return json({ code: "not_found" }, 404); }
    const bytes = bytesByObject.get(row.id); assert.ok(bytes, "Stored metadata has matching fixture bytes");
    if (operation === "object.get_authenticated_info") return json({ id: row.id, bucket_id: bucket, name: path, size: row.metadata.size, content_type: row.metadata.mimetype, version: row.id, etag: hash(bytes), last_modified: row.metadata.updatedAt });
    const range = headers.get("range");
    if (range) {
      const match = /^bytes=(\d+)-(\d+)$/.exec(range); assert.ok(match);
      const start = Number(match[1]), end = Number(match[2]); assert.ok(start >= 0 && end < bytes.length && start <= end);
      const hook = transport.afterRangeRead; transport.afterRangeRead = null; if (hook) await hook();
      const part = new Uint8Array(bytes.subarray(start, end + 1));
      return new Response(part, { status: 206, headers: { "content-length": String(part.length), "content-range": `bytes ${start}-${end}/${bytes.length}` } });
    }
    return new Response(new Uint8Array(bytes), { headers: { "content-length": String(bytes.length), "content-type": row.metadata.mimetype } });
  };
  transport.provider = async (url, options) => { const response = await transport.fetch(url, options); return { ok: response.ok, status: response.status, data: await response.json() }; };
  transport.readAs = (name, bucket, path) => transport.fetch(cfg.authUrl + "/storage/v1/object/authenticated/" + bucket + "/" + path, { headers: { apikey: cfg.authKey, Authorization: "Bearer synthetic-token-" + name } });
  return transport;
}

test("private document pipeline integrates human MFA, AAL1 machines, Storage RLS, gateway, scanner worker and client revocation", { timeout: 120_000 }, async t => {
  const f = await databaseFixture(); t.after(() => f.db.close());
  await f.db.exec("SET TIME ZONE 'UTC'");
  const paritySql = await readFile("supabase/operations/calibugan_document_parity.sql","utf8");
  const queueSql = await readFile("supabase/operations/calibugan_scan_health.sql","utf8");
  async function operator(sql) {
    return f.db.transaction(async tx => {
      await tx.exec("SET TRANSACTION READ ONLY");
      const rows = (await tx.query(sql)).rows;
      assert.equal(rows.length, 1, "the trusted operator can observe one aggregate snapshot");
      return Object.values(rows[0])[0];
    });
  }
  for (const sql of [paritySql,queueSql]) {
    for (const who of ["owner","client","scanner"]) {
      await assert.rejects(f.actor(ids[who], tx=>tx.query(sql)), e=>e.code==="42501");
    }
  }
  const http = storageHttpFixture(f), ownerRpc = (name, body) => f.rpc(ids.owner, name, body), clientRpc = (name, body) => f.rpc(ids.client, name, body);
  const store = createPrivateDocumentStore(cfg, { auth: http.auth("gateway"), fetchImpl: http.fetch, provider: http.provider });
  const repository = createScannerRepository(cfg, { auth: http.auth("scanner"), fetchImpl: http.fetch });
  const scope = "live", matterId = randomUUID(), fileId = randomUUID(), original = syntheticPdf(), sha256 = hash(original), partCount = Math.ceil(original.length / DOCUMENT_LIMITS.chunkBytes);
  assert.equal(partCount, 2);
  const ownerMembership = (await ownerRpc("access", {})).find(m => m.scope === scope), clientMemberships = await clientRpc("access", {});
  assert.deepEqual(clientMemberships.map(m => m.role), ["client"]);
  const owner = { membership: ownerMembership, rpc: ownerRpc, objectStore: store }, client = { membership: clientMemberships[0], rpc: clientRpc, objectStore: store };
  const ownerAal1 = { ...owner, rpc: (name, body) => f.rpc(ids.owner, name, body, { aal: "aal1" }) };
  const clientAal1 = { ...client, rpc: (name, body) => f.rpc(ids.client, name, body, { aal: "aal1" }) };
  const publish = () => ownerRpc("publish_file", { s: scope, target: ids.client, heading: "Approved synthetic original", message: "Only this original is released.", case_id: matterId, file_id: fileId, confirmed: true, request_id: randomUUID() });
  try {
    for (const name of ["owner", "client", "gateway", "scanner"]) {
      const observed = await f.actor(ids[name], async tx => (await tx.query("SELECT auth.jwt()->>'aal' AS aal,calibugan_portal.mfa() AS mfa")).rows[0]);
      assert.deepEqual(observed, ["gateway", "scanner"].includes(name) ? { aal: "aal1", mfa: false } : { aal: "aal2", mfa: true });
    }
    assert.equal((await f.db.query("SELECT count(*)::int AS count FROM auth.mfa_factors WHERE user_id IN ($1,$2)", [ids.gateway, ids.scanner])).rows[0].count, 0);
    await ownerRpc("office_action", { s: scope, op: "case.create", b: { id: matterId, recipient: ids.client, reference: "INTEGRATION-1", title: "Synthetic integration matter", category: "Synthetic", parties: "Fictional parties", summary: "PRIVATE SYNTHETIC NARRATIVE" } });
    for (const [expected, stage] of [["pending_conflict", "conflict_cleared"], ["conflict_cleared", "engaged"]]) await ownerRpc("office_action", { s: scope, op: "case.transition", b: { caseId: matterId, expected, stage, reason: "Synthetic approval" } });
    const beginBody = { scope, id: fileId, caseId: matterId, name: "synthetic-integration.pdf", mime: "application/pdf", size: original.length, sha256 };
    await assert.rejects(documentAction("office.upload.begin", beginBody, ownerAal1), e => e.code === "42501");
    assert.deepEqual(await f.rpc(ids.owner, "access", {}, { aal: "aal1" }), []);
    assert.equal((await f.db.query("SELECT count(*)::int AS count FROM calibugan_portal.document_uploads WHERE id=$1", [fileId])).rows[0].count, 0, "AAL1 cannot create an upload even with a cached attorney membership");
    await assert.rejects(documentAction("office.upload.begin", { ...beginBody, role: "attorney" }, client), e => e.status === 403);
    const started = await documentAction("office.upload.begin", beginBody, owner); assert.equal(started.state, "uploading"); assert.equal(started.chunkSize, DOCUMENT_LIMITS.chunkBytes);
    assert.equal(started.storage, undefined); assert.equal(started.path, undefined); assert.equal(started.leaseToken, undefined);
    for (let index = 0; index < partCount; index++) {
      const part = original.subarray(index * DOCUMENT_LIMITS.chunkBytes, (index + 1) * DOCUMENT_LIMITS.chunkBytes);
      assert.deepEqual(await documentAction("office.upload.part", { scope, id: fileId, index, base64: part.toString("base64") }, owner), { id: fileId, index, received: true });
    }
    const completion = await documentAction("office.upload.complete", { scope, id: fileId }, owner);
    assert.deepEqual(completion, { id: fileId, state: "complete", availability: "quarantined" });
    const stored = (await f.db.query("SELECT file_id,bucket,object_path,object_id,bytes,sha256,scan_state FROM calibugan_portal.document_originals WHERE file_id=$1", [fileId])).rows[0];
    assert.equal(stored.bucket, "calibugan-private-originals"); assert.equal(stored.object_path, `${scope}/${ids.owner}/${matterId}/${fileId}/original-${sha256}`); assert.equal(stored.sha256, sha256); assert.equal(stored.bytes, original.length); assert.equal(stored.scan_state, "pending");
    const buckets = (await f.db.query("SELECT bucket_id,count(*)::int AS count FROM storage.objects GROUP BY bucket_id ORDER BY bucket_id")).rows;
    assert.deepEqual(buckets, [{ bucket_id: "calibugan-private-originals", count: 1 }, { bucket_id: "calibugan-private-staging", count: partCount }]);
    for (const name of ["owner", "client", "other", "gateway", "scanner"]) assert.equal((await http.readAs(name, stored.bucket, stored.object_path)).status, 404, `${name} cannot directly read a quarantined original without a current scan lease`);
    await assert.rejects(documentAction("office.file.part", { scope, id: fileId, index: 0 }, owner), e => e.code === "PDS01");
    await assert.rejects(publish(), e => e.code === "PDS01");
    await assert.rejects(ownerRpc("export_matter", { s: scope, target: matterId }), e => e.code === "PDS01");
    assert.deepEqual(await clientRpc("client", { s: scope }), []);

    const before = await operator(paritySql);
    const waiting = await operator(queueSql);
    assert.equal(waiting.queue.waiting, 1);
    assert.equal(waiting.inventory.pending, 1);
    assert.equal(waiting.inventory.usable, 0);
    assert.equal(waiting.inventory.mismatched, 0);
    const firstClaim = await repository.claim();
    await f.db.query("UPDATE calibugan_portal.document_scan_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[firstClaim.jobId]);
    const lost = await operator(queueSql);
    assert.equal(lost.queue.expiredLeases,1);
    assert.equal(lost.queue.leased,0);
    assert.equal(lost.inventory.pending,1);
    const job = await repository.claim();
    assert.equal(job.jobId, firstClaim.jobId);
    assert.notEqual(job.leaseToken, firstClaim.leaseToken);
    assert.equal((await operator(queueSql)).queue.expiredLeases,0);
    assert.equal(job.fileId, fileId); assert.equal(job.objectId, stored.object_id); assert.equal(job.path, stored.object_path); assert.equal(job.parts.length, partCount);
    assert.equal((await operator(queueSql)).queue.leased, 1);
    const port = process.env.CALIBUGAN_TEST_CLAMD_PORT;
    let scans = 0;
    const version = { engine: "ClamAV 1.4.7", definitionsVersion: "29500", definitionsUpdatedAt: new Date(Date.now() - 60_000).toISOString() };
    const clamd = port ? createClamdClient({ host: "127.0.0.1", port: Number(port), timeoutMs: 60_000 }) : {
      // Deliberate deterministic test injection, never real antivirus proof.
      version: async () => ({ ...version }), scan: async bytes => { scans++; assert.deepEqual(bytes, original); return { outcome: "clean" }; },
    };
    t.diagnostic(port ? "Actual local ClamD INSTREAM is selected; Storage and Auth remain in-memory fixtures, not hosted acceptance." : "Deterministic ClamD adapter injected; SQL, RLS, gateway, repository, worker hashing and evidence persistence execute for real. No hosted or antivirus claim.");
    const scanned = await processClaim(job, { repository, clamd }); assert.equal(scanned.outcome, "clean"); assert.equal(scanned.completion.availability, "available");
    if (!port) assert.equal(scans, 1);
    const monitor = createScannerMonitor({pollIntervalMs:5000, definitionsMaxAgeMs:172_800_000});
    monitor.begin(); monitor.observed((await clamd.version()).definitionsUpdatedAt); monitor.finish(scanned);
    const worker = monitor.snapshot(), after = await operator(paritySql), scan = await operator(queueSql);
    assert.equal(scan.inventory.usable,1);
    assert.equal(scan.inventory.mismatched,0);
    assert.equal(scan.queue.waiting,0);
    assert.equal(before.manifestSha256,after.manifestSha256);
    const snapshot = {before,after,scan,worker};
    const review = assessDocuments(snapshot);
    assert.deepEqual(review.issues, []);
    assert.equal(review.activationAuthorized,false);
    assert.equal(review.checksPassed,true);
    for(const privateValue of [matterId, fileId, ids.owner, ids.client, job.jobId, job.path, job.leaseToken, sha256,
      "PRIVATE SYNTHETIC NARRATIVE", "synthetic-integration.pdf"])
      assert.equal(JSON.stringify(snapshot).includes(privateValue),false);
    assert.equal(assessDocuments({...snapshot,scan:waiting}).checksPassed,false);
    assert.equal(assessDocuments({...snapshot,worker:null}).observed,false);
    assert.ok(assessDocuments(snapshot,Date.now()+180_000).issues.includes("stale_or_unordered_observation"));
    assert.ok(assessDocuments({...snapshot,worker:{...worker,ready:false}}).issues.includes("worker_unavailable"));
    const proof = (await f.db.query("SELECT o.scan_state,o.scan_report_sha256,r.report_sha256,r.principal_id,r.evidence,r.canonical_report,r.outcome,j.state AS job_state FROM calibugan_portal.document_originals o JOIN calibugan_portal.document_scan_reports r ON r.file_id=o.file_id JOIN calibugan_portal.document_scan_jobs j ON j.id=r.job_id WHERE o.file_id=$1", [fileId])).rows[0];
    assert.equal(proof.scan_state, "clean"); assert.equal(proof.job_state, "completed"); assert.equal(proof.principal_id, ids.scanner); assert.equal(proof.scan_report_sha256, proof.report_sha256); assert.equal(proof.report_sha256, scanned.completion.reportSha256); assert.equal(proof.evidence.sha256, sha256); assert.equal(proof.evidence.bytes, original.length); assert.deepEqual(proof.evidence.partHashes, job.parts);
    assert.equal(proof.canonical_report.objectId, stored.object_id); assert.equal(proof.canonical_report.path, stored.object_path);
    assert.equal(await repository.claim(), null);
    for (const name of ["owner", "client", "other", "scanner"]) assert.equal((await http.readAs(name, stored.bucket, stored.object_path)).status, 404, `${name} has no direct Storage grant after scan completion`);
    assert.equal((await http.readAs("gateway", stored.bucket, stored.object_path)).status, 200);
    assert.deepEqual(await clientRpc("client", { s: scope }), [], "Clean originals are not automatically shared");

    const release = await publish(), releases = await clientRpc("client", { s: scope }); assert.equal(releases.length, 1); assert.equal(releases[0].id, release); assert.equal(releases[0].can_download, true);
    assert.equal(JSON.stringify(releases).includes("PRIVATE SYNTHETIC NARRATIVE"), false);
    const released = await operator(paritySql);
    assert.equal(released.releaseCount,1);
    assert.ok(assessDocuments({...snapshot,after:released}).issues.includes("inventory_changed"));
    const descriptor = await clientRpc("document", { s: scope, release }); assert.equal(descriptor.transfer, "chunks"); assert.equal(descriptor.size, original.length); assert.equal(descriptor.parts, partCount);
    for (const field of ["bucket", "path", "objectId", "leaseToken"]) assert.equal(Object.hasOwn(descriptor, field), false);
    await assert.rejects(documentAction("office.file.part", { scope, id: fileId, index: 0 }, client), e => e.status === 403);
    const beforeMfaDenial = http.calls.length;
    await assert.rejects(documentAction("document.part", { scope, id: release, index: 0 }, clientAal1), e => e.status === 404);
    assert.deepEqual(await f.rpc(ids.client, "client", { s: scope }, { aal: "aal1" }), []);
    assert.equal(http.calls.length, beforeMfaDenial, "AAL1 client denial happens before Storage I/O");
    await f.db.query("UPDATE auth.mfa_factors SET status='unverified' WHERE user_id=$1", [ids.client]);
    try {
      await assert.rejects(documentAction("document.part", { scope, id: release, index: 0 }, client), e => e.status === 404);
      assert.deepEqual(await clientRpc("client", { s: scope }), []);
      assert.equal(http.calls.length, beforeMfaDenial, "AAL2 without a current verified TOTP cannot reach Storage");
    } finally { await f.db.query("UPDATE auth.mfa_factors SET status='verified' WHERE user_id=$1", [ids.client]); }
    const received = [];
    for (let index = 0; index < partCount; index++) {
      const part = await documentAction("document.part", { scope, id: release, index }, client); assert.deepEqual(Object.keys(part).sort(), ["base64", "bytes", "index", "sha256"]);
      received.push(Buffer.from(part.base64, "base64"));
    }
    assert.deepEqual(Buffer.concat(received), original); assert.equal(hash(Buffer.concat(received)), sha256);
    const exported = await ownerRpc("export_matter", { s: scope, target: matterId }); assert.equal(exported.files[0].storage, "chunks"); assert.equal(exported.counts.fileBytes, original.length);
    const downloadEvents=async()=> (await f.db.query("SELECT count(*)::int n FROM calibugan_portal.document_access_events WHERE release_id=$1 AND event='document.download'",[release])).rows[0].n;
    assert.equal(await downloadEvents(),partCount,"Each delivered chunk records one verified read");
    let revoked = false;
    http.afterRangeRead = async () => { assert.equal(await ownerRpc("revoke", { s: scope, release, confirmed: true }), true); revoked = true; };
    await assert.rejects(documentAction("document.part", { scope, id: release, index: 0 }, client), e => e.status === 404);
    assert.equal(await downloadEvents(),partCount,"Revoked in-flight downloads add no successful read");
    assert.equal(revoked, true, "Actual SQL revocation occurs while the gateway is fetching a range");
    assert.deepEqual(await clientRpc("client", { s: scope }), []); assert.equal(await clientRpc("document", { s: scope, release }), null);
    await assert.rejects(documentAction("document.part", { scope, id: release, index: 1 }, client), e => e.status === 404);
    const retained = await documentAction("office.file.part", { scope, id: fileId, index: 0 }, owner);
    assert.equal(retained.sha256, hash(original.subarray(0, DOCUMENT_LIMITS.chunkBytes)), "Revocation preserves the attorney's authorized original");
    assert.equal((await ownerRpc("export_matter", { s: scope, target: matterId })).releases[0].revoked_at !== null, true);
    assert.notEqual((await operator(paritySql)).manifestSha256,released.manifestSha256,
      "changed release status invalidates parity without changing the number of records released");
    await f.db.query("UPDATE storage.objects SET metadata=jsonb_build_object('size',1) WHERE id=$1",[stored.object_id]);
    const mismatch = await operator(queueSql);
    assert.equal(mismatch.inventory.mismatched,1);
    assert.equal(mismatch.inventory.stale,1);
    assert.equal(mismatch.inventory.usable,0);
    assert.ok(assessDocuments({...snapshot,scan:mismatch}).issues.includes("storage_mismatch"));
    const calls = new Set(http.calls.filter(c => c.kind === "rpc").map(c => c.name));
    for (const name of ["object_part_commit", "object_finalize_commit", "scan_claim", "scan_renew", "scan_complete"]) assert.equal(calls.has(name), true, name + " executed through the actual repository/adapter contract");
    assert.deepEqual(http.failures, []);
  } catch (error) { t.diagnostic(JSON.stringify({ providerFailures: http.failures, lastCalls: http.calls.slice(-12), denied: http.denied })); throw error; }
});

test("typed and uploaded PDF releases share current authorization, hashes, audit and individual revocation", {timeout:120000},async t=>{
  const f=await databaseFixture();t.after(()=>f.db.close());
  const http=storageHttpFixture(f);
  const store=createPrivateDocumentStore(cfg,{auth:http.auth("gateway"),fetchImpl:http.fetch,provider:http.provider});
  const repository=createScannerRepository(cfg,{auth:http.auth("scanner"),fetchImpl:http.fetch});
  const scope="live",cid=randomUUID(),requestId=randomUUID();
  const as=(id,name,args)=>f.rpc(id,name,args);
  await as(ids.owner,"office_action",{s:scope,op:"case.create",b:{id:cid,recipient:ids.client,reference:"TEXT-1",title:"Synthetic typed snapshot",category:"Synthetic",parties:"Fictional",summary:"Private fixture"}});
  for(const [expected,stage] of [["pending_conflict","conflict_cleared"],["conflict_cleared","engaged"]]){
    await as(ids.owner,"office_action",{s:scope,op:"case.transition",b:{caseId:cid,expected,stage,reason:"Synthetic confirmation"}});
  }
  await as(ids.owner,"matter_access",{s:scope,op:"grant",b:{caseId:cid,role:"lawyer",email:"other@integration.invalid",confirmed:true}});
  const grant=await as(ids.owner,"matter_access",{s:scope,op:"grant",b:{caseId:cid,role:"client",email:"secondClient@integration.invalid",confirmed:true}});
  const input="Reviewed by Peña\nCafé — résumé (₱ amount in attached schedule).";
  // No character is silently lost. Unsupported PDF font coverage requires an
  // uploaded, embedded-font PDF, leaving the records and byte store untouched.
  assert.throws(()=>textSnapshot("法律文件"),e=>e.status===400);
  const source=input,pdf=textSnapshot(source);
  const delegate=ids.other;
  const service=createPortalService({...cfg,origin:"https://office.invalid"},{objectStore:store,
    auth:{identify:async()=>({access:"fixture",aal:"aal2",factors:[{id:ids.other,factor_type:"totp",status:"verified"}]})},
    provider:async(url,options)=>{
      const name=url.split("calibugan_portal_").at(-1),body=JSON.parse(options.body);
      assert.equal(JSON.stringify(body).includes(source),false,"No plaintext document is persisted in RPC payloads");
      try {return {ok:true,data:await as(delegate,name,body)};}
      catch(error){return {ok:false,status:error.code==="42501"?403:400,data:{code:error.code}};}
    }});
  const approved={op:"publish",scope,caseId:cid,recipient:ids.client,kind:"document",requestId,title:"Approved typed record",
    body:"The selected PDF only.",documentText:source,confirmed:true};
  const req=new Request("https://office.invalid");
  const pending=await service.api(req,approved);
  assert.deepEqual(pending,{ok:false,state:"awaiting_scan",fileId:requestId});
  assert.deepEqual(await as(ids.client,"client",{s:scope}),[]);
  assert.equal((await f.db.query("SELECT owner_id,uploader_id FROM calibugan_portal.document_uploads WHERE id=$1",[requestId])).rows[0].uploader_id,delegate);
  const job=await repository.claim();
  const version={engine:"ClamAV 1.4.7",definitionsVersion:"29500",definitionsUpdatedAt:new Date(Date.now()-60000).toISOString()};
  await processClaim(job,{repository,clamd:{version:async()=>version,scan:async bytes=>{
    assert.deepEqual(bytes,pdf.bytes);return {outcome:"clean"};
  }}});
  await assert.rejects(as(delegate,"attest_text_origin",{fid:requestId,digest:hash(pdf.bytes),source_revision:"1".repeat(64)}),e=>e.code==="42501");
  await assert.rejects(as(delegate,"publish_text_snapshot",{s:scope,target:ids.client,heading:"Forged revision",message:"Fixture",
    case_id:cid,file_id:requestId,confirmed:true,request_id:randomUUID(),source_sha256:"1".repeat(64)}),e=>e.code==="42501");
  const typed=await service.api(req,approved);
  assert.equal(typed.ok,true);
  assert.deepEqual(await service.api(req,approved),typed);
  const uploaded=await as(ids.owner,"publish_file",{s:scope,target:ids.secondClient,heading:"Same approved PDF",message:"Second recipient",
    case_id:cid,file_id:requestId,confirmed:true,request_id:randomUUID()});
  const evidence=(await f.db.query("SELECT release_id,source_kind,source_revision_sha256,content_sha256,approved_by FROM calibugan_portal.document_snapshots ORDER BY source_kind")).rows;
  assert.deepEqual(evidence.map(x=>[x.release_id,x.source_kind,x.source_revision_sha256,x.content_sha256,x.approved_by]),
    [[typed.id,"approved_text",hash(Buffer.from(source)),hash(pdf.bytes),delegate],[uploaded,"uploaded_pdf",hash(pdf.bytes),hash(pdf.bytes),ids.owner]]);
  const result=(await f.db.query("SELECT f.owner_id,f.content IS NULL no_inline,(SELECT count(*)::int FROM calibugan_portal.document_parts WHERE upload_id=f.id) db_parts,(SELECT count(*)::int FROM calibugan_portal.releases WHERE document_text IS NOT NULL) db_text FROM calibugan_portal.office_files f WHERE f.id=$1",[requestId])).rows[0];
  assert.deepEqual(result,{owner_id:ids.owner,no_inline:true,db_parts:0,db_text:0});
  const fetchRelease=async(who,id)=>{
    const rpc=(name,args)=>as(who,name,args);
    const metadata=await rpc("document",{s:scope,release:id});assert.equal(metadata.sha256,hash(pdf.bytes));
    const bytes=await documentAction("document.part",{scope,id,index:0},{rpc,membership:{scope,role:"client"},objectStore:store});
    assert.deepEqual(Buffer.from(bytes.base64,"base64"),pdf.bytes);
  };
  await fetchRelease(ids.client,typed.id);
  await fetchRelease(ids.secondClient,uploaded);
  assert.equal(await as(ids.secondClient,"document",{s:scope,release:typed.id}),null);
  for(const [id,release] of [[ids.client,typed.id],[ids.secondClient,uploaded]]){
    const logs=(await f.db.query("SELECT DISTINCT event FROM calibugan_portal.document_access_events WHERE release_id=$1 AND actor_id=$2 ORDER BY event",[release,id])).rows;
    assert.deepEqual(logs.map(x=>x.event),["document.download","document.view"]);
  }
  await as(ids.owner,"matter_access",{s:scope,op:"revoke",b:{caseId:cid,grantId:grant.id,confirmed:true}});
  assert.equal(await as(ids.secondClient,"document",{s:scope,release:uploaded}),null);
  assert.equal(await as(ids.secondClient,"document_part",{s:scope,release:uploaded,part_index:0}),null);
  await fetchRelease(ids.client,typed.id);
  assert.equal(await as(delegate,"revoke",{s:scope,release:typed.id,confirmed:true}),true);
  assert.equal(await as(ids.client,"document",{s:scope,release:typed.id}),null);
  assert.equal(await as(ids.client,"document_part",{s:scope,release:typed.id,part_index:0}),null);
  assert.equal((await f.db.query("SELECT count(*)::int n FROM calibugan_portal.document_originals WHERE file_id=$1",[requestId])).rows[0].n,1);
});

test("new approval of a retained PDF copies and verifies the original without changing old identifiers or bytes", {timeout:120000},async t=>{
  const f=await databaseFixture({legacy:true}); t.after(()=>f.db.close());
  const {caseId,fileId,releaseId,bytes}=f.historical;
  const scope="live",http=storageHttpFixture(f);
  const objectStore=createPrivateDocumentStore(cfg,{auth:http.auth("gateway"),fetchImpl:http.fetch,provider:http.provider});
  const repository=createScannerRepository(cfg,{auth:http.auth("scanner"),fetchImpl:http.fetch});
  const rpc=(who,name,args)=>f.rpc(who,name,args);
  const historical=await rpc(ids.client,"document_part",{s:scope,release:releaseId,part_index:0});
  assert.deepEqual(Buffer.from(historical.base64,"base64"),bytes);
  await rpc(ids.owner,"matter_access",{s:scope,op:"grant",b:{caseId,role:"lawyer",email:"other@integration.invalid",confirmed:true}});
  const service=createPortalService({...cfg,origin:"https://office.invalid"},{objectStore,
    auth:{identify:async()=>({access:"fixture",aal:"aal2",factors:[{id:ids.other,factor_type:"totp",status:"verified"}]})},
    provider:async(url,options)=>{
      const name=url.split("calibugan_portal_").at(-1);
      try{return {ok:true,data:await rpc(ids.other,name,JSON.parse(options.body))};}
      catch(e){return {ok:false,status:400,data:{code:e.code}};}
    }});
  const req=new Request("https://office.invalid"),approval={op:"publish",scope,caseId,fileId,requestId:randomUUID(),
    recipient:ids.client,kind:"document",title:"Second approval",body:"Exact retained original.",confirmed:true};
  const pending=await service.api(req,approval);
  assert.equal(pending.state,"awaiting_scan");
  const claim=await repository.claim();
  const version={engine:"ClamAV 1.4.7",definitionsVersion:"29500",definitionsUpdatedAt:new Date(Date.now()-60000).toISOString()};
  await processClaim(claim,{repository,clamd:{version:async()=>version,scan:async incoming=>{
    assert.deepEqual(incoming,bytes);return {outcome:"clean"};
  }}});
  const released=await service.api(req,approval);
  assert.equal(released.ok,true);assert.notEqual(released.id,releaseId);
  const read=(await f.db.query("SELECT f.id,f.owner_id,f.content,o.sha256 FROM calibugan_portal.office_files f JOIN calibugan_portal.document_originals o ON o.file_id=f.id WHERE f.id=$1",[fileId])).rows[0];
  assert.equal(read.id,fileId);assert.equal(read.owner_id,ids.owner);assert.deepEqual(Buffer.from(read.content),bytes);assert.equal(read.sha256,hash(bytes));
  for(const id of [releaseId,released.id]){
    const part=await documentAction("document.part",{scope,id,index:0},{membership:{scope,role:"client"},objectStore,
      rpc:(name,args)=>rpc(ids.client,name,args)});
    assert.deepEqual(Buffer.from(part.base64,"base64"),bytes);
  }
  assert.equal(await rpc(ids.owner,"revoke",{s:scope,release:released.id,confirmed:true}),true);
  assert.equal(await rpc(ids.client,"document",{s:scope,release:released.id}),null);
  assert.equal((await rpc(ids.client,"document",{s:scope,release:releaseId})).sha256,hash(bytes));
});
