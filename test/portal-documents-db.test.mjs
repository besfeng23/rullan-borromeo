import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const chunkBytes=1048576, maxBytes=25*chunkBytes;
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const migrations=["calibugan_portal_schema.sql","calibugan_portal_enrollment_gate.sql","calibugan_persistent_office_and_release_gate.sql","calibugan_intake_recipient_enrollment.sql","calibugan_matter_document_register.sql","calibugan_authorized_case_search.sql","calibugan_scoped_matter_detail.sql","calibugan_password_only_account_gate.sql","calibugan_explicit_live_client_access.sql"];
const names=["owner","recipient","other","client","outsider","unverified","quota1","quota2","quota3"];
const ids=Object.fromEntries(names.map((name,i)=>[name,`50000000-0000-4000-8000-${String(i+1).padStart(12,"0")}`]));
const value=async(db,sql,args=[]) => (await db.query(sql,args)).rows[0].value;
const code=expected=>error=>error.code===expected;

// Three valid PDF image pages with synthetic RGB noise. Padding before the xref
// makes an exact 25MiB boundary fixture; there is no personal or case content.
function scannedPdfFixture() {
 const pieces=[Buffer.from("%PDF-1.7\n% Synthetic scan transfer fixture\n")], offsets=[0];
 let length=pieces[0].length;
 const object=(id,body)=>{offsets[id]=length;const item=Buffer.concat([Buffer.from(`${id} 0 obj\n`),Buffer.isBuffer(body)?body:Buffer.from(body),Buffer.from("\nendobj\n")]);pieces.push(item);length+=item.length;};
 object(1,"<< /Type /Catalog /Pages 2 0 R >>");
 object(2,"<< /Type /Pages /Count 3 /Kids [3 0 R 6 0 R 9 0 R] >>");
 for(let page=0;page<3;page++){
  const id=3+page*3,image=randomBytes(1700*1600*3),paint=Buffer.from("q 595 0 0 842 0 0 cm /Scan Do Q");
  object(id,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Scan ${id+2} 0 R >> >> /Contents ${id+1} 0 R >>`);
  object(id+1,Buffer.concat([Buffer.from(`<< /Length ${paint.length} >>\nstream\n`),paint,Buffer.from("\nendstream")]));
  object(id+2,Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1700 /Height 1600 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${image.length} >>\nstream\n`),image,Buffer.from("\nendstream")]));
 }
 const trailer=start=>Buffer.from("xref\n0 12\n0000000000 65535 f \n"+offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+`trailer\n<< /Size 12 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
 const padding=maxBytes-length-trailer(maxBytes).length;
 const result=Buffer.concat([...pieces,Buffer.alloc(padding,32),trailer(length+padding)]);
 assert.equal(result.length,maxBytes);
 return result;
}

describe("private chunked documents · committed PostgreSQL and RLS",{concurrency:false},()=>{
 let pg,caseId,reviewCase,otherCase,legacyId,legacyRelease,large,largeId,largeRelease;
 const actor=(id,fn,{scopeRole="authenticated",claims={}}={})=>pg.transaction(async tx=>{
  await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:id,role:scopeRole,aal:"aal1",is_anonymous:false,...claims})]);
  assert.ok(["authenticated","anon"].includes(scopeRole));
  await tx.exec(`SET LOCAL ROLE ${scopeRole}`);
  return fn(tx);
 });
 const rpc=(id,name,args=[],scope="live")=>actor(id,tx=>value(tx,`SELECT public.calibugan_portal_${name}(${[scope,...args].map((_,i)=>"$"+(i+1)).join(",")}) AS value`,[scope,...args]));
 const begin=(owner,id,bytes,{scope="live",cid=caseId,name="synthetic-scan.pdf",sha=hash(bytes)}={})=>rpc(owner,"upload_begin",[JSON.stringify({id,caseId:cid,name,mime:"application/pdf",size:bytes.length,sha256:sha})],scope);
 const part=(owner,id,index,bytes,scope="live")=>rpc(owner,"upload_part",[id,index,bytes.toString("base64")],scope);
 const complete=(owner,id,scope="live")=>rpc(owner,"upload_complete",[id],scope);
 const publish=(file,id=randomUUID())=>rpc(ids.owner,"publish_file",[ids.recipient,"Synthetic approved scan","Only this immutable synthetic original is released.",caseId,file,true,id]);
 const file=(owner,id,scope="live")=>rpc(owner,"file",[id],scope);
 const doc=(recipient,id,scope="live")=>rpc(recipient,"document",[id],scope);
 async function newCase(owner,recipient,scope="live",engaged=true) {
  const id=randomUUID();
  await rpc(owner,"office_action",["case.create",JSON.stringify({id,recipient,reference:"QA-"+id.slice(0,8),title:"Synthetic document matter",category:"Test",parties:"Fictional parties",summary:"Private synthetic facts."})],scope);
  if(engaged){
   await rpc(owner,"office_action",["case.transition",JSON.stringify({caseId:id,expected:"pending_conflict",stage:"conflict_cleared",reason:"Synthetic review."})],scope);
   await rpc(owner,"office_action",["case.transition",JSON.stringify({caseId:id,expected:"conflict_cleared",stage:"engaged",reason:"Separate synthetic review."})],scope);
  }
  return id;
 }
 before(async()=>{
  pg=new PGlite();
  await pg.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
   CREATE TABLE auth.users(id uuid PRIMARY KEY,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
   CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
   GRANT USAGE ON SCHEMA auth TO authenticated,anon;`);
  for(const migration of migrations)await pg.exec(await readFile("supabase/"+migration,"utf8"));
  for(const name of names){
   await pg.query("INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,$2)",[ids[name],name==="unverified"?null:"2026-12-08T00:00:00Z"]);
   if(name!=="outsider")await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,client_access) VALUES('live',$1,$2,$3,$4)",[ids[name],name==="client"?"client":"attorney","Synthetic "+name,name==="recipient"]);
  }
  for(const name of ["owner","recipient"])await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('review',$1,'review_operator',$2)",[ids[name],"Synthetic "+name+" review"]);
  caseId=await newCase(ids.owner,ids.recipient);
  reviewCase=await newCase(ids.owner,ids.recipient,"review");
  otherCase=await newCase(ids.other,ids.client);
  legacyId=randomUUID();
  await rpc(ids.owner,"resource_action",["file.add",JSON.stringify({id:legacyId,caseId,name:"legacy.pdf",mime:"application/pdf",base64:Buffer.from("%PDF-1.4\nLegacy immutable original\n%%EOF\n").toString("base64")})]);
  legacyRelease=await publish(legacyId);
  await pg.exec(await readFile("supabase/calibugan_chunked_private_documents.sql","utf8"));
 });
 after(async()=>{await pg?.close();});

 test("additive migration preserves legacy original bytes, release and ownership",async()=>{
  const original=await file(ids.owner,legacyId);
  assert.equal(Buffer.from(original.base64,"base64").toString(),"%PDF-1.4\nLegacy immutable original\n%%EOF\n");
  assert.deepEqual(await doc(ids.recipient,legacyRelease),original);
  assert.equal(await file(ids.other,legacyId),null);
  assert.equal(await doc(ids.client,legacyRelease),null);
  const office=await rpc(ids.owner,"office");
  assert.equal(office.file_limit,100*chunkBytes);
  assert.equal(office.file_max,maxBytes);
  assert.equal(office.file_usage_scope,"account");
  assert.equal(office.files[0].bytes,Buffer.from(original.base64,"base64").length);
 });
 test("25MiB scanned PDF resumes exact parts and commits once with SQL-verified original hash",async()=>{
  large=scannedPdfFixture();largeId=randomUUID();
  const state=await begin(ids.owner,largeId,large);
  assert.equal(state.chunkSize,chunkBytes);assert.deepEqual(state.received,[]);
  await part(ids.owner,largeId,0,large.subarray(0,chunkBytes));
  assert.deepEqual((await begin(ids.owner,largeId,large)).received,[0]);
  assert.equal((await part(ids.owner,largeId,0,large.subarray(0,chunkBytes))).received,true);
  const changed=Buffer.from(large.subarray(0,chunkBytes));changed[100]^=1;
  await assert.rejects(part(ids.owner,largeId,0,changed),code("23505"));
  await assert.rejects(complete(ids.owner,largeId),code("PDC05"));
  for(let index=1;index<25;index++)await part(ids.owner,largeId,index,large.subarray(index*chunkBytes,(index+1)*chunkBytes));
  assert.deepEqual(await complete(ids.owner,largeId),{id:largeId,state:"complete"});
  assert.deepEqual(await complete(ids.owner,largeId),{id:largeId,state:"complete"});
  await assert.rejects(part(ids.owner,largeId,0,changed),code("23505"));
  const descriptor=await file(ids.owner,largeId);
  assert.deepEqual(descriptor,{name:"synthetic-scan.pdf",mime:"application/pdf",transfer:"chunks",size:maxBytes,sha256:hash(large),chunkSize:chunkBytes,parts:25});
  assert.equal(await value(pg,"SELECT content IS NULL AS value FROM calibugan_portal.office_files WHERE id=$1",[largeId]),true,"No second full original is stored");
  assert.equal(await value(pg,"SELECT count(*)::int AS value FROM calibugan_portal.office_events WHERE case_id=$1 AND event='file.add'",[caseId]),2,"One legacy and one new upload event; exact complete retries add none");
  await assert.rejects(begin(ids.owner,largeId,large,{name:"changed.pdf"}),code("23505"));
  await assert.rejects(rpc(ids.owner,"upload_cancel",[largeId]),code("23505"));
  largeRelease=await publish(largeId);
  const received=[];
  for(let index=0;index<25;index++){
   const chunk=await rpc(ids.recipient,"document_part",[largeRelease,index]);
   const bytes=Buffer.from(chunk.base64,"base64");assert.equal(hash(bytes),chunk.sha256);received.push(bytes);
  }
  assert.equal(hash(Buffer.concat(received)),hash(large));
 });
 test("missing, oversized, changed, noncanonical and wrong-signature uploads never become files",async()=>{
  const small=Buffer.from("%PDF-1.7\nSynthetic small\n%%EOF\n"),id=randomUUID();
  await begin(ids.owner,id,small,{sha:"0".repeat(64)});
  await part(ids.owner,id,0,small);
  await assert.rejects(complete(ids.owner,id),code("PDC06"));
  assert.equal(await file(ids.owner,id),null);
  const wrong=randomUUID(),html=Buffer.from("<html>not a PDF</html>");
  await begin(ids.owner,wrong,html);await part(ids.owner,wrong,0,html);
  await assert.rejects(complete(ids.owner,wrong),code("PDC06"));
  await assert.rejects(rpc(ids.owner,"upload_part",[id,0,"QR=="]),code("22023"));
  await assert.rejects(rpc(ids.owner,"upload_part",[id,25,small.toString("base64")]),code("22023"));
  await assert.rejects(begin(ids.owner,randomUUID(),{length:maxBytes+1},{sha:hash(small)}),code("22023"));
  await rpc(ids.owner,"upload_cancel",[id]);await rpc(ids.owner,"upload_cancel",[wrong]);
 });
 test("current owner, membership, scope, engagement and recipient rules guard every upload and part",async()=>{
  const small=Buffer.from("%PDF-1.7\nScope fixture\n"),id=randomUUID();
  for(const who of [ids.other,ids.client,ids.outsider,ids.unverified])await assert.rejects(begin(who,id,small),code("42501"));
  await assert.rejects(begin(ids.owner,id,small,{scope:"review",cid:caseId}),code("42501"));
  const pending=await newCase(ids.owner,ids.recipient,"live",false);
  await assert.rejects(begin(ids.owner,id,small,{cid:pending}),code("42501"));
  await begin(ids.owner,id,small);
  await assert.rejects(part(ids.other,id,0,small),code("42501"));
  await pg.query("UPDATE calibugan_portal.memberships SET active=false WHERE scope='live' AND user_id=$1",[ids.owner]);
  try {
   await assert.rejects(part(ids.owner,id,0,small),code("42501"));
   await assert.rejects(rpc(ids.owner,"file_part",[largeId,0]),code("42501"));
  } finally { await pg.query("UPDATE calibugan_portal.memberships SET active=true WHERE scope='live' AND user_id=$1",[ids.owner]); }
  await assert.rejects(actor(ids.owner,tx=>tx.query("SELECT * FROM calibugan_portal.document_parts")),code("42501"));
  await assert.rejects(actor(ids.owner,tx=>tx.query("SELECT calibugan_portal.resource_change_inline('live','file.add','{}')")),code("42501"));
  await assert.rejects(actor(ids.owner,tx=>tx.query("SELECT public.calibugan_portal_upload_complete('live',$1)",[id]),{scopeRole:"anon"}),code("42501"));
  assert.equal(await rpc(ids.other,"file_part",[largeId,0]),null);
  assert.equal(await rpc(ids.client,"document_part",[largeRelease,0]),null);
  assert.equal(await rpc(ids.recipient,"document_part",[largeRelease,0],"review"),null);
  await pg.query("UPDATE calibugan_portal.memberships SET client_access=false WHERE scope='live' AND user_id=$1",[ids.recipient]);
  assert.equal(await rpc(ids.recipient,"document_part",[largeRelease,0]),null);
  await pg.query("UPDATE calibugan_portal.memberships SET client_access=true WHERE scope='live' AND user_id=$1",[ids.recipient]);
  await rpc(ids.owner,"upload_cancel",[id]);
 });
 test("owner allowance includes both scopes and pending reservations; global allowance is shared",async()=>{
  const reserved=[];
  try{
   const cases={};for(const name of ["quota1","quota2","quota3"])cases[name]=await newCase(ids[name],ids.client);
   const reserve=async name=>{const id=randomUUID();await begin(ids[name],id,{length:maxBytes},{cid:cases[name],sha:"1".repeat(64)});reserved.push([ids[name],id]);};
   for(let i=0;i<3;i++)await reserve("quota1");
   const competing=await Promise.allSettled([reserve("quota1"),reserve("quota1")]);
   assert.equal(competing.filter(x=>x.status==="fulfilled").length,1);
   assert.equal(competing.find(x=>x.status==="rejected").reason.code,"PDC01");
   await assert.rejects(reserve("quota1"),code("PDC01"));
   await assert.rejects(rpc(ids.quota1,"resource_action",["file.add",JSON.stringify({id:randomUUID(),caseId:cases.quota1,name:"legacy-quota.pdf",mime:"application/pdf",base64:Buffer.from("%PDF-1.7\nNo quota bypass\n").toString("base64")})]),code("PDC01"));
   for(let i=0;i<4;i++)await reserve("quota2");
   await assert.rejects(reserve("quota3"),code("PDC02"),"Legacy bytes plus25MiB completed +200MiB reserved leave less than25MiB");
   const live=await rpc(ids.owner,"office"),review=await rpc(ids.owner,"office",[],"review");
   assert.equal(live.file_bytes,review.file_bytes);
   const small=Buffer.from("%PDF-1.7\nReview reservation\n"),id=randomUUID();
   await begin(ids.owner,id,small,{scope:"review",cid:reviewCase});
   reserved.push([ids.owner,id,"review"]);
   assert.equal((await rpc(ids.owner,"office")).file_bytes,live.file_bytes+small.length);
   assert.equal((await rpc(ids.owner,"case_detail",[caseId])).file_reserved_bytes,small.length);
  }finally{for(const [owner,id,scope="live"] of reserved)await rpc(owner,"upload_cancel",[id],scope);}
 });
 test("unfinished transfer expiry and cancel release reservations without touching completed originals",async()=>{
  const small=Buffer.from("%PDF-1.7\nExpiry fixture\n"),id=randomUUID();
  await begin(ids.owner,id,small);await part(ids.owner,id,0,small);
  await pg.query("UPDATE calibugan_portal.document_uploads SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[id]);
  await assert.rejects(complete(ids.owner,id),code("PDC03"));
  await assert.rejects(part(ids.owner,id,0,small),code("PDC03"));
  const fresh=randomUUID();await begin(ids.owner,fresh,small);
  assert.equal(await value(pg,"SELECT count(*)::int AS value FROM calibugan_portal.document_parts WHERE upload_id=$1",[id]),0);
  assert.equal(await value(pg,"SELECT state AS value FROM calibugan_portal.document_uploads WHERE id=$1",[id]),"expired");
  await rpc(ids.owner,"upload_cancel",[fresh]);
  await assert.rejects(begin(ids.owner,fresh,small),code("PDC04"));
  assert.equal((await file(ids.owner,largeId)).sha256,hash(large));
 });
 test("release revocation blocks every subsequent part while preserving owner original",async()=>{
  const release=await publish(largeId);
  assert.ok(await rpc(ids.recipient,"document_part",[release,0]));
  assert.equal(await rpc(ids.owner,"revoke",[release,true]),true);
  assert.equal(await doc(ids.recipient,release),null);
  for(const index of [0,12,24])assert.equal(await rpc(ids.recipient,"document_part",[release,index]),null);
  assert.ok(await rpc(ids.owner,"file_part",[largeId,24]));
 });
 test("synthetic database snapshot restores exact original hash, release metadata and recipient restrictions",async()=>{
  const before=await doc(ids.recipient,largeRelease);
  const snapshot=await pg.dumpDataDir("none");
  await pg.close();pg=new PGlite({loadDataDir:snapshot});
  assert.deepEqual(await doc(ids.recipient,largeRelease),before);
  const restored=createHash("sha256");
  for(let index=0;index<25;index++)restored.update(Buffer.from((await rpc(ids.recipient,"document_part",[largeRelease,index])).base64,"base64"));
  assert.equal(restored.digest("hex"),hash(large));
  assert.equal(await rpc(ids.client,"document_part",[largeRelease,0]),null);
  assert.equal(await value(pg,"SELECT file_id AS value FROM calibugan_portal.releases WHERE id=$1",[largeRelease]),largeId);
  assert.deepEqual(await file(ids.owner,legacyId),await doc(ids.recipient,legacyRelease));
 });
 test("additive rollback pauses chunk writes while preserving originals, active releases and downloads",async()=>{
  const before=await value(pg,"SELECT jsonb_build_array((SELECT count(*) FROM calibugan_portal.office_files),(SELECT count(*) FROM calibugan_portal.document_parts),(SELECT count(*) FROM calibugan_portal.releases)) AS value");
  await pg.exec(await readFile("supabase/rollback/calibugan_chunked_private_documents.sql","utf8"));
  await assert.rejects(begin(ids.owner,randomUUID(),Buffer.from("%PDF-1.7\nRollback fixture\n")),code("PDC07"));
  assert.deepEqual(await value(pg,"SELECT jsonb_build_array((SELECT count(*) FROM calibugan_portal.office_files),(SELECT count(*) FROM calibugan_portal.document_parts),(SELECT count(*) FROM calibugan_portal.releases)) AS value"),before);
  assert.equal((await doc(ids.recipient,largeRelease)).sha256,hash(large));
  assert.ok(await rpc(ids.recipient,"document_part",[largeRelease,24]));
  assert.deepEqual(await file(ids.owner,legacyId),await doc(ids.recipient,legacyRelease));
 });
});
