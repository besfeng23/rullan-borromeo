import {before,after,describe,test} from "node:test";
import assert from "node:assert/strict";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";

const migrations=["calibugan_portal_schema.sql","calibugan_portal_enrollment_gate.sql","calibugan_persistent_office_and_release_gate.sql","calibugan_intake_recipient_enrollment.sql","calibugan_password_only_account_gate.sql","calibugan_public_inquiries.sql"];
const ids=Object.fromEntries(["owner","other","client","outsider"].map((name,i)=>[name,`70000000-0000-4000-8000-${String(i+1).padStart(12,"0")}`]));
const key=randomBytes(32).toString("base64url"),hash=s=>createHash("sha256").update(s).digest("hex"),randomHash=()=>hash(randomUUID());
const code=c=>e=>e.code===c;
const payload=()=>({name:"Fictional website requester",email:randomUUID()+"@example.test",phone:"",category:"Other",parties:"Fictional parties",summary:"Synthetic website consultation for isolated verification.",consent:true});
const scalar=async(db,query,args=[])=> (await db.query(query,args)).rows[0].value;

describe("website consultation intake · committed PostgreSQL permissions, boundaries and retries",{concurrency:false},()=>{
 let pg;
 const actor=(name,fn,role="authenticated")=>pg.transaction(async tx=>{
  await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids[name]||null,role,aal:"aal1",is_anonymous:false})]);
  await tx.exec("SET LOCAL ROLE "+role);return fn(tx);
 });
 const submit=async({id=randomUUID(),data=payload(),secret=key,network=randomHash(),contact=randomHash()}={})=>({id,data,result:await actor(null,tx=>scalar(tx,"SELECT public.calibugan_public_inquiry_submit($1,$2,$3::jsonb,$4,$5) AS value",[secret,id,JSON.stringify(data),network,contact]),"anon")});
 const list=(name,scope="live")=>actor(name,tx=>scalar(tx,"SELECT public.calibugan_portal_inquiries($1) AS value",[scope]));
 const act=(name,op,data,scope="live")=>actor(name,tx=>scalar(tx,"SELECT public.calibugan_portal_inquiry_action($1,$2,$3::jsonb) AS value",[scope,op,JSON.stringify(data)]));
 const importFields=id=>({id,caseId:randomUUID(),reference:"WEB-"+randomUUID().slice(0,8),title:"Fictional consultation",category:"Other",parties:"Fictional parties",summary:"Reviewed synthetic website consultation, awaiting conflict decision."});
 const ready=()=>actor(null,tx=>scalar(tx,"SELECT public.calibugan_public_inquiry_ready($1) AS value",[key]),"anon");
 before(async()=>{
  pg=new PGlite();
  await pg.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
   CREATE TABLE auth.users(id uuid PRIMARY KEY,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
   CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
   GRANT USAGE ON SCHEMA auth TO authenticated,anon;`);
  for(const migration of migrations)await pg.exec(await readFile("supabase/"+migration,"utf8"));
  for(const [name,id]of Object.entries(ids)){
   await pg.query("INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,now())",[id]);
   if(name!=="outsider")await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('live',$1,$2,$3)",[id,name==="client"?"client":"attorney","Fictional "+name]);
  }
  await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('review',$1,'review_operator','Fictional owner Review')",[ids.owner]);
 });
 after(async()=>{await pg?.close();});
 test("missing or inactive configuration and incorrect secret fail closed before insertion",async()=>{
  assert.equal(await ready(),false);
  await assert.rejects(submit(),code("42501"));
  await pg.query("INSERT INTO calibugan_portal.public_inquiry_settings(owner_id,key_hash) VALUES($1,$2)",[ids.owner,hash(key)]);
  assert.equal(await ready(),false);await assert.rejects(submit(),code("42501"));
  await pg.exec("UPDATE calibugan_portal.public_inquiry_settings SET active=true");
  assert.equal(await ready(),true);
  for(const secret of ["",null,randomBytes(32).toString("base64url")])await assert.rejects(submit({secret}),code("42501"));
  assert.equal(await scalar(pg,"SELECT count(*)::int AS value FROM calibugan_portal.public_inquiries"),0);
 });
 test("private row persists once; exact retry returns minimal receipt, mismatched retry is denied",async()=>{
  const first=await submit();
  assert.deepEqual(Object.keys(first.result).sort(),["received","reference"]);assert.equal(first.result.received,true);
  assert.match(first.result.reference,/^QI-[A-F0-9]{12}$/);
  const retry=await submit({id:first.id,data:first.data});assert.deepEqual(retry.result,first.result);
  await assert.rejects(submit({id:first.id,data:{...first.data,summary:"A different submitted inquiry."}}),code("23505"));
  assert.equal(await scalar(pg,"SELECT count(*)::int AS value FROM calibugan_portal.public_inquiries WHERE id=$1",[first.id]),1);
  const bound=(await pg.query("SELECT scope,owner_id FROM calibugan_portal.public_inquiries WHERE id=$1",[first.id])).rows[0];
  assert.deepEqual(bound,{scope:"live",owner_id:ids.owner});
  for(const role of ["anon","authenticated"])await assert.rejects(actor("owner",tx=>tx.query("SELECT * FROM calibugan_portal.public_inquiries"),role),code("42501"));
 });
 test("anonymous/client/wrong-owner/scope access cannot retrieve private inquiries",async()=>{
  const q=await submit();const owner=await list("owner");assert.ok(owner.items.some(x=>x.id===q.id));
  assert.deepEqual((await list("other")).items,[]);assert.deepEqual((await list("owner","review")).items,[]);
  await assert.rejects(list("client"),code("42501"));await assert.rejects(list("outsider"),code("42501"));
  await assert.rejects(actor(null,tx=>scalar(tx,"SELECT public.calibugan_portal_inquiries('live') AS value"),"anon"),code("42501"));
  const fields=importFields(q.id);
  await assert.rejects(act("other","inquiry.import",fields),code("42501"));await assert.rejects(act("client","inquiry.import",fields),code("42501"));
  await assert.rejects(act("owner","inquiry.import",fields,"review"),code("42501"));
 });
 test("explicit import creates only owner-bound pending conflict intake and preserves replay",async()=>{
  const q=await submit(),fields=importFields(q.id),members=await scalar(pg,"SELECT count(*)::int AS value FROM calibugan_portal.memberships");
  const result=await act("owner","inquiry.import",fields);assert.equal(result.state,"imported");assert.equal(result.caseId,fields.caseId);
  assert.deepEqual(await act("owner","inquiry.import",fields),result);
  await assert.rejects(act("owner","inquiry.import",{...fields,title:"Changed title"}),code("23505"));
  const row=(await pg.query("SELECT scope,owner_id,stage,recipient_id FROM calibugan_portal.office_cases WHERE id=$1",[fields.caseId])).rows[0];
  assert.deepEqual(row,{scope:"live",owner_id:ids.owner,stage:"pending_conflict",recipient_id:null});
  assert.equal(await scalar(pg,"SELECT count(*)::int AS value FROM calibugan_portal.memberships"),members);
  assert.equal(await scalar(pg,"SELECT count(*)::int AS value FROM calibugan_portal.releases"),0);
  assert.equal((await list("owner")).items.some(x=>x.id===q.id),false);
  assert.equal(await scalar(pg,"SELECT count(*)::int AS value FROM calibugan_portal.office_events WHERE case_id=$1 AND event='inquiry.imported'",[fields.caseId]),1);
 });
 test("close records a reason privately and never sends or creates a matter",async()=>{
  const q=await submit(),data={id:q.id,reason:"Synthetic request closed after review."};
  await assert.rejects(act("owner",null,data),code("22023"));
  await assert.rejects(act("owner","inquiry.dismiss",{id:q.id,reason:""}),code("22023"));
  assert.equal((await act("owner","inquiry.dismiss",data)).state,"dismissed");
  assert.equal((await act("owner","inquiry.dismiss",data)).state,"dismissed");
  await assert.rejects(act("owner","inquiry.import",importFields(q.id)),code("23505"));
  const row=(await pg.query("SELECT state,case_id,resolution_payload FROM calibugan_portal.public_inquiries WHERE id=$1",[q.id])).rows[0];
  assert.equal(row.case_id,null);assert.equal(row.resolution_payload.reason,data.reason);
 });
 test("revoked or unverified designated owner disables public admission and inbox actions",async()=>{
  const q=await submit();await pg.query("UPDATE calibugan_portal.memberships SET active=false WHERE scope='live' AND user_id=$1",[ids.owner]);
  assert.equal(await ready(),false);await assert.rejects(submit(),code("42501"));await assert.rejects(list("owner"),code("42501"));
  await assert.rejects(act("owner","inquiry.dismiss",{id:q.id,reason:"Denied"}),code("42501"));
  await pg.query("UPDATE calibugan_portal.memberships SET active=true WHERE scope='live' AND user_id=$1",[ids.owner]);
  await pg.query("UPDATE auth.users SET email_confirmed_at=NULL WHERE id=$1",[ids.owner]);
  assert.equal(await ready(),false);await assert.rejects(submit(),code("42501"));
  await pg.query("UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1",[ids.owner]);assert.equal(await ready(),true);
 });
 test("only server settings select Review; switching config cannot reassign earlier inquiries",async()=>{
  await pg.exec("UPDATE calibugan_portal.public_inquiry_settings SET scope='review'");
  const q=await submit();assert.ok((await list("owner","review")).items.some(x=>x.id===q.id));assert.equal((await list("owner")).items.some(x=>x.id===q.id),false);
  await pg.exec("UPDATE calibugan_portal.public_inquiry_settings SET scope='live'");
  const fields=importFields(q.id);await act("owner","inquiry.import",fields,"review");
  assert.equal(await scalar(pg,"SELECT scope AS value FROM calibugan_portal.office_cases WHERE id=$1",[fields.caseId]),"review");
  await assert.rejects(submit({data:{...payload(),scope:"review",owner_id:ids.other}}),code("22023"));
 });
 test("network/contact/global bounds are durable; known retries do not consume admission",async()=>{
  const network=randomHash();let first;
  for(let i=0;i<3;i++){const q=await submit({network});if(!first)first=q;}
  await assert.rejects(submit({network}),code("PIR01"));
  assert.deepEqual((await submit({id:first.id,data:first.data,network})).result,first.result);
  const contact=randomHash();await submit({contact});await submit({contact});await assert.rejects(submit({contact}),code("PIR01"));
  const count=await scalar(pg,"SELECT count(*)::int AS value FROM calibugan_portal.public_inquiry_rate_events WHERE created_at>now()-interval '24 hours'");
  for(let i=count;i<100;i++)await submit();
  await assert.rejects(submit(),code("PIR01"));
 });
});
