import { before, after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const chunkSize = 1048576;
const code = expected => error => error.code === expected;
const value = async (db, sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
const ids = Object.fromEntries(['owner','client','other','gateway','scanner','scanner2','outsider'].map((name,i)=>
 [name,`73000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`]));
const migrations = ['calibugan_portal_schema.sql','calibugan_portal_enrollment_gate.sql',
 'calibugan_persistent_office_and_release_gate.sql','calibugan_intake_recipient_enrollment.sql',
 'calibugan_matter_document_register.sql','calibugan_authorized_case_search.sql','calibugan_scoped_matter_detail.sql',
 'calibugan_password_only_account_gate.sql','calibugan_explicit_live_client_access.sql',
 'calibugan_chunked_private_documents.sql','calibugan_matter_recovery_export.sql',
 'calibugan_client_onboarding.sql','calibugan_required_authenticator.sql'];

// These are real PostgreSQL tables, roles, policies and migration functions.
// storage.objects is a metadata/body fixture, NOT a hosted Storage acceptance
// test. Provider upload, info, signed URL and byte-range behavior are separate gates.
describe('private object originals and scan quarantine · actual SQL under real roles',{concurrency:false},()=>{
 let pg, matter, legacyId, legacyRelease, chunkedId, maliciousId, maliciousRelease, cleanId, cleanRelease, beforeCopy;
 const manifest = async()=> (await pg.query(await readFile('supabase/operations/calibugan_document_parity.sql','utf8'))).rows[0].parity;
 const legacyBytes=Buffer.from('%PDF-1.7\nRetained synthetic original\n%%EOF\n');
 const chunkedBytes=Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(chunkSize+18,65)]);
 const maliciousBytes=Buffer.from('%PDF-1.7\nSynthetic test marker; no real malware\n%%EOF\n');
 const actor=(id,fn,{role='authenticated',operation='',aal=[ids.gateway,ids.scanner,ids.scanner2].includes(id)?'aal1':'aal2',claims={}}={})=>pg.transaction(async tx=>{
  assert.ok(['authenticated','anon'].includes(role));
  await tx.query("SELECT set_config('request.jwt.claims',$1,true),set_config('storage.operation',$2,true)",
   [JSON.stringify({sub:id,role,aal,is_anonymous:false,...claims}),operation]);
  await tx.exec(`SET LOCAL ROLE ${role}`);
  return fn(tx);
 });
 const rpc=(who,name,args=[])=>actor(who,tx=>value(tx,`SELECT public.calibugan_portal_${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) AS value`,args));
 const office=(who,name,args=[])=>rpc(who,name,['live',...args]);
 const begin=(id,bytes)=>office(ids.owner,'upload_begin',[{id,caseId:matter,name:'synthetic.pdf',mime:'application/pdf',size:bytes.length,sha256:hash(bytes)}]);
 const file=id=>office(ids.owner,'file',[id]);
 const publish=id=>office(ids.owner,'publish_file',[ids.client,'Approved synthetic original','Synthetic release only.',matter,id,true,randomUUID()]);
 const storageCount=(who,descriptor,operation='object.get_authenticated')=>actor(who,tx=>value(tx,
  'SELECT count(*)::int AS value FROM storage.objects WHERE bucket_id=$1 AND name=$2',[descriptor.bucket,descriptor.path]),{operation});
 async function insertObject(descriptor,bytes,{who=ids.gateway,id=randomUUID(),size=bytes.length,operation='object.upload'}={}){
  await actor(who,tx=>tx.query('INSERT INTO storage.objects(id,bucket_id,name,metadata,test_content) VALUES($1,$2,$3,$4,$5)',
   [id,descriptor.bucket,descriptor.path,{size},bytes]),{operation});
  return id;
 }
 async function copyLegacy(id,bytes){
  const p=await office(ids.owner,'object_migrate_prepare',[id]);
  assert.equal(p.id,id);assert.equal(p.source.storage,'database');assert.equal(p.size,bytes.length);assert.equal(p.sha256,hash(bytes));
  assert.ok(!JSON.stringify(p).includes('base64'));
  const chunks=[];
  for(const part of p.source.parts){
   const source=await rpc(ids.gateway,'object_migrate_part',[p.leaseToken,part.index]);
   assert.equal(source.sha256,part.sha256);assert.equal(source.bytes,part.bytes);chunks.push(Buffer.from(source.base64,'base64'));
  }
  assert.deepEqual(Buffer.concat(chunks),bytes);
  const objectId=await insertObject(p,bytes);
  assert.equal(await storageCount(ids.gateway,p),1,'gateway can verify exact object before its lease is consumed');
  const command=randomUUID();
  const result=await rpc(ids.gateway,'object_finalize_commit',[p.leaseToken,bytes.length,hash(bytes),command]);
  assert.deepEqual(result,{id,state:'complete',availability:'quarantined'});
  assert.deepEqual(await rpc(ids.gateway,'object_finalize_commit',[p.leaseToken,bytes.length,hash(bytes),command]),result);
  assert.equal(await storageCount(ids.gateway,p),0,'pending original is no longer readable by gateway');
  return {...p,objectId};
 }
 function evidence(job,outcome='clean',overrides={}){
  return {outcome,sha256:job.sha256,bytes:job.size,objectId:job.objectId,policyVersion:job.policyVersion,
   engine:'ClamAV 1.4.3',definitionsVersion:'29500',definitionsUpdatedAt:new Date(Date.now()-3600000).toISOString(),
   scannedAt:new Date().toISOString(),partHashes:job.parts,...overrides};
 }
 async function scan(job,outcome='clean',overrides={}){
  const report=evidence(job,outcome,overrides),command=randomUUID();
  return {result:await rpc(ids.scanner,'scan_complete',[job.jobId,job.leaseToken,command,report]),command,report};
 }
 async function stagedObject(bytes){
  const id=randomUUID();assert.equal((await begin(id,bytes)).storage,'object');
  for(let index=0;index<Math.ceil(bytes.length/chunkSize);index++){
   const part=bytes.subarray(index*chunkSize,(index+1)*chunkSize);
   const prepared=await office(ids.owner,'object_part_prepare',[id,index,part.length,hash(part)]);
   await insertObject(prepared,part);
   await rpc(ids.gateway,'object_part_commit',[prepared.leaseToken,part.length,hash(part),randomUUID()]);
  }
  const prepared=await office(ids.owner,'object_finalize_prepare',[id]);
  assert.equal(prepared.parts.length,Math.ceil(bytes.length/chunkSize));assert.equal(prepared.size,bytes.length);
  const objectId=await insertObject(prepared,bytes);
  return {id,prepared,objectId};
 }
 async function uploadObject(bytes){
  const uploaded=await stagedObject(bytes);
  await rpc(ids.gateway,'object_finalize_commit',[uploaded.prepared.leaseToken,bytes.length,hash(bytes),randomUUID()]);
  return uploaded;
 }
 // Deterministic SQL latency preserves the actual predicate result while
 // reproducing a lease expiring during authorization/lock-wait time. This is
 // not a claim of multi-connection PostgreSQL concurrency coverage.
 async function withDelayedPredicate(name,signature,args,forward,fn){
  const definition=await value(pg,'SELECT pg_get_functiondef($1::regprocedure) AS value',[`calibugan_portal.${name}(${signature})`]);
  await pg.exec(definition.replace(`calibugan_portal.${name}(`,`calibugan_portal.test_undelayed_${name}(`));
  await pg.exec(`CREATE OR REPLACE FUNCTION calibugan_portal.${name}(${args}) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$ BEGIN PERFORM pg_sleep(0.3); RETURN calibugan_portal.test_undelayed_${name}(${forward}); END $$;`);
  try{return await fn();}finally{
   await pg.exec(definition);
   await pg.exec(`DROP FUNCTION calibugan_portal.test_undelayed_${name}(${signature})`);
  }
 }
 async function withPrincipalRevokedAfterFirstCheck(who,fn){
  const definition=await value(pg,"SELECT pg_get_functiondef('calibugan_portal.document_principal_ready(uuid,text)'::regprocedure) AS value");
  await pg.exec(definition.replace('calibugan_portal.document_principal_ready(','calibugan_portal.test_principal_before_revocation('));
  // Controlled in-transaction injection exercises the actual registry and the
  // later authority check without claiming multi-connection timing coverage.
  await pg.exec(`CREATE OR REPLACE FUNCTION calibugan_portal.document_principal_ready(actor uuid,wanted text) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$ DECLARE allowed boolean; BEGIN allowed:=calibugan_portal.test_principal_before_revocation(actor,wanted); IF actor='${who}'::uuid THEN UPDATE calibugan_portal.document_principals SET active=false WHERE user_id=actor; END IF; RETURN allowed; END $$;`);
  try{return await fn();}finally{
   await pg.exec(definition);await pg.exec('DROP FUNCTION calibugan_portal.test_principal_before_revocation(uuid,text)');
   await pg.query('UPDATE calibugan_portal.document_principals SET active=true WHERE user_id=$1',[who]);
  }
 }
 before(async()=>{
  pg=new PGlite();
  await pg.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
   CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
   CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id),factor_type text,status text);
   CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
   GRANT USAGE ON SCHEMA auth TO authenticated,anon;
   CREATE SCHEMA storage;
   CREATE TABLE storage.buckets(id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
   CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text NOT NULL REFERENCES storage.buckets(id),name text NOT NULL,metadata jsonb,test_content bytea,UNIQUE(bucket_id,name));
   ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
   CREATE FUNCTION storage.allow_any_operation(operations text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('storage.operation',true)=ANY(operations),false) $$;
   GRANT USAGE ON SCHEMA storage TO authenticated,anon;
   GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated,anon;
   -- Simulate an unrelated overly broad policy: restrictive boundaries must win.
   CREATE POLICY other_storage_policy ON storage.objects TO PUBLIC USING(true) WITH CHECK(true);`);
  for(const migration of migrations)await pg.exec(await readFile('supabase/'+migration,'utf8'));
  for(const id of Object.values(ids))await pg.query('INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,now())',[id]);
  for(const name of ['owner','other','client'])await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,client_access) VALUES('live',$1,$2,$3,$4)",
   [ids[name],name==='client'?'client':'attorney','Synthetic '+name,false]);
  for(const name of ['owner','other','client'])await pg.query("INSERT INTO auth.mfa_factors(id,user_id,factor_type,status) VALUES($1,$2,'totp','verified')",[randomUUID(),ids[name]]);
  matter=randomUUID();
  await office(ids.owner,'office_action',['case.create',{id:matter,recipient:ids.client,reference:'SQL-OBJECT',title:'Synthetic object matter',category:'Test',parties:'Synthetic parties',summary:'No real client information.'}]);
  await office(ids.owner,'office_action',['case.transition',{caseId:matter,expected:'pending_conflict',stage:'conflict_cleared',reason:'Synthetic review.'}]);
  await office(ids.owner,'office_action',['case.transition',{caseId:matter,expected:'conflict_cleared',stage:'engaged',reason:'Synthetic approval.'}]);
  legacyId=randomUUID();maliciousId=randomUUID();chunkedId=randomUUID();
  for(const [id,bytes] of [[legacyId,legacyBytes],[maliciousId,maliciousBytes]])await office(ids.owner,'resource_action',['file.add',
   {id,caseId:matter,name:'retained.pdf',mime:'application/pdf',base64:bytes.toString('base64')}]);
  legacyRelease=await publish(legacyId);maliciousRelease=await publish(maliciousId);
  await begin(chunkedId,chunkedBytes);
  for(let index=0;index<Math.ceil(chunkedBytes.length/chunkSize);index++)await office(ids.owner,'upload_part',[chunkedId,index,chunkedBytes.subarray(index*chunkSize,(index+1)*chunkSize).toString('base64')]);
  await office(ids.owner,'upload_complete',[chunkedId]);
  await pg.exec("SET TIME ZONE 'UTC'");
  beforeCopy=await manifest();
  assert.equal(beforeCopy.fileCount,3);
  assert.equal(beforeCopy.releaseCount,2);
  await pg.exec(await readFile('supabase/calibugan_private_object_documents.sql','utf8'));
  await pg.exec(await readFile('supabase/calibugan_document_scan_worker.sql','utf8'));
  for(const name of ['gateway','scanner','scanner2'])await pg.query('INSERT INTO calibugan_portal.document_principals(user_id,kind) VALUES($1,$2)',[ids[name],name==='gateway'?'gateway':'scanner']);
 });
 after(async()=>{await pg?.close();});

 test('default capability is inert and retained inline/chunk originals, IDs and releases still work',async()=>{
  assert.equal(await office(ids.owner,'object_mode'),false);
  assert.deepEqual(Buffer.from((await file(legacyId)).base64,'base64'),legacyBytes);
  assert.deepEqual(await office(ids.client,'document',[legacyRelease]),await file(legacyId));
  assert.equal((await file(chunkedId)).sha256,hash(chunkedBytes));
  assert.equal(await rpc(ids.scanner,'scan_claim'),null);
  const allowance=await office(ids.owner,'office');assert.equal(allowance.file_limit,100*chunkSize);assert.equal(allowance.file_max,25*chunkSize);
  await assert.rejects(office(ids.owner,'object_migrate_prepare',[legacyId]),code('PDS07'));
  await assert.rejects(rpc(ids.owner,'scan_claim'),code('42501'));
  await assert.rejects(office(ids.gateway,'object_mode'),code('42501'));
  assert.deepEqual((await office(ids.owner,'object_migration_inventory')).files.map(f=>f.id).sort(),[legacyId,chunkedId,maliciousId].sort());
  assert.deepEqual((await office(ids.other,'object_migration_inventory')).files,[]);
  for(const table of ['document_principals','document_storage_policy','document_originals','document_scan_jobs','document_scan_reports'])
   await assert.rejects(actor(ids.owner,tx=>tx.query(`SELECT * FROM calibugan_portal.${table}`)),code('42501'));
 });
 test('copy-first migration retains bytes, identities and release while scoped principals alone transfer',async()=>{
  await pg.exec('UPDATE calibugan_portal.document_storage_policy SET staging_enabled=true');
  await assert.rejects(office(ids.other,'object_migrate_prepare',[legacyId]),code('42501'));
  const original=await copyLegacy(legacyId,legacyBytes);
  const multipart=await copyLegacy(chunkedId,chunkedBytes);
  assert.equal((await manifest()).manifestSha256,beforeCopy.manifestSha256,
   'retained inline and chunked originals, records and releases match the pre-migration snapshot');
  assert.equal(await storageCount(ids.owner,original),0);assert.equal(await storageCount(ids.client,original),0);
  assert.equal(await actor(null,tx=>value(tx,'SELECT count(*)::int AS value FROM storage.objects'),{role:'anon',operation:'object.get_authenticated'}),0,'anonymous broad policies cannot bypass the private bucket boundary');
  await assert.rejects(rpc(ids.owner,'object_migrate_part',[original.leaseToken,0]),code('42501'));
  assert.deepEqual(await value(pg,'SELECT content AS value FROM calibugan_portal.office_files WHERE id=$1',[legacyId]),new Uint8Array(legacyBytes));
  assert.equal(await value(pg,'SELECT count(*)::int AS value FROM calibugan_portal.document_parts WHERE upload_id=$1',[chunkedId]),2);
  assert.equal(await value(pg,'SELECT file_id AS value FROM calibugan_portal.releases WHERE id=$1',[legacyRelease]),legacyId);
  assert.equal((await file(legacyId)).base64,legacyBytes.toString('base64'),'unknown staged scan keeps prior access until activation');
  const job=await rpc(ids.scanner,'scan_claim');assert.equal(job.fileId,legacyId);assert.equal(job.objectId,original.objectId);
  assert.equal(await storageCount(ids.scanner,job),1);assert.equal(await storageCount(ids.scanner2,job),0);
  for(const operation of ['', 'object.sign','object.sign_many','object.list','object.render_image_authenticated','object.copy'])
   assert.equal(await storageCount(ids.scanner,job,operation),0,operation||'missing operation denies');
  assert.equal(await storageCount(ids.scanner,job,'object.get_authenticated_info'),1);
  await scan(job);
  assert.equal(await storageCount(ids.gateway,original),1);assert.equal(await storageCount(ids.scanner,job),0);
  await scan(await rpc(ids.scanner,'scan_claim'));
  assert.equal(await storageCount(ids.gateway,multipart),1);
 });
 test('private bucket configuration cannot become public, change identity or disappear; unrelated buckets remain independent',async()=>{
  for(const bucket of ['calibugan-private-staging','calibugan-private-originals']){
   await assert.rejects(pg.query('UPDATE storage.buckets SET public=true WHERE id=$1',[bucket]),code('42501'));
   await assert.rejects(pg.query('UPDATE storage.buckets SET id=$1 WHERE id=$2',[bucket+'-moved',bucket]),code('42501'));
   await assert.rejects(pg.query('UPDATE storage.buckets SET name=$1 WHERE id=$2',[bucket+'-renamed',bucket]),code('42501'));
   await assert.rejects(pg.query('DELETE FROM storage.buckets WHERE id=$1',[bucket]),code('42501'));
  }
  await pg.exec("INSERT INTO storage.buckets(id,name,public) VALUES('unrelated-images','unrelated-images',false); UPDATE storage.buckets SET public=true,name='Unrelated images' WHERE id='unrelated-images'; DELETE FROM storage.buckets WHERE id='unrelated-images';");
 });
 test('binding, current definitions and exact part evidence reject fabricated clean results atomically',async()=>{
  const copied=await copyLegacy(maliciousId,maliciousBytes),job=await rpc(ids.scanner,'scan_claim');
  assert.equal(job.fileId,maliciousId);assert.equal(job.objectId,copied.objectId);
  for(const overrides of [{sha256:'0'.repeat(64)},{bytes:job.size+1},{objectId:randomUUID()},{policyVersion:'old'},
   {partHashes:[]},{definitionsUpdatedAt:new Date(Date.now()-49*3600000).toISOString()},{scannedAt:new Date(Date.now()+120000).toISOString()},
   {engine:null},{definitionsVersion:null}]){
   await assert.rejects(rpc(ids.scanner,'scan_complete',[job.jobId,job.leaseToken,randomUUID(),evidence(job,'clean',overrides)]),code('PDS02'));
  }
  assert.equal(await value(pg,'SELECT count(*)::int AS value FROM calibugan_portal.document_scan_reports WHERE job_id=$1',[job.jobId]),0);
  const {result,command,report}=await scan(job,'infected');assert.equal(result.availability,'infected');
  assert.deepEqual(await rpc(ids.scanner,'scan_complete',[job.jobId,job.leaseToken,command,report]),result);
  await assert.rejects(rpc(ids.scanner,'scan_complete',[job.jobId,job.leaseToken,command,{...report,outcome:'clean'}]),code('PDS04'));
  await assert.rejects(rpc(ids.scanner2,'scan_complete',[job.jobId,job.leaseToken,command,report]),code('PDS04'));
  await assert.rejects(file(maliciousId),code('PDS01'),'known infection blocks even before activation');
  await assert.rejects(office(ids.client,'document',[maliciousRelease]),code('PDS01'));
  await assert.rejects(office(ids.owner,'export_matter',[matter]),code('PDS01'));
  assert.equal(await rpc(ids.scanner,'scan_claim'),null,'infection is never silently reclassified');
 });
 test('activation requires verified copies and permanently gates legacy files without deleting their bytes',async()=>{
  await assert.rejects(pg.exec('UPDATE calibugan_portal.document_storage_policy SET gate_activated_at=now(),uploads_enabled=true'),code('PDS07'));
  const activate=()=>pg.query('UPDATE calibugan_portal.document_storage_policy SET activation_evidence_sha256=$1,gate_activated_at=clock_timestamp(),uploads_enabled=true',['a'.repeat(64)]);
  for(const [change,restore] of [
   ['email_confirmed_at=NULL','email_confirmed_at=clock_timestamp()'],
   ["banned_until=clock_timestamp()+interval '1 day'",'banned_until=NULL'],
   ['deleted_at=clock_timestamp()','deleted_at=NULL'],
   ['is_anonymous=true','is_anonymous=false']]){
   await pg.query('UPDATE auth.users SET '+change+' WHERE id=$1',[ids.gateway]);
   try{await assert.rejects(activate(),code('PDS07'));}finally{await pg.query('UPDATE auth.users SET '+restore+' WHERE id=$1',[ids.gateway]);}
  }
  await pg.exec("UPDATE calibugan_portal.document_principals SET active=false WHERE kind='scanner'");
  try{await assert.rejects(activate(),code('PDS07'));}finally{await pg.exec("UPDATE calibugan_portal.document_principals SET active=true WHERE kind='scanner'");}
  await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('live',$1,'attorney','Invalid service member')",[ids.gateway]);
  try{await assert.rejects(activate(),code('PDS07'));}finally{await pg.query('DELETE FROM calibugan_portal.memberships WHERE user_id=$1',[ids.gateway]);}
  // Simulate preexisting configuration drift in this local metadata fixture to
  // prove activation independently checks privacy, even beyond the trigger.
  await pg.exec("ALTER TABLE storage.buckets DISABLE TRIGGER calibugan_document_bucket_guard; UPDATE storage.buckets SET public=true WHERE id='calibugan-private-originals'; ALTER TABLE storage.buckets ENABLE TRIGGER calibugan_document_bucket_guard;");
  try{await assert.rejects(activate(),code('PDS07'));}finally{await pg.exec("UPDATE storage.buckets SET public=false WHERE id='calibugan-private-originals'");}
  await activate();
  assert.equal(await office(ids.owner,'object_mode'),true);
  const descriptor=await file(legacyId);assert.equal(descriptor.transfer,'chunks');assert.equal(descriptor.size,legacyBytes.length);assert.equal(descriptor.sha256,hash(legacyBytes));
  const part=await office(ids.client,'document_part',[legacyRelease,0]);
  assert.deepEqual(Object.keys(part).sort(),['storage','index','bucket','path','objectId','sha256','bytes','offset','totalBytes','fullSha256'].sort());
  assert.equal(part.storage,'object');assert.equal(part.sha256,hash(legacyBytes));assert.equal(part.offset,0);
  await assert.rejects(pg.exec('UPDATE calibugan_portal.document_storage_policy SET gate_activated_at=NULL,uploads_enabled=false'),code('42501'));
  await assert.rejects(pg.exec('DELETE FROM calibugan_portal.document_storage_policy'),code('42501'));
  await assert.rejects(office(ids.owner,'upload_part',[chunkedId,0,'AAAA']),code('PDS07'));
  await assert.rejects(office(ids.owner,'upload_complete',[chunkedId]),code('PDS07'));
  await assert.rejects(office(ids.owner,'resource_action',['file.add',{}]),code('PDS07'));
  for(const sql of ["SELECT calibugan_portal.upload_complete_pre_object('live',$1)",
   "SELECT calibugan_portal.file_descriptor(f) FROM calibugan_portal.office_files f WHERE id=$1",
   "SELECT calibugan_portal.export_matter_pre_object('live',$1)"])
   await assert.rejects(actor(ids.owner,tx=>tx.query(sql,[chunkedId])),code('42501'));
 });
 test('new uploads have immutable exact parts, current author leases and no Storage signing/listing/overwrite path',async()=>{
  const bytes=Buffer.from('%PDF-1.7\nNew synthetic object\n%%EOF\n'),id=randomUUID();
  assert.equal((await begin(id,bytes)).storage,'object');
  await assert.rejects(office(ids.owner,'object_part_prepare',[id,0,bytes.length+1,hash(bytes)]),code('22023'));
  const part=await office(ids.owner,'object_part_prepare',[id,0,bytes.length,hash(bytes)]);
  for(const who of [ids.owner,ids.client,ids.scanner])await assert.rejects(insertObject(part,bytes,{who}),code('42501'));
  await assert.rejects(insertObject({...part,path:part.path+'-changed'},bytes),code('42501'));
  await assert.rejects(insertObject(part,bytes,{operation:'object.sign'}),code('42501'));
  const objectId=await insertObject(part,bytes);
  for(const operation of ['','object.sign','object.list','object.copy'])assert.equal(await storageCount(ids.gateway,part,operation),0);
  assert.equal(await storageCount(ids.gateway,part),1);
  await actor(ids.gateway,async tx=>{
   assert.equal((await tx.query('UPDATE storage.objects SET test_content=$1 WHERE id=$2',[Buffer.from('changed'),objectId])).affectedRows,0);
   assert.equal((await tx.query('DELETE FROM storage.objects WHERE id=$1',[objectId])).affectedRows,0);
  },{operation:'object.get_authenticated'});
  await assert.rejects(rpc(ids.gateway,'object_part_commit',[part.leaseToken,bytes.length,'f'.repeat(64),randomUUID()]),code('PDS02'));
  await pg.query("UPDATE calibugan_portal.memberships SET active=false WHERE scope='live' AND user_id=$1",[ids.owner]);
  await assert.rejects(rpc(ids.gateway,'object_part_commit',[part.leaseToken,bytes.length,hash(bytes),randomUUID()]),code('42501'));
  assert.equal(await storageCount(ids.gateway,part),0);
  await pg.query("UPDATE calibugan_portal.memberships SET active=true WHERE scope='live' AND user_id=$1",[ids.owner]);
  const command=randomUUID(),committed=await rpc(ids.gateway,'object_part_commit',[part.leaseToken,bytes.length,hash(bytes),command]);
  assert.deepEqual(await rpc(ids.gateway,'object_part_commit',[part.leaseToken,bytes.length,hash(bytes),command]),committed);
  assert.deepEqual((await begin(id,bytes)).received,[0]);
  assert.deepEqual(await office(ids.owner,'object_part_prepare',[id,0,bytes.length,hash(bytes)]),{id,index:0,state:'complete',objectId,bytes:bytes.length,sha256:hash(bytes)});
  await assert.rejects(office(ids.owner,'object_part_prepare',[id,0,bytes.length,'e'.repeat(64)]),code('PDS04'));
  const final=await office(ids.owner,'object_finalize_prepare',[id]);
  const sibling=await office(ids.owner,'object_finalize_prepare',[id]);
  const originalId=await insertObject(final,bytes);assert.equal(await storageCount(ids.gateway,final),1);
  await assert.rejects(rpc(ids.owner,'object_finalize_commit',[final.leaseToken,bytes.length,hash(bytes),randomUUID()]),code('42501'));
  const finish=randomUUID();const result=await rpc(ids.gateway,'object_finalize_commit',[final.leaseToken,bytes.length,hash(bytes),finish]);
  assert.deepEqual(result,{id,state:'complete',availability:'quarantined'});
  assert.equal(await storageCount(ids.gateway,final),0,'all sibling finalization leases consumed');
  assert.equal(await value(pg,'SELECT completed_at IS NOT NULL AS value FROM calibugan_portal.document_object_leases WHERE lease_hash=$1',[hash(sibling.leaseToken)]),true);
  assert.deepEqual(await rpc(ids.gateway,'object_finalize_commit',[final.leaseToken,bytes.length,hash(bytes),finish]),result);
  await assert.rejects(rpc(ids.gateway,'object_finalize_commit',[final.leaseToken,bytes.length,'c'.repeat(64),finish]),code('PDS04'));
  assert.equal(await value(pg,'SELECT object_id AS value FROM calibugan_portal.document_originals WHERE file_id=$1',[id]),originalId);
  cleanId=id;
 });
 test('pending original blocks every browser byte, publication and recovery path; lease expiry rejects stale worker',async()=>{
  for(const [name,args] of [['file',[cleanId]],['file_part',[cleanId,0]],['export_matter',[matter]]])
   await assert.rejects(office(ids.owner,name,args),code('PDS01'));
  await assert.rejects(publish(cleanId),code('PDS01'));
  const directInsert="INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,case_id,file_id) VALUES('live',$1,$2,'document','Synthetic','Denied','Denied',$3,$4)";
  await assert.rejects(actor(ids.owner,tx=>tx.query(directInsert,[ids.owner,ids.client,matter,cleanId])),code('42501'));
  await assert.rejects(pg.query(directInsert,[ids.owner,ids.client,matter,cleanId]),code('PDS01'),'trigger covers older definer and operator insert paths too');
  const first=await rpc(ids.scanner,'scan_claim');assert.equal(first.fileId,cleanId);
  const start=await value(pg,'SELECT lease_started_at AS value FROM calibugan_portal.document_scan_jobs WHERE id=$1',[first.jobId]);
  await rpc(ids.scanner,'scan_renew',[first.jobId,first.leaseToken]);
  assert.deepEqual(await value(pg,'SELECT lease_started_at AS value FROM calibugan_portal.document_scan_jobs WHERE id=$1',[first.jobId]),start);
  await assert.rejects(rpc(ids.scanner2,'scan_renew',[first.jobId,first.leaseToken]),code('PDS03'));
  await pg.query("UPDATE calibugan_portal.document_scan_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[first.jobId]);
  assert.equal(await storageCount(ids.scanner,first),0);
  await assert.rejects(scan(first),code('PDS03'));
  const second=await rpc(ids.scanner2,'scan_claim');assert.equal(second.jobId,first.jobId);assert.notEqual(second.leaseToken,first.leaseToken);
  assert.equal(await storageCount(ids.scanner,second),0);assert.equal(await storageCount(ids.scanner2,second),1);
  await assert.rejects(rpc(ids.scanner,'scan_complete',[first.jobId,first.leaseToken,randomUUID(),evidence(first)]),code('PDS03'));
  const report=evidence(second),command=randomUUID();
  const result=await rpc(ids.scanner2,'scan_complete',[second.jobId,second.leaseToken,command,report]);assert.equal(result.availability,'available');
  const stored=await value(pg,'SELECT canonical_report AS value FROM calibugan_portal.document_scan_reports WHERE command_id=$1',[command]);
  assert.equal(await value(pg,"SELECT report_sha256=encode(sha256(convert_to(canonical_report::text,'UTF8')),'hex') AS value FROM calibugan_portal.document_scan_reports WHERE command_id=$1",[command]),true);
  assert.equal(stored.evidence.sha256,second.sha256);
  await assert.rejects(pg.query("UPDATE calibugan_portal.document_scan_reports SET outcome='clean' WHERE command_id=$1",[command]),code('42501'));
  await assert.rejects(pg.query('UPDATE calibugan_portal.document_originals SET object_id=$1 WHERE file_id=$2',[randomUUID(),cleanId]),code('42501'));
  cleanRelease=await publish(cleanId);
  assert.equal((await office(ids.client,'document',[cleanRelease])).transfer,'chunks');
  assert.equal((await office(ids.client,'document_part',[cleanRelease,0])).storage,'object');
  assert.equal(await office(ids.other,'file_part',[cleanId,0]),null);
 });
 test('recipient revocation and membership loss stop each part, and scan expiry removes all availability',async()=>{
  await pg.query("UPDATE calibugan_portal.memberships SET active=false WHERE scope='live' AND user_id=$1",[ids.client]);
  assert.equal(await office(ids.client,'document_part',[cleanRelease,0]),null);
  await pg.query("UPDATE calibugan_portal.memberships SET active=true WHERE scope='live' AND user_id=$1",[ids.client]);
  assert.equal(await office(ids.owner,'revoke',[cleanRelease,true]),true);
  assert.equal(await office(ids.client,'document_part',[cleanRelease,0]),null);
  cleanRelease=await publish(cleanId);
  await pg.query("UPDATE calibugan_portal.document_originals SET scan_valid_until=clock_timestamp()-interval '1 second' WHERE file_id=$1",[cleanId]);
  await assert.rejects(file(cleanId),code('PDS01'));
  await assert.rejects(office(ids.client,'document',[cleanRelease]),code('PDS01'));
  const listed=(await office(ids.client,'client')).find(item=>item.id===cleanRelease);
  assert.equal(listed.availability,'scan_expired');assert.equal(listed.can_download,false);
  const next=await rpc(ids.scanner,'scan_claim');assert.equal(next.fileId,cleanId);
  const {result}=await scan(next,'error',{sha256:null,bytes:null,engine:null,definitionsVersion:null,definitionsUpdatedAt:null,partHashes:[],reason:'storage_unavailable'});
  assert.equal(result.availability,'error');assert.equal(await rpc(ids.scanner,'scan_claim'),null,'errors back off rather than loop');
  await pg.query("UPDATE calibugan_portal.document_scan_jobs SET completed_at=clock_timestamp()-interval '6 minutes' WHERE id=$1",[next.jobId]);
  const retry=await rpc(ids.scanner,'scan_claim');assert.equal(retry.fileId,cleanId);await scan(retry);
  assert.equal((await file(cleanId)).transfer,'chunks');
 });
 test('scan completion rejects a lease that expires after request entry, and exact accepted replay remains valid',async()=>{
  const uploaded=await uploadObject(Buffer.from('%PDF-1.7\nDelayed scanner completion fixture\n'));
  const job=await rpc(ids.scanner,'scan_claim');assert.equal(job.fileId,uploaded.id);
  await withDelayedPredicate('document_principal_ready','uuid,text','actor uuid,wanted text','actor,wanted',async()=>{
   await pg.query("UPDATE calibugan_portal.document_scan_jobs SET lease_expires_at=clock_timestamp()+interval '150 milliseconds' WHERE id=$1",[job.jobId]);
   await assert.rejects(scan(job),code('PDS03'));
  });
  assert.equal(await value(pg,'SELECT scan_state AS value FROM calibugan_portal.document_originals WHERE file_id=$1',[uploaded.id]),'pending');
  assert.equal(await value(pg,'SELECT count(*)::int AS value FROM calibugan_portal.document_scan_reports WHERE job_id=$1',[job.jobId]),0);
  const fresh=await rpc(ids.scanner,'scan_claim');assert.equal(fresh.jobId,job.jobId);assert.notEqual(fresh.leaseToken,job.leaseToken);
  const {result,report,command}=await scan(fresh);
  await pg.query("UPDATE calibugan_portal.document_scan_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[fresh.jobId]);
  assert.deepEqual(await rpc(ids.scanner,'scan_complete',[fresh.jobId,fresh.leaseToken,command,report]),result);
 });
 test('part and original finalization recheck wall-clock expiry after delayed owner authorization',async()=>{
  const bytes=Buffer.from('%PDF-1.7\nDelayed finalization fixture\n'),id=randomUUID();
  await begin(id,bytes);
  const part=await office(ids.owner,'object_part_prepare',[id,0,bytes.length,hash(bytes)]);await insertObject(part,bytes);
  await withDelayedPredicate('document_actor_active','text,uuid','s text,actor uuid','s,actor',async()=>{
   await pg.query("UPDATE calibugan_portal.document_object_leases SET expires_at=clock_timestamp()+interval '150 milliseconds' WHERE lease_hash=$1",[hash(part.leaseToken)]);
   await assert.rejects(rpc(ids.gateway,'object_part_commit',[part.leaseToken,bytes.length,hash(bytes),randomUUID()]),code('PDS03'));
  });
  assert.equal(await value(pg,'SELECT committed_at IS NULL AS value FROM calibugan_portal.document_parts_object WHERE upload_id=$1',[id]),true);
  const renewedPart=await office(ids.owner,'object_part_prepare',[id,0,bytes.length,hash(bytes)]);
  await rpc(ids.gateway,'object_part_commit',[renewedPart.leaseToken,bytes.length,hash(bytes),randomUUID()]);
  const final=await office(ids.owner,'object_finalize_prepare',[id]);await insertObject(final,bytes);
  await withDelayedPredicate('document_actor_active','text,uuid','s text,actor uuid','s,actor',async()=>{
   await pg.query("UPDATE calibugan_portal.document_object_leases SET expires_at=clock_timestamp()+interval '150 milliseconds' WHERE lease_hash=$1",[hash(final.leaseToken)]);
   await assert.rejects(rpc(ids.gateway,'object_finalize_commit',[final.leaseToken,bytes.length,hash(bytes),randomUUID()]),code('PDS03'));
  });
  assert.equal(await value(pg,'SELECT count(*)::int AS value FROM calibugan_portal.office_files WHERE id=$1',[id]),0);
  const fresh=await office(ids.owner,'object_finalize_prepare',[id]);
  await rpc(ids.gateway,'object_finalize_commit',[fresh.leaseToken,bytes.length,hash(bytes),randomUUID()]);
  const job=await rpc(ids.scanner,'scan_claim');assert.equal(job.fileId,id);await scan(job);
 });
 test('removing or replacing owner TOTP factors invalidates old machine leases and requires fresh AAL2 authorization',async()=>{
  const bytes=Buffer.from('%PDF-1.7\nHuman authenticator lease fixture\n'),uploaded=await stagedObject(bytes);
  const captured=await value(pg,'SELECT owner_factor_binding AS value FROM calibugan_portal.document_object_leases WHERE lease_hash=$1',[hash(uploaded.prepared.leaseToken)]);
  assert.match(captured,/^[a-f0-9]{64}$/);
  await pg.query('DELETE FROM auth.mfa_factors WHERE user_id=$1',[ids.owner]);
  assert.equal(await storageCount(ids.gateway,uploaded.prepared),0);
  await assert.rejects(rpc(ids.gateway,'object_finalize_commit',[uploaded.prepared.leaseToken,bytes.length,hash(bytes),randomUUID()]),code('42501'));
  await assert.rejects(office(ids.owner,'object_finalize_prepare',[uploaded.id]),code('42501'));
  await pg.query("INSERT INTO auth.mfa_factors(id,user_id,factor_type,status) VALUES($1,$2,'totp','verified')",[randomUUID(),ids.owner]);
  assert.notEqual(await value(pg,'SELECT calibugan_portal.document_actor_factor_binding($1) AS value',[ids.owner]),captured);
  assert.equal(await storageCount(ids.gateway,uploaded.prepared),0,'a replacement factor cannot revive the old capability');
  await assert.rejects(rpc(ids.gateway,'object_finalize_commit',[uploaded.prepared.leaseToken,bytes.length,hash(bytes),randomUUID()]),code('42501'));
  await assert.rejects(actor(ids.owner,tx=>value(tx,"SELECT public.calibugan_portal_object_finalize_prepare('live',$1) AS value",[uploaded.id]),{aal:'aal1'}),code('42501'));
  const fresh=await office(ids.owner,'object_finalize_prepare',[uploaded.id]);assert.notEqual(fresh.leaseToken,uploaded.prepared.leaseToken);
  assert.equal(await storageCount(ids.gateway,fresh),1);
  await rpc(ids.gateway,'object_finalize_commit',[fresh.leaseToken,bytes.length,hash(bytes),randomUUID()]);
  assert.equal(await value(pg,'SELECT count(*)::int AS value FROM auth.mfa_factors WHERE user_id=ANY($1::uuid[])',[[ids.gateway,ids.scanner,ids.scanner2]]),0,'machine principals remain separate from human TOTP');
  const job=await rpc(ids.scanner,'scan_claim');assert.equal(job.fileId,uploaded.id);await scan(job);
 });
 test('gateway and scanner revocation after entry prevents part, original, renewal and clean transitions',async()=>{
  const bytes=Buffer.from('%PDF-1.7\nCurrent principal boundary fixture\n'),id=randomUUID();
  await begin(id,bytes);
  const part=await office(ids.owner,'object_part_prepare',[id,0,bytes.length,hash(bytes)]);await insertObject(part,bytes);
  await withPrincipalRevokedAfterFirstCheck(ids.gateway,()=>assert.rejects(rpc(ids.gateway,'object_part_commit',[part.leaseToken,bytes.length,hash(bytes),randomUUID()]),code('42501')));
  assert.equal(await value(pg,'SELECT committed_at IS NULL AS value FROM calibugan_portal.document_parts_object WHERE upload_id=$1',[id]),true);
  await rpc(ids.gateway,'object_part_commit',[part.leaseToken,bytes.length,hash(bytes),randomUUID()]);
  const final=await office(ids.owner,'object_finalize_prepare',[id]);await insertObject(final,bytes);
  await withPrincipalRevokedAfterFirstCheck(ids.gateway,()=>assert.rejects(rpc(ids.gateway,'object_finalize_commit',[final.leaseToken,bytes.length,hash(bytes),randomUUID()]),code('42501')));
  assert.equal(await value(pg,'SELECT count(*)::int AS value FROM calibugan_portal.office_files WHERE id=$1',[id]),0);
  await rpc(ids.gateway,'object_finalize_commit',[final.leaseToken,bytes.length,hash(bytes),randomUUID()]);
  const job=await rpc(ids.scanner,'scan_claim');assert.equal(job.fileId,id);
  await withPrincipalRevokedAfterFirstCheck(ids.scanner,()=>assert.rejects(rpc(ids.scanner,'scan_renew',[job.jobId,job.leaseToken]),code('42501')));
  await withPrincipalRevokedAfterFirstCheck(ids.scanner,()=>assert.rejects(scan(job),code('42501')));
  assert.equal(await value(pg,'SELECT scan_state AS value FROM calibugan_portal.document_originals WHERE file_id=$1',[id]),'pending');
  assert.equal(await value(pg,'SELECT count(*)::int AS value FROM calibugan_portal.document_scan_reports WHERE job_id=$1',[job.jobId]),0);
  await scan(job);
 });
 test('dependency failures stop after five retries; operator remediation schedules a scan and never grants clean',async()=>{
  const uploaded=await uploadObject(Buffer.from('%PDF-1.7\nBounded retry fixture\n'));
  for(let attempt=1;attempt<=5;attempt++){
   const job=await rpc(ids.scanner,'scan_claim');assert.equal(job.fileId,uploaded.id);
   await scan(job,'error',{sha256:null,bytes:null,engine:null,definitionsVersion:null,definitionsUpdatedAt:null,partHashes:[],reason:'clamd_unavailable'});
   await pg.query("UPDATE calibugan_portal.document_scan_jobs SET completed_at=clock_timestamp()-interval '6 minutes' WHERE id=$1",[job.jobId]);
  }
  assert.equal(await rpc(ids.scanner,'scan_claim'),null);
  await assert.rejects(file(uploaded.id),code('PDS01'));
  await assert.rejects(actor(ids.owner,tx=>tx.query('SELECT calibugan_portal.scan_retry_after_remediation($1,$2,$3)',[uploaded.id,'daemon_repaired','b'.repeat(64)])),code('42501'));
  await value(pg,'SELECT calibugan_portal.scan_retry_after_remediation($1,$2,$3) AS value',[uploaded.id,'daemon_repaired','b'.repeat(64)]);
  await assert.rejects(file(uploaded.id),code('PDS01'),'scheduling another scan does not attest its result');
  const resumed=await rpc(ids.scanner,'scan_claim');assert.equal(resumed.fileId,uploaded.id);await scan(resumed);
  assert.equal((await file(uploaded.id)).transfer,'chunks');
  const encrypted=await uploadObject(Buffer.from('%PDF-1.7\nSynthetic encrypted-inspection fixture\n'));
  const job=await rpc(ids.scanner,'scan_claim');assert.equal(job.fileId,encrypted.id);
  await scan(job,'error',{reason:'encrypted_document'});
  await pg.query("UPDATE calibugan_portal.document_scan_jobs SET completed_at=clock_timestamp()-interval '6 minutes' WHERE id=$1",[job.jobId]);
  assert.equal(await rpc(ids.scanner,'scan_claim'),null,'inspection failures do not retry as transient infrastructure failures');
  await assert.rejects(file(encrypted.id),code('PDS01'));
 });
 test('a changed scan policy invalidates in-flight completion and existing clean evidence until rescanned',async()=>{
  const uploaded=await uploadObject(Buffer.from('%PDF-1.7\nPolicy transition fixture\n'));
  const old=await rpc(ids.scanner,'scan_claim');assert.equal(old.fileId,uploaded.id);
  await pg.exec("UPDATE calibugan_portal.document_storage_policy SET policy_version='clamav-v2'");
  await assert.rejects(file(cleanId),code('PDS01'));
  await assert.rejects(scan(old),code('PDS03'));
  assert.equal(await storageCount(ids.scanner,old),0);
  let rescanned=0;
  for(let i=0;i<12;i++){
   const job=await rpc(ids.scanner,'scan_claim');if(!job)break;
   assert.equal(job.policyVersion,'clamav-v2');await scan(job);rescanned++;
  }
  assert.ok(rescanned>=4,'existing clean originals and the superseded pending original each receive actual new evidence');
  assert.equal((await file(cleanId)).transfer,'chunks');assert.equal((await file(uploaded.id)).transfer,'chunks');
  await assert.rejects(file(maliciousId),code('PDS01'));
 });
 test('migration inventory pages beyond the office listing limit and unmapped inline bytes stay gated',async()=>{
  const extra=Array.from({length:501},()=>randomUUID());
  await pg.query("INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content) SELECT unnest($1::uuid[]),'live',$2,$3,'inventory.pdf','application/pdf',$4",[extra,ids.owner,matter,legacyBytes]);
  try{
   let cursor=null;const collected=[];
   for(let n=0;n<10;n++){
    const page=await office(ids.owner,'object_migration_inventory',[cursor]);assert.ok(page.files.length<=200);
    collected.push(...page.files.map(f=>f.id));cursor=page.next;if(cursor===null)break;
   }
   assert.equal(cursor,null);assert.equal(new Set(collected).size,collected.length);
   assert.equal(collected.length,await value(pg,'SELECT count(*)::int AS value FROM calibugan_portal.office_files WHERE owner_id=$1',[ids.owner]));
   for(const id of extra)assert.ok(collected.includes(id));
   assert.deepEqual((await office(ids.other,'object_migration_inventory')).files,[]);
   await assert.rejects(file(extra[0]),code('PDS01'));
  }finally{await pg.query('DELETE FROM calibugan_portal.office_files WHERE id=ANY($1::uuid[])',[extra]);}
 });
 test('safe rollback pauses new uploads, keeps mode and quarantine, and authority helpers inherit MFA',async()=>{
  await pg.exec(await readFile('supabase/rollback/calibugan_private_object_documents.sql','utf8'));
  assert.equal(await office(ids.owner,'object_mode'),true);
  await assert.rejects(begin(randomUUID(),legacyBytes),code('PDS07'));
  await assert.rejects(file(maliciousId),code('PDS01'));
  assert.equal((await file(cleanId)).transfer,'chunks');
  await assert.rejects(actor(ids.owner,tx=>value(tx,"SELECT public.calibugan_portal_object_mode('live') AS value"),{aal:'aal1'}),code('42501'));
  assert.equal(await actor(ids.owner,tx=>value(tx,"SELECT public.calibugan_portal_object_mode('live') AS value"),{aal:'aal2'}),true);
  await pg.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('live',$1,'attorney','Invalid machine portal member')",[ids.gateway]);
  await assert.rejects(rpc(ids.gateway,'object_migrate_part',['a'.repeat(64),0]),code('42501'));
 });
});
