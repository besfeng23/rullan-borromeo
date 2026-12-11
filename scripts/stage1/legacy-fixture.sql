-- All names, original documents and source records in this rehearsal are fictional.
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('00000000-0000-4000-8000-000000000001','lawyer@example.test',now()),
 ('00000000-0000-4000-8000-000000000002','recipient@example.test',now()),
 ('00000000-0000-4000-8000-000000000003','other@example.test',now());
INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name)
 SELECT 'live',id,CASE WHEN email='recipient@example.test' THEN 'client' ELSE 'attorney' END,
 split_part(email,'@',1) FROM auth.users;
INSERT INTO auth.mfa_factors(id,user_id,factor_type,status)
 SELECT gen_random_uuid(),id,'totp','verified' FROM auth.users;
INSERT INTO auth.sessions(id,user_id,aal,factor_id,not_after)
 SELECT gen_random_uuid(),user_id,'aal2',id,now()+interval '1 hour' FROM auth.mfa_factors;
INSERT INTO calibugan_portal.office_cases(
 id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage)
 VALUES ('00000000-0000-4000-8000-000000000011','live',
 '00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',
 'OLD-1','Pre-existing matter','General','Sample matter party','Private summary','engaged');
INSERT INTO calibugan_portal.office_work(id,scope,owner_id,case_id,kind,label,source,state)
 SELECT gen_random_uuid(),scope,owner_id,id,'task','Review historical packet','Internal','open'
 FROM calibugan_portal.office_cases;
INSERT INTO calibugan_portal.office_entries(id,scope,owner_id,case_id,kind,title,body)
 SELECT gen_random_uuid(),scope,owner_id,id,'note','Private note','Withhold from recipients'
 FROM calibugan_portal.office_cases;
INSERT INTO calibugan_portal.office_google_refs(id,scope,owner_id,case_id,title,url)
 SELECT gen_random_uuid(),scope,owner_id,id,'Tracker reference','https://docs.google.com/spreadsheets/d/FictionalTracker01/edit'
 FROM calibugan_portal.office_cases;
INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content)
 SELECT '00000000-0000-4000-8000-000000000021',scope,owner_id,id,'original.pdf','application/pdf',
 convert_to('%PDF-1.4 legacy inline original','UTF8') FROM calibugan_portal.office_cases;
INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,byte_count,content_sha256)
 SELECT '00000000-0000-4000-8000-000000000022',scope,owner_id,id,'chunked.pdf','application/pdf',
 octet_length(bytes),encode(sha256(bytes),'hex') FROM calibugan_portal.office_cases,
 (SELECT convert_to('%PDF-1.4 legacy chunked original','UTF8') AS bytes) sample;
INSERT INTO calibugan_portal.document_uploads(id,scope,owner_id,case_id,name,mime,expected_bytes,expected_sha256,state,completed_at,file_id)
 SELECT id,scope,owner_id,case_id,name,mime,byte_count,content_sha256,'complete',now(),id
 FROM calibugan_portal.office_files WHERE byte_count IS NOT NULL;
INSERT INTO calibugan_portal.document_parts(upload_id,part_index,content)
 VALUES ('00000000-0000-4000-8000-000000000022',0,convert_to('%PDF-1.4 legacy chunked original','UTF8'));
INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,case_id,file_id)
 SELECT c.scope,c.owner_id,c.recipient_id,'document',c.title,f.name,'Explicitly approved historical file',c.id,f.id
 FROM calibugan_portal.office_cases c JOIN calibugan_portal.office_files f ON f.case_id=c.id;
INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,case_id,document_text)
 SELECT scope,owner_id,recipient_id,'document',title,'Approved text','Summary',id,'Approved one-page publication'
 FROM calibugan_portal.office_cases;
INSERT INTO calibugan_portal.client_invitations(scope,issuer_id,case_id,email,verifier,request_id)
 SELECT scope,owner_id,id,'invited@example.test',repeat('a',64),gen_random_uuid()
 FROM calibugan_portal.office_cases;
INSERT INTO calibugan_portal.discovery_invites(owner_id,created_by,label,token_hash,expires_at)
 SELECT id,id,'Historical discovery',repeat('b',64),now()+interval '1 day' FROM auth.users WHERE email='lawyer@example.test';
INSERT INTO calibugan_portal.discovery_answers(invite_id,answers)
 SELECT id,'{"1":"historical answer"}'::jsonb FROM calibugan_portal.discovery_invites;
