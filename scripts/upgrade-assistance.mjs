// A local upgrade rehearsal. Read only the pinned predecessor tree from Git.
// All databases and identities are synthetic. There is no hosted
// connection, service credential, active release import or model transport.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stagedMatterSql } from "./stage-matter-sql.mjs";
import { createRecoveryCopy, openRecoveryCopy, validateRecoverySnapshot } from "../preview/portal-backup.js";
import { restoreRecoveryInMemory } from "./verify-portal-backup.mjs";
import { recoveryExport } from "../app/portal-recovery-bundle.mjs";
import { documentAction } from "../app/portal-documents.mjs";
import { assist } from "../app/matter-assistance.mjs";
const previous = "f518efda32113664ee112d1afd8963ae1f873e02";
const root = fileURLToPath(new URL("../",import.meta.url));
const git = (...args) => execFileSync("git",["--no-replace-objects",...args],{cwd:root});
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
async function baseline(){
  const dir=await mkdtemp(join(root,"node_modules","calibugan-rehearsal-"));
  try {
    for(const folder of ["scripts","app","supabase"]) await mkdir(join(dir,folder));
    // Use the old fixture and migrations, with the new in-memory storage driver.
    const names=git("ls-tree","-r","--name-only",previous,"supabase").toString().split("\n")
      .filter(name=>/^supabase\/calibugan_[a-z_0-9]+\.sql$/.test(name));
    for (const path of [...names,"scripts/review-fixture.mjs","app/common.mjs","app/portal-documents.mjs",
      "app/private-document-store.mjs","app/document-machine-auth.mjs"])
      await writeFile(join(dir,path),git("cat-file","blob",previous+":"+path));
    const driver="scripts/assistance-fixture.mjs";
    await copyFile(join(root,driver),join(dir,driver));
    const {createAssistanceFixture}=await import(pathToFileURL(join(dir,driver)).href);
    return await createAssistanceFixture();
  } finally { await rm(dir,{recursive:true,force:true}); }
}
const f=await baseline();
const {pg,scope,caseId,fileId,fileHash,workId,owner,other,client,bytes,passage,documentStore}=f;
// The pinned legacy fixture predates session IDs. Populate a separate simulated
// Auth table without rewriting its migrations or any application records.
const sessions=new Map(f.machineSessions);
await pg.exec('CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,aal text,factor_id uuid,not_after timestamptz)');
for(const actor of [owner,other,client]) sessions.set(actor,randomUUID());
for(const [actor,sid] of sessions){
  const aal=f.machineSessions.has(actor)?"aal1":"aal2";
  await pg.query("INSERT INTO auth.sessions VALUES($1,$2,$3,(SELECT id FROM auth.mfa_factors WHERE user_id=$2),NULL)",[sid,actor,aal]);
}
const as=(id,sql,params=[],aal='aal2')=>pg.transaction(async tx=>{
  await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:id,session_id:sessions.get(id),role:'authenticated',aal,is_anonymous:false})]);
  await tx.exec('SET LOCAL ROLE authenticated');
  const {rows}=await tx.query(sql,params);
  return rows.length?Object.values(rows[0])[0]:undefined;
});
const command=b=>({confirmed:true,requestId:randomUUID(),caseId,...b});
const review=(op,b,who=owner,aal="aal2")=>as(who,"SELECT public.calibugan_portal_review($1,$2,$3)",[scope,op,b],aal);
const gated=(who=owner,aal="aal2")=>as(who,"SELECT public.calibugan_portal_export_matter($1,$2)",[scope,caseId],aal);
const inbox=()=>as(client,"SELECT public.calibugan_portal_client($1)",[scope]);
const file=()=>as(owner,"SELECT public.calibugan_portal_file($1,$2)",[scope,fileId]);
const denial={code:"42501"};
const passphrase=randomUUID();
const membership={scope,role:"review_operator"};
const lockFile=name=>readFile(join(root,"supabase/operations/calibugan_matter_"+name+".sql"),"utf8");
const request=async(op,args)=>{
  if(op==="office.export")return {result:await recoveryExport(args,{membership,requireReviewHistory:true,rpc:()=>gated()})};
  assert.equal(args.id,fileId);
  if(op==="office.file")return {result:await file()};
  assert.equal(op,"office.file.part");
  return {result:await documentAction(op,args,{membership,objectStore:documentStore,rpc:(name,b)=>{
    assert.equal(name,"file_part");
    return as(owner,"SELECT public.calibugan_portal_file_part($1,$2,$3)",[b.s,b.target,b.part_index]);
  }})};
};
const archive=()=>createRecoveryCopy({scope,id:caseId,passphrase,request});
async function verify({blob}){
  const opened=await openRecoveryCopy({blob,passphrase});
  assert.deepEqual(Buffer.from(opened.files.get(fileId)),bytes);
  const restored=await restoreRecoveryInMemory(opened);
  assert.equal(restored.originalHashes,"all matched");
  assert.equal(restored.restoredPermissions,0);
  assert.equal(restored.activeReleases,0);
  assert.equal(restored.hostedDataChanged,false);
  assert.equal(restored.reviewHistory.restoredAs,"inert evidence");
  return opened.snapshot;
}
function evidence(snapshot) {
  const {exportedAt,...records}=validateRecoverySnapshot(snapshot);
  assert.ok(exportedAt);
  assert.doesNotMatch(JSON.stringify(records),/assistance_requests|scan_claim|document_principals|lease_token|mfa_factors|team_grants/);
  return records;
}
try {
  assert.equal((await pg.query("SELECT to_regclass('calibugan_portal.assistance_requests') AS t")).rows[0].t,null);
  const original=await review("detail",{caseId});
  assert.deepEqual(original.cleanFiles,[fileId]);
  // Emulate a previously accepted cutover on this one local database.
  await pg.query("UPDATE calibugan_portal.document_storage_policy SET activation_evidence_sha256=$1,gate_activated_at=clock_timestamp(),uploads_enabled=true",[original.frame]);
  const frame=await review("detail",{caseId});
  const p=command({frame:frame.frame,fileId,fileHash,workId,locator:"Page 1",passage,uncertainty:"Check receipt.",
    summary:"Hearing moved.",newDate:"2027-01-28",impacts:[{type:"brief",id:caseId,label:"Matter brief",connection:"inferred",
      source:passage,excerpt:"initial hearing",reason:"Check earlier hearing."}]});
  await review("propose",p);
  await review("decide",command({changeId:p.requestId,version:1,decision:"approve",reason:"Checked source.",
    summary:"Corrected hearing date.",newDate:p.newDate,assignee:owner,task:"Check witness."}));
  await review("publish",command({changeId:p.requestId,recipient:client,recipientName:frame.recipient.name,
    matterTitle:frame.detail.cases[0].title,expectedDate:p.newDate,body:"Hearing on January 28."}));
  const released=await inbox();
  assert.equal(released.length,1);
  const copy=await archive(),before=evidence(await verify(copy));
  assert.equal(before.reviewHistory.version,2);
  assert.equal(before.reviewHistory.matter_changes[0].status,"corrected");
  const damaged=Buffer.from(await copy.blob.arrayBuffer());
  damaged[damaged.length-1]^=1;
  await assert.rejects(openRecoveryCopy({blob:new Blob([damaged]),passphrase}));
  const sql=await stagedMatterSql({upgrade:true});
  await pg.exec(sql);
  await assert.rejects(review("detail",{caseId}),denial);
  assert.deepEqual(evidence(await gated()),before);
  assert.deepEqual(await inbox(),released);
  const unlock=await lockFile("unlock");
  await assert.rejects(pg.exec(unlock),denial);
  await pg.exec("BEGIN; SELECT set_config('calibugan.approved_review_transaction',txid_current()::text,true);"+unlock+" COMMIT;");
  const current=await review("detail",{caseId});
  const reserve=command({frame:current.frame,fileId,fileHash,fingerprint:sha("fictional preflight")});
  assert.deepEqual(await review("assist.reserve",reserve),{reserved:true});
  assert.deepEqual(await review("assist.reserve",reserve),{reserved:false});
  for (const actor of [client,other]) {
    await assert.rejects(gated(actor),denial);
    await assert.rejects(review("assist.reserve",reserve,actor),denial);
  }
  await assert.rejects(gated(owner,"aal1"),denial);
  await assert.rejects(review("assist.reserve",reserve,owner,"aal1"),denial);
  await assert.rejects(as(owner,"SELECT public.calibugan_portal_scan_claim()"),denial);
  await assert.rejects(as(owner,"SELECT * FROM calibugan_portal.assistance_requests"),denial);
  // Disable assistance alone. The ordinary owner keeps their review and the
  // client keeps the exact release. No billing reservations enter the copy.
  const user={actor:owner,sessionId:randomUUID(),expiresAt:Date.now()+60000,aal:"aal2",
    factors:[{id:randomUUID(),factor_type:"totp",status:"verified"}]};
  const ctx={s:scope,user,env:{},reauthorize:async()=>user,
    rpc:async(name,{op,b})=>{assert.equal(name,"review");return review(op,b);},
    sendModel:async()=>assert.fail("Disabled assistance cannot send data")};
  const payload={purpose:"analysis",caseId,fileId,fileHash,passage,locator:p.locator,frame:current.frame};
  const preview=await assist(ctx,{...payload,preview:true});
  assert.equal(preview.eligible,false);
  await assert.rejects(assist(ctx,{...payload,preview:false,confirmed:true,requestId:randomUUID(),digest:preview.digest}),{status:403});
  assert.deepEqual((await review("detail",{caseId})).changes,current.changes);
  assert.deepEqual(await inbox(),released);
  // Exercise the new paired-evidence shape independently of any model. A
  // checked comparison can coexist with the earlier release without changing it.
  const paired=command({frame:current.frame,fileId,fileHash,locator:"Page 1, scheduling paragraph",passage,
    summary:"Check appearance arrangements.",impacts:[{type:"draft",id:f.draftId,label:"Notice",connection:"inferred",
      source:passage,excerpt:"Counsel will appear",reason:"Check the notice.",pairs:[
        {source:"hearing previously set",excerpt:"Counsel will appear",note:"Check the date used by the draft."},
        {source:"RESET to January 28",excerpt:"January 14, 2027",note:"Compare the two settings."}]}]});
  await review("propose",paired);
  const withPairs=evidence(await gated());
  const finding=withPairs.reviewHistory.matter_findings.find(row=>row.change_id===paired.requestId);
  assert.ok(finding.reason.includes("Compare the two settings.")&&finding.reason.includes("Check the date used by the draft."));
  assert.deepEqual(withPairs.releases,before.releases);
  assert.deepEqual(withPairs.reviewHistory.matter_changes.find(row=>row.id===p.requestId),before.reviewHistory.matter_changes[0]);
  await pg.exec(await lockFile("lock"));
  await pg.exec("UPDATE calibugan_portal.document_storage_policy SET uploads_enabled=false");
  await assert.rejects(review("assist.reserve",reserve),denial);
  assert.deepEqual(evidence(await verify(await archive())),withPairs);
  assert.deepEqual(await inbox(),released);
  const rows=await pg.query("SELECT content FROM calibugan_portal.office_files WHERE id=$1",[fileId]);
  assert.deepEqual(Buffer.from(rows.rows[0].content),bytes);
  await pg.exec("UPDATE calibugan_portal.document_storage_policy SET policy_version='recheck-required'");
  await assert.rejects(file(),{code:"PDS01"});
  await assert.rejects(archive(),{code:"PDS01"});
  console.log(JSON.stringify({previous,upgradeSha256:sha(sql),scope,counts:before.counts,
    pairedReviewRows:withPairs.counts.reviewRows,unchangedClientReleases:released.length,originalSha256:fileHash,isolatedRestorations:2,restoredPermissions:0,activeRestoredReleases:0,
    integrityFailureRejected:true,accessDenied:true,scannerAuthorityExcluded:true,disabledAssistance:true,
    staleReadAndExportDenied:true,hosted:false},null,2));
} finally {await pg.close();}
