import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID as id } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRecoveryDatabase, restoreRecoveryInMemory } from "../scripts/verify-portal-backup.mjs";
import { createRecoveryCopy, openRecoveryCopy, validateRecoverySnapshot } from "../preview/portal-backup.js";
import { recoveryExport } from "../app/portal-recovery-bundle.mjs";

const owner = id(), other = id(), client = id(), selected = id(), elsewhere = id(), file = id(), date = id(), task = id(), change = id();
const content = Buffer.from("%PDF-1.7\nSynthetic recovery original\n%%EOF\n");
const digest = createHash("sha256").update(content).digest("hex");
const denied = error => error.code === "42501";
let db;
async function query(sql, args = [], user = owner, aal = "aal2") {
  return db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated", aal })]);
    await tx.exec("SET LOCAL ROLE authenticated");
    return (await tx.query(sql, args)).rows[0].answer;
  });
}
const exportMatter = (user = owner, matter = selected, scope = "live", aal) =>
  query("SELECT public.calibugan_portal_export_matter($1,$2) AS answer", [scope, matter], user, aal);

before(async () => {
  db = await createRecoveryDatabase();
  // Provider schemas are local fixtures. Run the actual post-v1 SQL, including
  // MFA, private originals and the final recovery wrapper, in migration order.
  await db.exec(`
    ALTER TABLE auth.users ADD COLUMN email text UNIQUE;
    CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),factor_type text,status text);
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text NOT NULL REFERENCES storage.buckets(id),name text NOT NULL,metadata jsonb,UNIQUE(bucket_id,name));
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION storage.allow_any_operation(operations text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;`);
  for (const migration of ["client_onboarding", "public_inquiries", "required_authenticator",
    "private_object_documents", "document_scan_worker", "private_document_capacity",
    "matter_team", "matter_research", "matter_review", "review_recovery"]) {
    await db.exec(await readFile("supabase/calibugan_" + migration + ".sql", "utf8"));
  }
  for (const user of [owner, other, client]) {
    await db.query("INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,now())", [user]);
    await db.query("INSERT INTO auth.mfa_factors VALUES($1,$2,'totp','verified')", [id(), user]);
    await db.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('live',$1,$2,'Synthetic owner')",
      [user, user === client ? "client" : "attorney"]);
  }
  for (const matter of [selected, elsewhere]) {
    await db.query(`INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage)
      VALUES($1,'live',$2,$3,$4,'Private matter','Synthetic','Synthetic parties','Current facts','engaged')`, [matter, owner, client, matter.slice(0, 8)]);
    await db.query(`INSERT INTO calibugan_portal.research_items(id,scope,owner_id,origin_case,kind,title,locator,body,retired_at)
      VALUES($1,'live',$2,$3,'matter','Reference','Page 1',$4,now())`, [id(), owner, matter, matter === selected ? "Private research" : "Outside matter"]);
  }
  await db.query(`INSERT INTO calibugan_portal.research_items(id,scope,owner_id,origin_case,kind,title,locator,body,url)
    VALUES($1,'live',$2,$3,'authority','Authority','Section 2','Synthetic excerpt','https://sc.judiciary.gov.ph/test/'),
          ($4,'live',$2,$3,'template','Template','Section 3','Synthetic example','')`, [id(), owner, selected, id()]);
  await db.query("INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content) VALUES($1,'live',$2,$3,'test.pdf','application/pdf',$4)", [file, owner, selected, content]);
  await db.query(`INSERT INTO calibugan_portal.office_work(id,scope,owner_id,case_id,kind,label,due,source,state)
    VALUES($1,'live',$2,$3,'hearing','New date','2027-04-19','Court notice','confirmed')`, [date, owner, selected]);
  const grant = id();
  await db.query("INSERT INTO calibugan_portal.team_grants(id,scope,owner_id,case_id,member_id,role) VALUES($1,'live',$2,$3,$4,'associate')", [grant, owner, selected, other]);
  await db.query(`INSERT INTO calibugan_portal.team_tasks(id,scope,owner_id,case_id,assignee_id,grant_id,label)
    VALUES($1,'live',$2,$3,$4,$5,'Follow up')`, [task, owner, selected, other, grant]);
  await db.query(`INSERT INTO calibugan_portal.team_events(id,scope,owner_id,case_id,actor_id,action,target_id,version,detail) OVERRIDING SYSTEM VALUE
    VALUES(9007199254740993,'live',$1,$2,$1,'assign',$3,1,$4)`, [owner, selected, task, { assigneeId: other, grantId: grant }]);
  await db.query(`INSERT INTO calibugan_portal.matter_changes(id,scope,owner_id,case_id,file_id,file_hash,locator,passage,uncertainty,work_id,
    prior_date,proposed_date,accepted_date,previous_summary,proposed_summary,accepted_summary,frame,status,version,rationale,task_id,decided_at)
    VALUES($1,'live',$2,$3,$4,$5,'Page 2','Fictional change','',$6,'2027-04-01','2027-04-18','2027-04-19',
    'Former facts','Proposed facts','Current facts',$5,'corrected',2,'Corrected by counsel',$7,now())`, [change, owner, selected, file, digest, date, task]);
  await db.query(`INSERT INTO calibugan_portal.matter_findings(scope,owner_id,case_id,change_id,kind,target,label,excerpt,reason)
    VALUES('live',$1,$2,$3,'brief',$2,'Brief','Old date','Verify correction')`, [owner, selected, change]);
  await db.query("INSERT INTO calibugan_portal.matter_links VALUES('live',$1,$2,$3,'brief',$2)", [owner, selected, date]);
  await db.query(`INSERT INTO calibugan_portal.matter_log(scope,owner_id,case_id,request_id,command,fingerprint,result)
    VALUES('live',$1,$2,$3,'decide',$4,$5)`, [owner, selected, id(), digest, { id: change, status: "corrected", taskId: task }]);
});
after(async () => db?.close());

test("all scoped review records survive encrypted export and inert verification, without grants", async () => {
  const source = await exportMatter(), history = source.reviewHistory;
  assert.equal(source.counts.reviewRows, 9);
  assert.deepEqual(history.counts, { matter_changes: 1, matter_links: 1, matter_findings: 1, matter_log: 1, research_items: 3, team_tasks: 1, team_events: 1 });
  assert.equal(history.team_events[0].id, "9007199254740993");
  assert.equal(history.matter_changes[0].accepted_date, "2027-04-19");
  assert.doesNotMatch(JSON.stringify(source), /Outside matter|grant_id|grantId|team_grants|team_receipts|mfa_factors/);
  const passphrase = "Synthetic recovery statement";
  const copy = await createRecoveryCopy({ scope: "live", id: selected, passphrase, request: async (op, args) => {
    if (op === "office.export") return { result: await recoveryExport(args, {
      membership: { scope: "live", role: "attorney" }, rpc: async () => source,
    }) };
    assert.equal(op, "office.file");
    return { result: await query("SELECT public.calibugan_portal_file('live',$1) AS answer", [args.id]) };
  } });
  assert.equal(Buffer.from(await copy.blob.arrayBuffer()).includes("Corrected by counsel"), false);
  const opened = await openRecoveryCopy({ blob: copy.blob, passphrase });
  assert.deepEqual(opened.snapshot, source);
  const restored = await restoreRecoveryInMemory(opened);
  assert.deepEqual(restored.reviewHistory.counts, history.counts);
  assert.equal(restored.restoredPermissions, 0);
  assert.equal(restored.activeReleases, 0);
  assert.equal(restored.hostedDataChanged, false);
});

test("earlier decision archives remain readable while new exports require complete v2 evidence", async () => {
  const source = await exportMatter(), h = source.reviewHistory;
  assert.equal(h.version, 2);
  for (const row of h.matter_changes) {
    for (const key of ["source_channel","received_on","source_version","supersedes","deferrals"]) delete row[key];
  }
  for (const row of h.matter_findings) {
    delete row.connection;
    delete row.source;
  }
  assert.throws(() => validateRecoverySnapshot(source), /incomplete/);
  h.version = 1;
  assert.equal(validateRecoverySnapshot(source), source);
  await assert.rejects(recoveryExport({ id: selected, scope: "live" }, {
    membership: { scope: "live", role: "attorney" }, requireReviewHistory: true, rpc: async () => source,
  }), e => e.status === 503);
});

test("ownership and MFA still apply even to a delegated user, with no access to old functions", async () => {
  for (const principal of [client, other]) await assert.rejects(exportMatter(principal), denied);
  await assert.rejects(exportMatter(owner, selected, "review"), denied);
  await assert.rejects(exportMatter(owner, selected, "live", "aal1"), denied);
  for (const name of ["export_matter_pre_review", "review_recovery_rows"])
    await assert.rejects(query("SELECT calibugan_portal." + name + "('live',$1) AS answer", [selected]), denied);
});

test("foreign references, missing data, extra authority fields and an unupgraded database fail closed", async () => {
  const source = await exportMatter();
  for (const edit of [
    h => { h.version++; }, h => { h.matter_log.length = 0; }, h => { h.team_tasks[0].grant_id = id(); },
    h => { h.team_events[0].detail.grantId = id(); }, h => { h.matter_changes[0].file_hash = "1".repeat(64); },
    h => { h.matter_findings[0].target = elsewhere; }, h => { h.research_items[0].origin_case = elsewhere; },
    h => { h.matter_links[0].scope = "review"; }, h => { h.team_tasks[0].owner_id = other; },
    h => { h.matter_log[0].result.token = "forged"; }, h => { h.matter_findings[0].replacement = id(); },
    h => { h.matter_log[0].case_id = elsewhere; }, h => { h.research_items[1] = h.research_items[0]; },
  ]) {
    const bad = structuredClone(source); edit(bad.reviewHistory);
    assert.throws(() => validateRecoverySnapshot(bad), /incomplete/);
  }
  delete source.reviewHistory;
  assert.throws(() => validateRecoverySnapshot(source), /incomplete/);
  delete source.counts.reviewRows;
  assert.equal(validateRecoverySnapshot(source), source, "Legacy v1 archives remain readable");
  await assert.rejects(recoveryExport({ id: selected, scope: "live" }, {
    membership: { scope: "live", role: "attorney" }, requireReviewHistory: true, rpc: async () => source,
  }), e => e.status === 503);
  const oldFlag = process.env.CALIBUGAN_MATTER_REVIEW;
  try {
    process.env.CALIBUGAN_MATTER_REVIEW = "true";
    await assert.rejects(recoveryExport({ id: selected, scope: "live" }, {
      membership: { scope: "live", role: "attorney" }, rpc: async () => source,
    }), e => e.status === 503 && /No partial copy/.test(e.message));
  } finally {
    if (oldFlag === undefined) delete process.env.CALIBUGAN_MATTER_REVIEW;
    else process.env.CALIBUGAN_MATTER_REVIEW = oldFlag;
  }
});

test("pending and resolved findings preserve both delegated and docket task references", async () => {
  const source = await exportMatter();
  const docketTask = id();
  source.work.push({ ...source.work[0], id: docketTask, kind: "task", state: "open" });
  source.counts.work++;
  const h = source.reviewHistory;
  for (const target of [task, docketTask]) {
    Object.assign(h.matter_links[0], { kind: "task", target });
    Object.assign(h.matter_findings[0], { kind: "task", target, resolution: null, resolved_at: null });
    assert.equal(validateRecoverySnapshot(source), source);
    Object.assign(h.matter_findings[0], { resolution: "Checked", resolved_at: source.exportedAt });
    assert.equal(validateRecoverySnapshot(source), source);
  }
  for (const target of [date, id()]) {
    h.matter_findings[0].target = target;
    assert.throws(() => validateRecoverySnapshot(source), /incomplete/);
  }
});

test("over-limit audit history aborts the whole export", async () => {
  await db.query(`INSERT INTO calibugan_portal.team_events(scope,owner_id,case_id,actor_id,action,target_id)
    SELECT 'live',$1,$2,$1,'assign',gen_random_uuid() FROM generate_series(1,4096)`, [owner, elsewhere]);
  await assert.rejects(exportMatter(owner, elsewhere), error => error.code === "PRB01");
  assert.equal((await exportMatter()).counts.reviewRows, 9);
});

test("combined metadata cap refuses a small row count with excessive research evidence", async () => {
  const large = id();
  await db.query(`INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage)
    VALUES($1,'live',$2,$3,'QA-LARGE','Large matter','Synthetic','Synthetic parties','Current facts','engaged')`, [large, owner, client]);
  await db.query(`INSERT INTO calibugan_portal.research_items(id,scope,owner_id,origin_case,kind,title,locator,body,retired_at)
    SELECT gen_random_uuid(),'live',$1,$2,'template','Old template','Page 1',repeat('x',4000),now() FROM generate_series(1,530)`,
    [owner, large]);
  await assert.rejects(exportMatter(owner, large), error => error.code === "PRB01");
});
