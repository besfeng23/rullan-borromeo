import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRecoveryDatabase, restoreRecoveryInMemory } from "../scripts/verify-portal-backup.mjs";
import { createRecoveryCopy, openRecoveryCopy, validateRecoverySnapshot } from "../preview/portal-backup.js";

const names = ["owner", "client", "other", "unverified", "outsider"];
const ids = Object.fromEntries(names.map((name, index) => [name, `71000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`]));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const value = async (db, sql, args = []) => (await db.query(sql, args)).rows[0].value;
const denied = error => error.code === "42501";
function pdf(padding = 0) {
  const parts = [Buffer.from("%PDF-1.7\n% Fictional recovery fixture\n")], offsets = [0]; let size = parts[0].length;
  for (const [index, body] of ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>"].entries()) {
    offsets.push(size); const part = Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`); parts.push(part); size += part.length;
  }
  parts.push(Buffer.alloc(padding, 32)); size += padding;
  parts.push(Buffer.from("xref\n0 4\n0000000000 65535 f \n" + offsets.slice(1).map(n => String(n).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`));
  return Buffer.concat(parts);
}

describe("complete owner matter recovery · actual PostgreSQL, crypto and isolated restore", { concurrency: false }, () => {
  let db, caseId, reviewCase, otherCase, legacyId, chunkedId, activeRelease, revokedRelease, original, snapshot;
  const legacy = pdf(), large = pdf(3 * 1024 * 1024);
  const actor = (user, fn, role = "authenticated", claims = {}) => db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role, aal: "aal1", is_anonymous: false, ...claims })]);
    assert.ok(["authenticated", "anon"].includes(role)); await tx.exec(`SET LOCAL ROLE ${role}`); return fn(tx);
  });
  const rpc = (user, operation, args = [], scope = "live") => actor(user, tx => value(tx, `SELECT public.calibugan_portal_${operation}(${[scope, ...args].map((_, i) => "$" + (i + 1)).join(",")}) AS value`, [scope, ...args]));
  async function newCase(owner, scope = "live") {
    const id = randomUUID();
    await db.query(`INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage,conflict_reason,engagement_reason)
      VALUES($1,$2,$3,$4,$5,'Fictional recovery matter','Synthetic','Fictional parties','Private fictional intake','engaged','Synthetic conflict clearance','Separate synthetic engagement')`, [id, scope, owner, scope === "live" ? ids.client : owner, "QA-" + id.slice(0, 8)]);
    return id;
  }
  before(async () => {
    db = await createRecoveryDatabase();
    for (const name of names) {
      await db.query("INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,$2)", [ids[name], name === "unverified" ? null : "2026-12-08T00:00:00Z"]);
      if (name !== "outsider") await db.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('live',$1,$2,$3)", [ids[name], name === "client" ? "client" : "attorney", "Synthetic " + name]);
    }
    await db.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('review',$1,'review_operator','Synthetic review')", [ids.owner]);
    caseId = await newCase(ids.owner); reviewCase = await newCase(ids.owner, "review"); otherCase = await newCase(ids.other);
    await db.query(`INSERT INTO calibugan_portal.office_entries(id,scope,owner_id,case_id,kind,title,body)
      SELECT gen_random_uuid(),'live',$1,$2,'note','Fictional note '||n,'Private fictional record '||n FROM generate_series(1,520) n`, [ids.owner, caseId]);
    await db.query(`INSERT INTO calibugan_portal.office_entries(id,scope,owner_id,case_id,kind,title,body,amount)
      VALUES(gen_random_uuid(),'live',$1,$2,'fee','Synthetic fee','Private fee record',12345),
      (gen_random_uuid(),'live',$1,$2,'expense','Synthetic expense','Private expense record',678)`, [ids.owner, caseId]);
    await db.query("INSERT INTO calibugan_portal.office_work(id,scope,owner_id,case_id,kind,label,due,source,state) VALUES(gen_random_uuid(),'live',$1,$2,'hearing','Synthetic confirmed hearing','2027-01-10','Fictional source','confirmed')", [ids.owner, caseId]);
    await db.query("INSERT INTO calibugan_portal.office_events(id,scope,owner_id,case_id,event,reason) OVERRIDING SYSTEM VALUE VALUES(9007199254740993,'live',$1,$2,'synthetic.event','Preserve bigint identity exactly')", [ids.owner, caseId]);
    await db.query("INSERT INTO calibugan_portal.office_google_refs(id,scope,owner_id,case_id,title,url) VALUES(gen_random_uuid(),'live',$1,$2,'Synthetic reference','https://docs.google.com/document/d/synthetic_document_id/edit')", [ids.owner, caseId]);
    legacyId = randomUUID(); chunkedId = randomUUID();
    await db.query("INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content) VALUES($1,'live',$2,$3,'legacy.pdf','application/pdf',$4)", [legacyId, ids.owner, caseId, legacy]);
    await rpc(ids.owner, "upload_begin", [JSON.stringify({ id: chunkedId, caseId, name: "larger-synthetic.pdf", mime: "application/pdf", size: large.length, sha256: hash(large) })]);
    for (let index = 0, start = 0; start < large.length; index++, start += 1048576)
      await rpc(ids.owner, "upload_part", [chunkedId, index, large.subarray(start, start + 1048576).toString("base64")]);
    await rpc(ids.owner, "upload_complete", [chunkedId]);
    activeRelease = await rpc(ids.owner, "publish_file", [ids.client, "Fictional current release", "Approved synthetic original", caseId, chunkedId, true, randomUUID()]);
    revokedRelease = await rpc(ids.owner, "publish_file", [ids.client, "Fictional revoked release", "Historical original", caseId, legacyId, true, randomUUID()]);
    await rpc(ids.owner, "revoke", [revokedRelease, true]);
    // Other records are deliberately outside the selected export boundary.
    for (const [scope, owner, cid] of [["review", ids.owner, reviewCase], ["live", ids.other, otherCase]])
      await db.query("INSERT INTO calibugan_portal.office_entries(id,scope,owner_id,case_id,kind,title,body) VALUES(gen_random_uuid(),$1,$2,$3,'note','Outside export','Must not appear')", [scope, owner, cid]);
    original = await value(db, "SELECT jsonb_build_object('cases',(SELECT count(*) FROM calibugan_portal.office_cases),'entries',(SELECT count(*) FROM calibugan_portal.office_entries),'files',(SELECT count(*) FROM calibugan_portal.office_files),'releases',(SELECT count(*) FROM calibugan_portal.releases),'audit',(SELECT count(*) FROM calibugan_portal.audit_events)) AS value");
  });
  after(async () => { await db?.close(); });

  test("snapshot is complete beyond list caps and keeps owner/scope, bigint IDs, originals and revocations", async () => {
    snapshot = await rpc(ids.owner, "export_matter", [caseId]);
    validateRecoverySnapshot(snapshot);
    assert.equal(snapshot.entries.length, 522); assert.equal(snapshot.work.length, 1); assert.equal(snapshot.googleRefs.length, 1);
    assert.equal(snapshot.events.some(e => e.id === "9007199254740993"), true);
    assert.equal(snapshot.counts.fileBytes, legacy.length + large.length);
    assert.equal(snapshot.files.find(f => f.id === legacyId).sha256, hash(legacy));
    assert.equal(snapshot.files.find(f => f.id === chunkedId).sha256, hash(large));
    assert.equal(snapshot.releases.find(r => r.id === activeRelease).revoked_at, null);
    assert.ok(snapshot.releases.find(r => r.id === revokedRelease).revoked_at);
    assert.equal(snapshot.releaseAudit.length, 3);
    assert.equal(JSON.stringify(snapshot).includes("Must not appear"), false);
    for (const field of ["memberships", "auth", "sessions", "invitations", "document_uploads"]) assert.equal(Object.hasOwn(snapshot, field), false);
    assert.equal((await rpc(ids.owner, "case_detail", [caseId])).entries.length < snapshot.entries.length, true, "Export must not reuse truncated detail lists");
  });

  test("wrong owner, client, scope, anonymous, unverified and revoked membership cannot export", async () => {
    for (const user of [ids.other, ids.client, ids.outsider, ids.unverified]) await assert.rejects(rpc(user, "export_matter", [caseId]), denied);
    await assert.rejects(rpc(ids.owner, "export_matter", [caseId], "review"), denied);
    await assert.rejects(actor(ids.owner, tx => tx.query("SELECT public.calibugan_portal_export_matter('live',$1)", [caseId]), "anon"), denied);
    await assert.rejects(actor(ids.owner, tx => tx.query("SELECT public.calibugan_portal_export_matter('live',$1)", [caseId]), "authenticated", { is_anonymous: true }), denied);
    await db.query("UPDATE calibugan_portal.memberships SET active=false WHERE scope='live' AND user_id=$1", [ids.owner]);
    try { await assert.rejects(rpc(ids.owner, "export_matter", [caseId]), denied); }
    finally { await db.query("UPDATE calibugan_portal.memberships SET active=true WHERE scope='live' AND user_id=$1", [ids.owner]); }
    assert.equal((await rpc(ids.owner, "export_matter", [reviewCase], "review")).scope, "review");
  });

  test("real RPC export and file parts encrypt, decrypt and restore exact records without release authority", async () => {
    const calls = [], passphrase = "Synthetic recovery verification phrase";
    const request = async (op, body) => {
      calls.push({ op, body }); assert.equal(Object.hasOwn(body, "passphrase"), false);
      const args = op === "office.file.part" ? [body.id, body.index] : [body.id];
      const method = { "office.export": "export_matter", "office.file": "file", "office.file.part": "file_part" }[op];
      assert.ok(method); return { result: await rpc(ids.owner, method, args, body.scope) };
    };
    const copy = await createRecoveryCopy({ scope: "live", id: caseId, passphrase, request });
    const opened = await openRecoveryCopy({ blob: copy.blob, passphrase });
    assert.equal(opened.snapshot.entries.length, 522); assert.deepEqual(Buffer.from(opened.files.get(chunkedId)), large);
    assert.deepEqual(Buffer.from(opened.files.get(legacyId)), legacy);
    const verification = await restoreRecoveryInMemory(opened);
    assert.equal(verification.verified, true); assert.deepEqual(verification.counts, opened.snapshot.counts);
    assert.equal(verification.activeReleases, 0); assert.equal(verification.restoredPermissions, 0); assert.equal(verification.hostedDataChanged, false);
    assert.equal(calls.filter(c => c.op === "office.file.part").length, 4);
    assert.equal((await rpc(ids.client, "client")).length, 1, "The separate source retains its original current release");
    assert.equal(await value(db, "SELECT revoked_at IS NOT NULL AS value FROM calibugan_portal.releases WHERE id=$1", [revokedRelease]), true);
    const afterCounts = await value(db, "SELECT jsonb_build_object('cases',(SELECT count(*) FROM calibugan_portal.office_cases),'entries',(SELECT count(*) FROM calibugan_portal.office_entries),'files',(SELECT count(*) FROM calibugan_portal.office_files),'releases',(SELECT count(*) FROM calibugan_portal.releases),'audit',(SELECT count(*) FROM calibugan_portal.audit_events)) AS value");
    assert.deepEqual(afterCounts, original);
    const damaged = new Map(opened.files); damaged.set(chunkedId, new Uint8Array(large.length));
    await assert.rejects(restoreRecoveryInMemory({ snapshot: opened.snapshot, files: damaged }), /comparison failed/);
  });

  test("oversized metadata or file allowance refuses the entire copy explicitly", async () => {
    const big = await newCase(ids.owner);
    await db.query("INSERT INTO calibugan_portal.office_entries(id,scope,owner_id,case_id,kind,title,body) SELECT gen_random_uuid(),'live',$1,$2,'note','Synthetic large note',repeat('x',10000) FROM generate_series(1,220)", [ids.owner, big]);
    await assert.rejects(rpc(ids.owner, "export_matter", [big]), error => error.code === "PRB01");
    const files = await newCase(ids.owner);
    await db.query("INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content,byte_count,content_sha256) SELECT gen_random_uuid(),'live',$1,$2,'preexisting-large.pdf','application/pdf',NULL,26214400,repeat('1',64) FROM generate_series(1,5)", [ids.owner, files]);
    await assert.rejects(rpc(ids.owner, "export_matter", [files]), error => error.code === "PRB02");
  });

  test("additive rollback disables export while retaining every original and audit row", async () => {
    const before = await value(db, "SELECT jsonb_build_object('files',(SELECT count(*) FROM calibugan_portal.office_files),'events',(SELECT count(*) FROM calibugan_portal.office_events),'releases',(SELECT count(*) FROM calibugan_portal.releases)) AS value");
    await db.exec(await readFile("supabase/rollback/calibugan_matter_recovery_export.sql", "utf8"));
    await assert.rejects(rpc(ids.owner, "export_matter", [caseId]), denied);
    assert.deepEqual(await value(db, "SELECT jsonb_build_object('files',(SELECT count(*) FROM calibugan_portal.office_files),'events',(SELECT count(*) FROM calibugan_portal.office_events),'releases',(SELECT count(*) FROM calibugan_portal.releases)) AS value"), before);
  });
});
