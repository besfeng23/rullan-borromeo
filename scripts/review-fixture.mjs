// In-memory SQL fixture only. No provider credentials, hosted connections or real people.
import { PGlite } from '@electric-sql/pglite';
import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const beforeObjects = [
  'portal_schema','portal_enrollment_gate','persistent_office_and_release_gate',
  'intake_recipient_enrollment','matter_document_register','authorized_case_search',
  'scoped_matter_detail','password_only_account_gate','explicit_live_client_access',
  'chunked_private_documents','matter_recovery_export','client_onboarding',
  'public_inquiries','required_authenticator',
];
const afterLegacy = [
  'private_object_documents','document_scan_worker','private_document_capacity',
  'matter_team','matter_research','matter_review','review_recovery',
];
// A real single-page text PDF so the same bytes can be inspected in browser tests.
export function sampleOrder(passage) {
  const lines=passage.split(/(?<=\.) (?=Counsel shall)/);
  const stream = 'BT /F1 11 Tf 48 750 Td (Fictional order - RTC-2025-102) Tj '+lines.map(line=>'0 -24 Td ('+line+') Tj').join(" ")+' ET\n';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream',
  ];
  let body='%PDF-1.5\n', xref='xref\n0 6\n0000000000 65535 f \n';
  for(const [i,obj] of objects.entries()){
    xref+=String(body.length).padStart(10,'0')+' 00000 n \n';
    body+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';
  }
  return Buffer.from(body+xref+'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'+body.length+'\n%%EOF\n');
}
export async function createReviewFixture({scope='live',legacySessions=false}={}) {
  const pg=new PGlite();
  const owner=randomUUID(),client=randomUUID(),other=randomUUID(),caseId=randomUUID();
  const fileId=randomUUID(),workId=randomUUID(),taskId=randomUUID(),draftId=randomUUID();
  const passage='The hearing previously set for January 14, 2027 is hereby RESET to January 28, 2027.';
  const bytes=sampleOrder(passage),fileHash=createHash('sha256').update(bytes).digest('hex');
  const sessionIds=new Map([owner,client,other].map(id=>[id,randomUUID()]));
  const as=(id,sql,params=[],aal='aal2')=>pg.transaction(async tx=>{
    const role=id?'authenticated':'anon';
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:id,session_id:sessionIds.get(id),role,aal,is_anonymous:false})]);
    await tx.exec(id?'SET LOCAL ROLE authenticated':'SET LOCAL ROLE anon');
    const {rows}=await tx.query(sql,params);
    return rows.length?Object.values(rows[0])[0]:undefined;
  });
  const migrate=async names=>{
    for(const name of names){
      const sql=await readFile(new URL('../supabase/calibugan_'+name+'.sql',import.meta.url),'utf8');
      try {await pg.exec(sql);} catch(error){throw new Error('Migration '+name+' failed: '+error.message,{cause:error});}
    }
  };
  try{
    await pg.exec(`
      CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
      CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id),factor_type text,status text);
      CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,aal text,factor_id uuid,not_after timestamptz);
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
    `);
    await migrate(beforeObjects);
    for(const [name,id] of Object.entries({owner,client,other})){
      const role=name==='client'?'client':scope==='review'?'review_operator':'attorney';
      await pg.query('INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[id,name+'@example.test']);
      await pg.query("INSERT INTO auth.mfa_factors(id,user_id,factor_type,status) VALUES(gen_random_uuid(),$1,'totp','verified')",[id]);
      await pg.query('INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES($1,$2,$3,$4)',[scope,id,role,'Fictional '+name]);
      await pg.query("INSERT INTO auth.sessions SELECT $1,user_id,'aal2',id,NULL FROM auth.mfa_factors WHERE user_id=$2",[sessionIds.get(id),id]);
    }
    const act=(op,payload)=>as(owner,'SELECT public.calibugan_portal_office_action($1,$2,$3)',[scope,op,payload]);
    await act('case.create',{id:caseId,recipient:client,reference:'RTC-2025-102',title:'Estate of Cruz',category:'Estate settlement',parties:'Fictional parties only',summary:'The initial hearing is scheduled for January 14, 2027.'});
    await act('case.transition',{caseId,expected:'pending_conflict',stage:'conflict_cleared',reason:'Synthetic conflict review.'});
    await act('case.transition',{caseId,expected:'conflict_cleared',stage:'engaged',reason:'Synthetic engagement.'});
    await act('work.create',{caseId,id:workId,kind:'hearing',label:'Initial hearing',source:'Prior scheduling order, page 1',due:'2027-01-14'});
    await act('work.transition',{caseId,id:workId,expected:'proposed',state:'confirmed',reason:'Checked the original order.'});
    await act('work.create',{caseId,id:taskId,kind:'task',label:'Prepare exhibits',source:'For the hearing on 14 January 2027.',due:'2027-01-11'});
    await act('entry.add',{caseId,id:draftId,kind:'draft',title:'Notice of appearance',body:'Counsel will appear at the hearing on January 14, 2027.'});
    await as(owner,"SELECT public.calibugan_portal_resource_action($1,'file.add',$2)",[scope,{caseId,id:fileId,name:'Order-RTC-2025-102.pdf',mime:'application/pdf',base64:bytes.toString('base64')}]);
    await migrate(afterLegacy);
    if(!legacySessions)await migrate(['current_sessions','document_sessions']);
    return {pg,sessionIds,owner,client,other,caseId,fileId,fileHash,workId,taskId,draftId,as,scope,passage,bytes};
  }catch(error){await pg.close();throw error;}
}
