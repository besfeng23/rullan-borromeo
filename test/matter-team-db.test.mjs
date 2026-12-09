import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { stagedMatterSql } from '../scripts/stage-matter-sql.mjs';

const migrations = [
  'portal_schema','portal_enrollment_gate','persistent_office_and_release_gate','intake_recipient_enrollment',
  'matter_document_register','authorized_case_search','scoped_matter_detail','password_only_account_gate',
  'explicit_live_client_access','chunked_private_documents','client_onboarding','matter_recovery_export',
  'public_inquiries','required_authenticator','private_object_documents','document_scan_worker','private_document_capacity'
];
const pg = new PGlite();
const ids = Object.fromEntries(['owner','delegate','other','client','recipient','inactive','review','noFactor'].map(name=>[name,id()]));
const sessions=Object.fromEntries(Object.keys(ids).map(k=>[k,id()]));
const deny = e=>e.code==='42501';
const conflict = e=>['23505','40001'].includes(e.code);
const actor=(user,fn,aal='aal2')=>pg.transaction(async tx=>{
  await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids[user],session_id:sessions[user],role:'authenticated',aal})]);
  await tx.exec('SET LOCAL ROLE authenticated');
  return fn(tx);
});
const rpc=(user,op,b={},scope='live',aal='aal2')=>actor(user,async tx=>
  (await tx.query('SELECT public.calibugan_portal_team($1,$2,$3::jsonb) AS result',[scope,op,JSON.stringify(b)])).rows[0].result,aal);
const command=(caseId,fields={})=>({caseId,requestId:id(),...fields});
async function createCase(owner='owner'){
  const matter=id();
  await pg.query("INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage) VALUES($1,'live',$2,$3,$4,'SECRET_TITLE','PRIVATE_CATEGORY','SECRET_PARTIES','PRIVATE_NOTE','engaged')",[matter,ids[owner],ids.recipient,matter.slice(0,8)]);
  return matter;
}
const grant=(matter,name='delegate',role='staff')=>command(matter,{email:name+'@example.test',role,confirmed:true});
const task=(matter,g,fields={})=>command(matter,{assigneeId:g.memberId,grantId:g.grantId,label:'Confirm delivery of the instructions',due:'2027-02-05',...fields});
const detail=caseId=>rpc('owner','detail',{caseId});
before(async()=>{
  await pg.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
  CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
  CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),factor_type text,status text);
  CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,aal text,factor_id uuid,not_after timestamptz);
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO authenticated,anon;
  CREATE SCHEMA storage;
  CREATE TABLE storage.buckets(id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
  CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text NOT NULL REFERENCES storage.buckets(id),name text NOT NULL,metadata jsonb,UNIQUE(bucket_id,name));
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  CREATE FUNCTION storage.allow_any_operation(operations text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
  GRANT USAGE ON SCHEMA storage TO authenticated,anon;
  GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated,anon;`);
  for(const migration of migrations) await pg.exec(await readFile('supabase/calibugan_'+migration+'.sql','utf8'));
  const sql=await stagedMatterSql();
  assert.equal(sql.match(/^BEGIN;$/gm).length,1);
  assert.equal(sql.match(/^COMMIT;$/gm).length,1);
  await pg.exec(sql);
  await assertPrivileges(false);
  await activate();
  for(const [name,uid] of Object.entries(ids)){
    await pg.query("INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())",[uid,name+'@example.test']);
    await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,active,client_access) VALUES($1,$2,$3,$4,$5,$6)",
      [name==='review'?'review':'live',uid,name==='review'?'review_operator':name==='client'?'client':'attorney',name,name!=='inactive',name==='recipient']);
    if(name!=='noFactor')await pg.query("INSERT INTO auth.mfa_factors VALUES($1,$2,'totp','verified')",[id(),uid]);
    await pg.query("INSERT INTO auth.sessions SELECT $1,user_id,'aal2',id,NULL FROM auth.mfa_factors WHERE user_id=$2",[sessions[name],uid]);
  }
});
after(()=>pg.close());

const lock=await readFile('supabase/operations/calibugan_matter_lock.sql','utf8');
const unlock=await readFile('supabase/operations/calibugan_matter_unlock.sql','utf8');
const consent="SELECT set_config('calibugan.approved_review_transaction',txid_current()::text,true)";
const activate=()=>pg.transaction(async tx=>{await tx.query(consent);await tx.exec(unlock);});
async function assertPrivileges(enabled){
 const endpoints=['public.calibugan_portal_team','calibugan_portal.team','public.calibugan_portal_review','calibugan_portal.review_command','public.calibugan_portal_research','calibugan_portal.research'];
 for(const f of endpoints){
  const row=(await pg.query("SELECT has_function_privilege('authenticated',$1,'EXECUTE') AS member,has_function_privilege('anon',$1,'EXECUTE') AS anon",[f+'(text,text,jsonb)'])).rows[0];
  assert.deepEqual(row,{member:enabled,anon:false},f);
  if(!enabled)await assert.rejects(actor('owner',tx=>tx.query("SELECT "+f+"('live','list','{}'::jsonb)")),deny);
 }
}
test('atomic staging denies all six endpoints until a separate operator decision, and can suspend them again',async()=>{
 await pg.exec(lock);
 await assertPrivileges(false);
 await assert.rejects(pg.exec(unlock),deny);
 await pg.query(consent);
 await assert.rejects(pg.exec(unlock),deny);
 await assert.rejects(actor('owner',async tx=>{await tx.query(consent);await tx.exec(unlock);}),deny);
 await assertPrivileges(false);
 await activate();
 await assertPrivileges(true);
 const matter=await createCase();
 const original=await rpc('owner','assign',command(matter,{assigneeId:ids.owner,label:'Protected task'}));
 await pg.exec(lock);await pg.exec(lock);
 await assertPrivileges(false);
 await assert.rejects(rpc('owner','detail',{caseId:matter}),deny);
 const privateData=await actor('owner',tx=>tx.query("SELECT public.calibugan_portal_case_detail('live',$1) AS result",[matter]));
 assert.equal(privateData.rows[0].result.cases[0].id,matter);
 await activate();
 await assertPrivileges(true);
 assert.equal((await detail(matter)).tasks[0].id,original.taskId);
 await assert.rejects(rpc('owner','list',{},'live','aal1'),deny);
});

test('team requires current MFA, correct scope and owner; private tables and helper have no direct access',async()=>{
  const matter=await createCase();
  for(const user of ['client','inactive','review','noFactor'])await assert.rejects(rpc(user,'list'),deny);
  await assert.rejects(rpc('owner','list',{},'live','aal1'),deny);
  await assert.rejects(rpc('owner','detail',{caseId:matter},'review'),deny);
  for(const user of ['delegate','other','recipient'])await assert.rejects(rpc(user,'detail',{caseId:matter}),deny);
  for(const name of ['team_grants','team_tasks','team_events','team_receipts'])
    await assert.rejects(actor('owner',tx=>tx.query('SELECT * FROM calibugan_portal.'+name)),deny);
  await assert.rejects(actor('owner',tx=>tx.query("SELECT calibugan_portal.assign_review_task('live',$1,$2,$2,$3,'task',null)",[matter,ids.owner,id()])),deny);
  for(const name of ['owner','noFactor','client','inactive','review','missing','recipient'])await assert.rejects(rpc('owner','grant',grant(matter,name)),deny);
  await assert.rejects(rpc('owner','grant',{...grant(matter),confirmed:false}),deny);
  await assert.rejects(rpc('owner','grant',grant(matter,'delegate','attorney')),e=>e.code==='22023');
  await assert.rejects(rpc('other','grant',grant(matter)),deny);
  assert.equal((await detail(matter)).members.length,0);
});

test('two principals share only one bounded assignment and the owner alone can accept or reopen a report',async()=>{
  const matter=await createCase(), elsewhere=await createCase();
  const add=grant(matter,'DELEGATE','associate');
  const g=await rpc('owner','grant',add);
  assert.equal(g.memberId,ids.delegate);
  assert.deepEqual(await rpc('owner','grant',add),g);
  await assert.rejects(rpc('owner','grant',{...add,role:'staff'}),conflict);
  const a=task(matter,g);
  await assert.rejects(rpc('owner','assign',{...a,caseId:elsewhere}),conflict);
  const created=await rpc('owner','assign',a);
  assert.deepEqual(await rpc('owner','assign',a),created);
  await assert.rejects(rpc('owner','assign',{...a,label:'Changed request'}),conflict);
  const self=await rpc('owner','assign',command(matter,{assigneeId:ids.owner,label:'OWNER_ONLY'}));
  const delegated=(await rpc('delegate','list')).tasks.filter(t=>t.caseId===matter);
  assert.equal(delegated.length,1);
  assert.doesNotMatch(JSON.stringify(delegated),/SECRET|PRIVATE|OWNER_ONLY|recipient|email|grantId/);
  assert.equal(delegated[0].mine,true); assert.equal(delegated[0].owner,false);
  assert.equal((await rpc('other','list')).tasks.length,0);
  assert.equal((await actor('delegate',tx=>tx.query("SELECT public.calibugan_portal_case_detail('live',$1) AS result",[matter]))).rows[0].result.cases.length,0);
  assert.equal((await detail(matter)).members[0].role,'associate');
  const update=version=>command(matter,{taskId:created.taskId,version});
  await assert.rejects(rpc('delegate','acknowledge',command(matter,{taskId:self.taskId,version:1})),deny);
  await assert.rejects(rpc('owner','acknowledge',update(1)),deny);
  const ack=update(1);
  assert.equal((await rpc('delegate','acknowledge',ack)).state,'acknowledged');
  assert.equal((await rpc('delegate','acknowledge',ack)).version,2);
  await assert.rejects(rpc('owner','close',update(2)),conflict);
  await assert.rejects(rpc('delegate','report',{...update(1),report:'Late write'}),conflict);
  await assert.rejects(rpc('delegate','report',{...update(2),report:'   '}),e=>e.code==='22023');
  const report={...update(2),report:'Proof checked'};
  assert.equal((await rpc('delegate','report',report)).state,'reported');
  await assert.rejects(rpc('delegate','close',update(3)),deny);
  assert.equal((await detail(matter)).tasks.find(t=>t.id===created.taskId).report,'Proof checked');
  assert.equal((await rpc('owner','close',update(3))).state,'closed');
  assert.ok(!(await rpc('delegate','list')).tasks.some(t=>t.id===created.taskId));
  const reopened=await rpc('owner','reopen',{...update(4),feedback:'Verify page two'});
  assert.equal(reopened.version,5);
  const item=(await rpc('delegate','list')).tasks.find(t=>t.id===created.taskId);
  assert.equal(item.feedback,'Verify page two');assert.equal(item.report,null);
  const history=await pg.query("SELECT action,actor_id,detail FROM calibugan_portal.team_events WHERE target_id=$1 ORDER BY id",[created.taskId]);
  assert.deepEqual(history.rows.map(e=>e.action),['assign','acknowledge','report','close','reopen']);
  assert.equal(history.rows[2].actor_id,ids.delegate);assert.equal(history.rows[2].detail.note,'Proof checked');
});

test('revocation cuts off data and replay immediately; a fresh grant alone cannot restore older tasks',async()=>{
  const matter=await createCase(), g=await rpc('owner','grant',grant(matter));
  const created=await rpc('owner','assign',task(matter,g));
  const ack=command(matter,{taskId:created.taskId,version:1});
  await rpc('delegate','acknowledge',ack);
  const revoke=command(matter,{grantId:g.grantId,confirmed:true});
  await assert.rejects(rpc('delegate','revoke',revoke),deny);
  const receipt=await rpc('owner','revoke',revoke);
  assert.deepEqual(await rpc('owner','revoke',revoke),receipt);
  await assert.rejects(rpc('delegate','acknowledge',ack),deny);
  await assert.rejects(rpc('delegate','report',command(matter,{taskId:created.taskId,version:2,report:'After revoke'})),deny);
  assert.equal((await detail(matter)).tasks[0].available,false);
  const next=await rpc('owner','grant',grant(matter));
  assert.notEqual(next.grantId,g.grantId);
  assert.ok(!(await rpc('delegate','list')).tasks.some(t=>t.caseId===matter));
  await assert.rejects(rpc('owner','assign',task(matter,g)),conflict);
  await rpc('owner','reassign',command(matter,{taskId:created.taskId,version:2,assigneeId:ids.delegate,grantId:next.grantId}));
  assert.ok((await rpc('delegate','list')).tasks.some(t=>t.caseId===matter));
  await pg.query("UPDATE calibugan_portal.memberships SET active=false WHERE user_id=$1",[ids.delegate]);
  await assert.rejects(rpc('delegate','list'),deny);
  assert.equal((await detail(matter)).tasks[0].available,false);
  await pg.query("UPDATE calibugan_portal.memberships SET active=true WHERE user_id=$1",[ids.delegate]);
  await pg.query("UPDATE auth.mfa_factors SET status='unverified' WHERE user_id=$1",[ids.owner]);
  assert.ok(!(await rpc('delegate','list')).tasks.some(t=>t.caseId===matter));
  await pg.query("UPDATE auth.mfa_factors SET status='verified' WHERE user_id=$1",[ids.owner]);
  const closeMatter=()=>pg.query("UPDATE calibugan_portal.office_cases SET stage='closed' WHERE id=$1",[matter]);
  await assert.rejects(closeMatter(),e=>e.code==="PRV01");
  const current=(await detail(matter)).tasks.find(t=>t.id===created.taskId);
  const report=await rpc('delegate','report',command(matter,{taskId:current.id,version:current.version,report:'Verified the original.'}));
  await rpc('owner','close',command(matter,{taskId:current.id,version:report.version}));
  await closeMatter();
  assert.ok(!(await rpc('delegate','list')).tasks.some(t=>t.caseId===matter));
  assert.equal((await detail(matter)).tasks[0].available,false);
  await assert.rejects(rpc('owner','assign',task(matter,next)),deny);
  await rpc('owner','revoke',command(matter,{grantId:next.grantId,confirmed:true}));
});

test('a review assignment rolls back with its parent decision and survives only a committed owner transaction',async()=>{
  const matter=await createCase(), target=id();
  const assign=async(tx,assignee)=>{await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids.owner,session_id:sessions.owner,role:'authenticated',aal:'aal2'})]);
   return tx.query("SELECT calibugan_portal.assign_review_task('live',$1,$2,$3,$4,'Inspect source',null)",[matter,ids.owner,assignee,target]);};
  await assert.rejects(pg.transaction(tx=>assign(tx,ids.other)),deny);
  await assert.rejects(pg.transaction(async tx=>{await assign(tx,ids.owner);throw Error('decision rejected')}),/decision rejected/);
  assert.equal((await detail(matter)).tasks.length,0);
  await pg.transaction(tx=>assign(tx,ids.owner));
  assert.equal((await detail(matter)).tasks[0].id,target);
});

test('reactivation refuses a replay of the older verified-account policy, even when the session helper is present',async()=>{
  const old=await readFile('supabase/calibugan_required_authenticator.sql','utf8');
  await pg.exec(lock);
  await pg.exec(old);
  await assert.rejects(activate(),e=>e.code==='55000' && e.message.includes('policy drift'));
  await assertPrivileges(false);
  await pg.exec(await readFile('supabase/calibugan_current_sessions.sql','utf8'));
  await activate();
  await assertPrivileges(true);
});
