import {after, before, describe, test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {pgcrypto} from "@electric-sql/pglite/contrib/pgcrypto";

const existing = ["portal_schema","portal_enrollment_gate","persistent_office_and_release_gate","intake_recipient_enrollment",
  "matter_document_register","authorized_case_search","scoped_matter_detail","password_only_account_gate",
  "explicit_live_client_access","chunked_private_documents","client_onboarding","matter_recovery_export","required_authenticator"];
const denied = error => error.code === "42501";
const read = async path => readFile(new URL("../"+path,import.meta.url),"utf8");
describe("matter access, historical recipients and current authenticated sessions",()=>{
  let db, original, other, historical, historicRelease, caseless;
  const people = Object.fromEntries(["owner","lawyer","delegate","first","second","stranger","invitee","legacy"].map(name=>
    [name,{id:randomUUID(),sid:randomUUID(),factor:randomUUID(),email:name+"@example.test"}]));
  const call = (name,sql,args=[],overrides={}) => db.transaction(async tx=>{
    const p=people[name];
    await tx.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({
      sub:p.id,role:"authenticated",aal:"aal2",session_id:p.sid,...overrides})]);
    await tx.exec("set local role authenticated");
    return (await tx.query(sql,args)).rows[0]?.v;
  });
  const access=(actor,op,fields={},overrides={}) => call(actor,
    "select public.calibugan_portal_matter_access('live',$1,$2::jsonb) as v",[op,JSON.stringify(fields)],overrides);
  const grant=(actor,caseId,role,name)=>access(actor,"grant",{caseId,role,email:people[name].email,confirmed:true,
    instruction:role==="paralegal"?"Prepare filing checklist":null});
  const release=(actor,cid,member,title)=>call(actor,
    "select public.calibugan_portal_publish_case('live',$1,'update',$2,'Approved status',$3,null,null,null,true,$4) as v",
    [people[member].id,title,cid,randomUUID()]);
  const feed=actor=>call(actor,"select public.calibugan_portal_client('live') as v");
  before(async ()=>{
    db=new PGlite({extensions:{pgcrypto}});
    await db.exec(await read("scripts/stage1/provider-fixture.sql"));
    for(const m of existing)await db.exec(await read("supabase/calibugan_"+m+".sql"));
    for(const [name,p] of Object.entries(people)){
      await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())",[p.id,p.email]);
      await db.query("insert into auth.mfa_factors values($1,$2,'totp','verified')",[p.factor,p.id]);
      await db.query("insert into auth.sessions values($1,$2,'aal2',$3,null)",[p.sid,p.id,p.factor]);
      if(!["delegate","invitee"].includes(name))await db.query("insert into calibugan_portal.memberships(scope,user_id,role,display_name) values('live',$1,$2,$3)",
        [p.id,["owner","lawyer","stranger"].includes(name)?"attorney":"client",name]);
    }
    [original,other]=[randomUUID(),randomUUID()];
    for(const [cid,owner] of [[original,"owner"],[other,"stranger"]])await db.query(
      "insert into calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage) values($1,'live',$2,$3,$4,$4,'Fixture','Fixture','Private intake','engaged')",
      [cid,people[owner].id,people.first.id,cid===original?"OLD-10":"OTHER-20"]);
    historical=randomUUID();historicRelease=randomUUID();
    await db.query("insert into calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage) values($1,'live',$2,$3,'OLDER-30','Historical','Fixture','Fixture','Private','closed')",
      [historical,people.owner.id,people.first.id]);
    await db.query("insert into calibugan_portal.releases(id,scope,author_id,recipient_id,kind,matter_label,title,body,document_text,case_id) values($1,'live',$2,$3,'document','Historical','Approved historical file','Approved','Original bytes',$4)",
      [historicRelease,people.owner.id,people.second.id,historical]);
    caseless=randomUUID();
    await db.query("insert into calibugan_portal.releases(id,scope,author_id,recipient_id,kind,matter_label,title,body,document_text,case_id) values($1,'live',$2,$3,'document','Old publication','Approved legacy record','Exact recipient','Pre-matter original',NULL)",
      [caseless,people.owner.id,people.legacy.id]);
    await db.exec(await read("supabase/calibugan_current_sessions.sql"));
    await db.exec(await read("supabase/calibugan_matter_access.sql"));
    await db.query("insert into calibugan_portal.memberships(scope,user_id,role,display_name) values('live',$1,'paralegal','Delegate')",[people.delegate.id]);
  });
  after(async ()=>{await db?.close();});
  test("authorized second lawyer can work and publish on assigned matters; per-client revocation preserves originals and other grants",async ()=>{
    const lawyer=await grant("owner",original,"lawyer","lawyer");
    const client=await grant("owner",original,"client","second");
    await grant("stranger",other,"client","second");
    assert.deepEqual((await call("lawyer","select public.calibugan_portal_office('live') as v")).cases.map(c=>c.id),[original]);
    assert.deepEqual((await call("lawyer","select public.calibugan_portal_search('live','OTHER') as v")),[]);
    await call("lawyer","select public.calibugan_portal_office_action('live','entry.add',$1::jsonb) as v",
      [JSON.stringify({id:randomUUID(),caseId:original,kind:"note",title:"Internal",body:"Counsel only"})]);
    const firstRelease=await release("lawyer",original,"first","First status");
    const secondRelease=await release("lawyer",original,"second","Second status");
    const otherRelease=await release("stranger",other,"second","Independent matter");
    assert.deepEqual((await feed("first")).map(r=>r.id),[firstRelease]);
    assert.deepEqual(new Set((await feed("second")).map(r=>r.id)),new Set([secondRelease,otherRelease,historicRelease]));
    await assert.rejects(release("lawyer",other,"first","Unassigned"),denied);
    await assert.rejects(access("lawyer","revoke",{caseId:original,grantId:client.id,confirmed:true}),denied);
    await access("owner","revoke",{caseId:original,grantId:client.id,confirmed:true});
    assert.deepEqual(new Set((await feed("second")).map(r=>r.id)),new Set([otherRelease,historicRelease]));
    assert.deepEqual((await feed("first")).map(r=>r.id),[firstRelease]);
    await grant("owner",original,"client","second");
    assert.deepEqual(new Set((await feed("second")).map(r=>r.id)),new Set([otherRelease,historicRelease])); // Old publications stay revoked after regrant.
    const created=(await db.query("select actor_id from calibugan_portal.audit_events where release_id=$1 and event='release.approved'",[firstRelease])).rows[0];
    assert.equal(created.actor_id,people.lawyer.id);
    assert.equal((await db.query("select owner_id from calibugan_portal.office_cases where id=$1",[original])).rows[0].owner_id,people.owner.id);
    await access("owner","revoke",{caseId:original,grantId:lawyer.id,confirmed:true});
    assert.deepEqual((await call("lawyer","select public.calibugan_portal_office('live') as v")).cases,[]);
    await assert.rejects(release("lawyer",original,"first","Former assignment"),denied);
  });
  test("a historical client release keeps its original ID and bytes when the primary recipient differs",async ()=>{
    assert.ok((await feed("second")).some(r=>r.id===historicRelease));
    const original=await call("second","select public.calibugan_portal_document('live',$1) as v",[historicRelease]);
    assert.equal(original.text,"Original bytes");
    assert.equal(await call("first","select public.calibugan_portal_document('live',$1) as v",[historicRelease]),null);
    const accessRows=await access("owner","list",{caseId:historical});
    const specific=accessRows.find(g=>g.memberId===people.second.id);
    await access("owner","revoke",{caseId:historical,grantId:specific.id,confirmed:true});
    assert.equal(await call("second","select public.calibugan_portal_document('live',$1) as v",[historicRelease]),null);
    assert.equal((await db.query("select document_text from calibugan_portal.releases where id=$1",[historicRelease])).rows[0].document_text,"Original bytes");
  });
  test("delegate sees only the assigned instruction, reports on their own grant and loses access after individual revocation",async ()=>{
    const g=await grant("owner",original,"paralegal","delegate");
    const [assignment]=await access("delegate","assignments");
    assert.deepEqual(Object.keys(assignment).sort(),["id","case_id","file_ref","instruction","report","reported_at"].sort());
    assert.equal(assignment.id,g.id);
    await assert.rejects(access("delegate","list",{caseId:original}),denied);
    await assert.rejects(grant("delegate",original,"client","first"),denied);
    await assert.rejects(access("delegate","report",{caseId:other,grantId:g.id,report:"Wrong matter"}),denied);
    await assert.rejects(release("delegate",original,"first","Unapproved"),denied);
    await access("delegate","report",{caseId:original,grantId:g.id,report:"Filed at registry"});
    assert.ok((await access("owner","list",{caseId:original})).some(r=>r.id===g.id&&r.report==="Filed at registry"));
    await access("owner","revoke",{caseId:original,grantId:g.id,confirmed:true});
    assert.deepEqual(await access("delegate","assignments"),[]);
    await assert.rejects(access("delegate","report",{caseId:original,grantId:g.id,report:"After withdrawal"}),denied);
  });
  test("two concurrent pending invitations bind distinct verified clients and preserve the original recipient",async ()=>{
    const caseId=randomUUID();
    await call("owner","select public.calibugan_portal_office_action('live','case.create',$1::jsonb) as v",
      [JSON.stringify({id:caseId,reference:"NEW-34",title:"Fresh matter",category:"Synthetic",parties:"Fixtures",summary:"Private"})]);
    await call("owner","select public.calibugan_portal_office_action('live','case.transition',$1::jsonb) as v",
      [JSON.stringify({caseId,expected:"pending_conflict",stage:"conflict_cleared",reason:"Reviewed"})]);
    const invite=(name,token)=>call("owner","select public.calibugan_portal_invitation_create('live',$1,$2,$3,$4,true) as v",
      [caseId,people[name].email,token,randomUUID()]);
    const accept=(name,token,overrides)=>call(name,"select public.calibugan_portal_invitation_accept($1,$2,true) as v",
      [token,name],overrides);
    const unaffiliated=people.invitee, one="1".repeat(64),two="2".repeat(64),withdrawn="3".repeat(64);
    await invite("invitee",one);await invite("second",two);
    await assert.rejects(accept("first",one),denied);
    await db.query("update auth.sessions set aal='aal1' where id=$1",[unaffiliated.sid]);
    await accept("invitee",one,{aal:"aal1"});
    assert.deepEqual(await call("invitee","select public.calibugan_portal_client('live') as v",[],{aal:"aal1"}),[]);
    await accept("second",two);
    assert.equal((await db.query("select recipient_id from calibugan_portal.office_cases where id=$1",[caseId])).rows[0].recipient_id,unaffiliated.id);
    let grants=await access("owner","list",{caseId});
    assert.deepEqual(new Set(grants.map(g=>g.memberId)),new Set([unaffiliated.id,people.second.id]));
    await invite("second",withdrawn);
    await access("owner","revoke",{caseId,grantId:grants.find(g=>g.memberId===people.second.id).id,confirmed:true});
    await assert.rejects(accept("second",withdrawn),denied);
    grants=await access("owner","list",{caseId});
    assert.deepEqual(grants.map(g=>g.memberId),[unaffiliated.id]);
    assert.equal(await call("lawyer","select calibugan_portal.can_receive('live',$1) as v",[unaffiliated.id]),false);
    assert.deepEqual((await call("stranger","select public.calibugan_portal_case_detail('live',$1) as v",[caseId])).recipients,[]);
    assert.deepEqual((await call("stranger","select public.calibugan_portal_case_detail('live',$1) as v",[caseId])).cases,[]);
    const audit=await db.query("select e.event,a.actor_id from calibugan_portal.office_events e join calibugan_portal.matter_action_actors a on a.event_id=e.id where e.case_id=$1",[caseId]);
    assert.ok(audit.rows.some(e=>e.event==="access.revoke"&&e.actor_id===people.owner.id));
  });
  test("full document cutover preserves a case-less live release solely for its recipient until individual withdrawal",async ()=>{
    for(const name of ["private_object_documents","document_scan_worker","private_document_capacity","document_sessions","document_publication"])
      await db.exec(await read("supabase/calibugan_"+name+".sql"));
    const document=(actor,scope="live")=>call(actor,"select public.calibugan_portal_document($1,$2) as v",[scope,caseless]);
    assert.deepEqual((await feed("legacy")).map(r=>r.id),[caseless]);
    assert.equal((await document("legacy")).text,"Pre-matter original");
    assert.equal(await document("first"),null);
    assert.equal(await document("legacy","review"),null);
    assert.equal(await call("stranger","select public.calibugan_portal_revoke('live',$1,true) as v",[caseless]),false);
    assert.equal(await call("owner","select public.calibugan_portal_revoke('live',$1,true) as v",[caseless]),true);
    assert.deepEqual(await feed("legacy"),[]);
    assert.equal(await document("legacy"),null);
    assert.deepEqual((await db.query("select case_id,document_text from calibugan_portal.releases where id=$1",[caseless])).rows,
      [{case_id:null,document_text:"Pre-matter original"}]);
    assert.ok((await db.query("select event from calibugan_portal.document_access_events where release_id=$1 and actor_id=$2",
      [caseless,people.legacy.id])).rows.length);
  });
  test("published content and staff operations still require current account-bound AAL2",async ()=>{
    await assert.rejects(access("owner","list",{caseId:original},{aal:"aal1"}),denied);
    await assert.rejects(access("owner","list",{caseId:original},{session_id:people.first.sid}),denied);
    assert.deepEqual(await call("first","select public.calibugan_portal_client('live') as v",[],{session_id:randomUUID()}),[]);
    await assert.rejects(call("first","select * from calibugan_portal.matter_grants"),denied);
  });
});
