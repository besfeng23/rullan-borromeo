BEGIN;

-- Existing inline originals and release foreign keys are retained verbatim.
ALTER TABLE calibugan_portal.office_files ALTER COLUMN content DROP NOT NULL;
ALTER TABLE calibugan_portal.office_files ADD COLUMN byte_count integer;
ALTER TABLE calibugan_portal.office_files ADD COLUMN content_sha256 text;
ALTER TABLE calibugan_portal.office_files ADD CONSTRAINT office_file_storage CHECK (
 (content IS NOT NULL AND byte_count IS NULL AND content_sha256 IS NULL) OR
 (content IS NULL AND byte_count IS NOT NULL AND content_sha256 IS NOT NULL AND byte_count BETWEEN 1 AND 26214400 AND content_sha256 ~ '^[a-f0-9]{64}$'));

CREATE TABLE calibugan_portal.document_uploads (
 id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 160 AND name !~ '[[:cntrl:]/\\]'),
 mime text NOT NULL CHECK(mime IN ('application/pdf','image/png','image/jpeg')),
 expected_bytes integer NOT NULL CHECK(expected_bytes BETWEEN 1 AND 26214400),
 expected_sha256 text NOT NULL CHECK(expected_sha256 ~ '^[a-f0-9]{64}$'),
 state text NOT NULL DEFAULT 'uploading' CHECK(state IN ('uploading','complete','cancelled','expired')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '24 hours'),
 completed_at timestamptz, file_id uuid UNIQUE REFERENCES calibugan_portal.office_files(id),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id),
 CHECK((state='complete' AND file_id IS NOT NULL AND file_id=id AND completed_at IS NOT NULL) OR
       (state<>'complete' AND file_id IS NULL AND completed_at IS NULL))
);
CREATE TABLE calibugan_portal.document_parts (
 upload_id uuid NOT NULL REFERENCES calibugan_portal.document_uploads(id),
 part_index integer NOT NULL CHECK(part_index BETWEEN 0 AND 24),
 content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 1048576),
 sha256 text GENERATED ALWAYS AS (encode(sha256(content),'hex')) STORED,
 PRIMARY KEY(upload_id,part_index)
);
CREATE INDEX document_uploads_owner_state ON calibugan_portal.document_uploads(owner_id,state);
ALTER TABLE calibugan_portal.document_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.document_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.document_uploads,calibugan_portal.document_parts FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.document_uploads_enabled() RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$ SELECT true $$;

-- This helper is private: it never exposes another owner's consumption.
CREATE FUNCTION calibugan_portal.document_usage(target_owner uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT (SELECT coalesce(sum(coalesce(octet_length(content),byte_count)),0)
         FROM calibugan_portal.office_files WHERE target_owner IS NULL OR owner_id=target_owner) +
        (SELECT coalesce(sum(expected_bytes),0) FROM calibugan_portal.document_uploads
         WHERE state='uploading' AND (target_owner IS NULL OR owner_id=target_owner))
$$;

CREATE FUNCTION calibugan_portal.expire_document_uploads() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 -- Caller holds the common quota lock. Only expired, never-committed parts are removed.
 DELETE FROM calibugan_portal.document_parts p USING calibugan_portal.document_uploads u
 WHERE p.upload_id=u.id AND u.state='uploading' AND u.expires_at<=clock_timestamp();
 UPDATE calibugan_portal.document_uploads SET state='expired'
 WHERE state='uploading' AND expires_at<=clock_timestamp();
END $$;

CREATE FUNCTION calibugan_portal.document_upload_state(u calibugan_portal.document_uploads) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT jsonb_build_object('id',u.id,'state',u.state,'size',u.expected_bytes,'chunkSize',1048576,
   'received',coalesce((SELECT jsonb_agg(part_index ORDER BY part_index) FROM calibugan_portal.document_parts WHERE upload_id=u.id),'[]'::jsonb),
   'expiresAt',u.expires_at)
$$;

CREATE FUNCTION calibugan_portal.upload_begin(s text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE actor uuid:=auth.uid(); rid uuid; cid uuid; nm text; mt text; expected integer; checksum text;
 old calibugan_portal.document_uploads%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF NOT calibugan_portal.document_uploads_enabled() THEN RAISE EXCEPTION 'Uploads unavailable' USING ERRCODE='PDC07'; END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid upload' USING ERRCODE='22023'; END IF;
 rid:=(p->>'id')::uuid; cid:=(p->>'caseId')::uuid; nm:=btrim(p->>'name'); mt:=p->>'mime';
 expected:=(p->>'size')::integer; checksum:=p->>'sha256';
 IF rid IS NULL OR cid IS NULL OR NOT coalesce(expected BETWEEN 1 AND 26214400 AND checksum ~ '^[a-f0-9]{64}$' AND
    length(nm) BETWEEN 1 AND 160 AND nm !~ '[[:cntrl:]/\\]' AND
    ((mt='application/pdf' AND lower(nm) LIKE '%.pdf') OR (mt='image/png' AND lower(nm) LIKE '%.png') OR
     (mt='image/jpeg' AND (lower(nm) LIKE '%.jpg' OR lower(nm) LIKE '%.jpeg'))),false)
 THEN RAISE EXCEPTION 'Invalid upload metadata' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-document-budget',0));
 PERFORM 1 FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=actor AND stage='engaged' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
 PERFORM calibugan_portal.expire_document_uploads();
 SELECT * INTO old FROM calibugan_portal.document_uploads WHERE id=rid FOR UPDATE;
 IF FOUND THEN
   IF (old.scope,old.owner_id,old.case_id,old.name,old.mime,old.expected_bytes,old.expected_sha256)
      IS DISTINCT FROM (s,actor,cid,nm,mt,expected,checksum)
   THEN RAISE EXCEPTION 'Upload request already used' USING ERRCODE='23505'; END IF;
   IF old.state='expired' THEN RAISE EXCEPTION 'Upload expired' USING ERRCODE='PDC03'; END IF;
   IF old.state='cancelled' THEN RAISE EXCEPTION 'Upload cancelled' USING ERRCODE='PDC04'; END IF;
   RETURN calibugan_portal.document_upload_state(old);
 END IF;
 IF EXISTS(SELECT 1 FROM calibugan_portal.office_files WHERE id=rid) THEN RAISE EXCEPTION 'File reference already used' USING ERRCODE='23505'; END IF;
 IF calibugan_portal.document_usage(actor)+expected>104857600 THEN RAISE EXCEPTION 'Owner document quota' USING ERRCODE='PDC01'; END IF;
 IF calibugan_portal.document_usage(NULL)+expected>262144000 OR pg_database_size(current_database())>400000000
 THEN RAISE EXCEPTION 'Practice document quota' USING ERRCODE='PDC02'; END IF;
 INSERT INTO calibugan_portal.document_uploads(id,scope,owner_id,case_id,name,mime,expected_bytes,expected_sha256)
 VALUES(rid,s,actor,cid,nm,mt,expected,checksum) RETURNING * INTO old;
 RETURN calibugan_portal.document_upload_state(old);
END $$;

CREATE FUNCTION calibugan_portal.upload_part(s text,target uuid,idx integer,encoded text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u calibugan_portal.document_uploads%ROWTYPE; old bytea; payload bytea; expected integer;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF NOT calibugan_portal.document_uploads_enabled() THEN RAISE EXCEPTION 'Uploads unavailable' USING ERRCODE='PDC07'; END IF;
 IF NOT coalesce(idx BETWEEN 0 AND 24 AND length(encoded) BETWEEN 4 AND 1398104 AND length(encoded)%4=0 AND encoded ~ '^[A-Za-z0-9+/]+={0,2}$',false)
 THEN RAISE EXCEPTION 'Invalid document part' USING ERRCODE='22023'; END IF;
 payload:=decode(encoded,'base64');
 IF replace(encode(payload,'base64'),E'\n','')<>encoded THEN RAISE EXCEPTION 'Invalid document part' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-document-budget',0));
 SELECT * INTO u FROM calibugan_portal.document_uploads WHERE id=target AND scope=s AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='42501'; END IF;
 IF u.state='expired' OR (u.state='uploading' AND u.expires_at<=clock_timestamp()) THEN RAISE EXCEPTION 'Upload expired' USING ERRCODE='PDC03'; END IF;
 IF u.state='cancelled' THEN RAISE EXCEPTION 'Upload cancelled' USING ERRCODE='PDC04'; END IF;
 PERFORM 1 FROM calibugan_portal.office_cases WHERE id=u.case_id AND scope=s AND owner_id=auth.uid() AND stage='engaged' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
 expected:=least(1048576,u.expected_bytes-idx*1048576);
 IF expected<=0 OR octet_length(payload)<>expected THEN RAISE EXCEPTION 'Invalid document part size' USING ERRCODE='22023'; END IF;
 SELECT content INTO old FROM calibugan_portal.document_parts WHERE upload_id=target AND part_index=idx;
 IF FOUND THEN
   IF old<>payload THEN RAISE EXCEPTION 'Document part already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',target,'index',idx,'received',true);
 END IF;
 IF u.state<>'uploading' THEN RAISE EXCEPTION 'Upload already completed' USING ERRCODE='23505'; END IF;
 IF pg_database_size(current_database())+octet_length(payload)>400000000 THEN RAISE EXCEPTION 'Practice document quota' USING ERRCODE='PDC02'; END IF;
 INSERT INTO calibugan_portal.document_parts(upload_id,part_index,content) VALUES(target,idx,payload);
 RETURN jsonb_build_object('id',target,'index',idx,'received',true);
END $$;

CREATE FUNCTION calibugan_portal.upload_complete(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u calibugan_portal.document_uploads%ROWTYPE; count_parts integer; total bigint; actual_sha text; first_part bytea;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF NOT calibugan_portal.document_uploads_enabled() THEN RAISE EXCEPTION 'Uploads unavailable' USING ERRCODE='PDC07'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-document-budget',0));
 SELECT * INTO u FROM calibugan_portal.document_uploads WHERE id=target AND scope=s AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='42501'; END IF;
 IF u.state='complete' THEN RETURN jsonb_build_object('id',target,'state','complete'); END IF;
 IF u.state='expired' OR u.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Upload expired' USING ERRCODE='PDC03'; END IF;
 IF u.state='cancelled' THEN RAISE EXCEPTION 'Upload cancelled' USING ERRCODE='PDC04'; END IF;
 PERFORM 1 FROM calibugan_portal.office_cases WHERE id=u.case_id AND scope=s AND owner_id=auth.uid() AND stage='engaged' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
 SELECT count(*),coalesce(sum(octet_length(content)),0) INTO count_parts,total
 FROM calibugan_portal.document_parts WHERE upload_id=target;
 IF count_parts<>(u.expected_bytes+1048575)/1048576 OR total<>u.expected_bytes
 THEN RAISE EXCEPTION 'Incomplete upload' USING ERRCODE='PDC05'; END IF;
 SELECT encode(sha256(string_agg(content,''::bytea ORDER BY part_index)),'hex') INTO actual_sha
 FROM calibugan_portal.document_parts WHERE upload_id=target;
 SELECT content INTO first_part FROM calibugan_portal.document_parts WHERE upload_id=target AND part_index=0;
 IF actual_sha<>u.expected_sha256 OR NOT coalesce(
   (u.mime='application/pdf' AND substring(first_part from 1 for 5)=decode('255044462d','hex')) OR
   (u.mime='image/png' AND substring(first_part from 1 for 8)=decode('89504e470d0a1a0a','hex')) OR
   (u.mime='image/jpeg' AND substring(first_part from 1 for 3)=decode('ffd8ff','hex')),false)
 THEN RAISE EXCEPTION 'Document integrity mismatch' USING ERRCODE='PDC06'; END IF;
 INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content,byte_count,content_sha256)
 VALUES(target,s,u.owner_id,u.case_id,u.name,u.mime,NULL,u.expected_bytes,actual_sha);
 UPDATE calibugan_portal.document_uploads SET state='complete',file_id=target,completed_at=clock_timestamp() WHERE id=target;
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,u.owner_id,u.case_id,'file.add');
 RETURN jsonb_build_object('id',target,'state','complete');
END $$;

CREATE FUNCTION calibugan_portal.upload_cancel(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u calibugan_portal.document_uploads%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-document-budget',0));
 SELECT * INTO u FROM calibugan_portal.document_uploads WHERE id=target AND scope=s AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='42501'; END IF;
 IF u.state='complete' THEN RAISE EXCEPTION 'Completed originals cannot be cancelled' USING ERRCODE='23505'; END IF;
 DELETE FROM calibugan_portal.document_parts WHERE upload_id=target;
 UPDATE calibugan_portal.document_uploads SET state='cancelled' WHERE id=target;
 RETURN jsonb_build_object('id',target,'state','cancelled');
END $$;

CREATE FUNCTION calibugan_portal.file_descriptor(f calibugan_portal.office_files) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('name',f.name,'mime',f.mime,'transfer','chunks','size',f.byte_count,
   'sha256',f.content_sha256,'chunkSize',1048576,'parts',(f.byte_count+1048575)/1048576)
$$;

CREATE OR REPLACE FUNCTION calibugan_portal.file_read(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE f calibugan_portal.office_files%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO f FROM calibugan_portal.office_files WHERE id=target AND scope=s AND owner_id=auth.uid();
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF f.content IS NOT NULL THEN RETURN jsonb_build_object('name',f.name,'mime',f.mime,'base64',replace(encode(f.content,'base64'),E'\n','')); END IF;
 RETURN calibugan_portal.file_descriptor(f);
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.read_document(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE r calibugan_portal.releases%ROWTYPE; f calibugan_portal.office_files%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.can_receive(s,auth.uid()) THEN RETURN NULL; END IF;
 SELECT * INTO r FROM calibugan_portal.releases WHERE id=target AND scope=s AND recipient_id=auth.uid() AND revoked_at IS NULL AND kind='document';
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF r.file_id IS NULL THEN RETURN jsonb_build_object('name',r.title||'.txt','mime','text/plain','text',r.document_text); END IF;
 SELECT * INTO f FROM calibugan_portal.office_files WHERE id=r.file_id AND scope=s AND owner_id=r.author_id AND case_id=r.case_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF f.content IS NOT NULL THEN RETURN jsonb_build_object('name',f.name,'mime',f.mime,'base64',replace(encode(f.content,'base64'),E'\n','')); END IF;
 RETURN calibugan_portal.file_descriptor(f);
END $$;

CREATE FUNCTION calibugan_portal.file_part(s text,target uuid,idx integer,as_recipient boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE fid uuid; result jsonb;
BEGIN
 IF NOT coalesce(idx BETWEEN 0 AND 24,false) THEN RETURN NULL; END IF;
 IF as_recipient THEN
   IF NOT calibugan_portal.can_receive(s,auth.uid()) THEN RETURN NULL; END IF;
   SELECT r.file_id INTO fid FROM calibugan_portal.releases r JOIN calibugan_portal.office_files f
     ON f.id=r.file_id AND f.scope=r.scope AND f.owner_id=r.author_id AND f.case_id=r.case_id
   WHERE r.id=target AND r.scope=s AND r.recipient_id=auth.uid() AND r.revoked_at IS NULL AND r.kind='document' AND f.content IS NULL;
 ELSE
   IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
   SELECT id INTO fid FROM calibugan_portal.office_files WHERE id=target AND scope=s AND owner_id=auth.uid() AND content IS NULL;
 END IF;
 IF fid IS NULL THEN RETURN NULL; END IF;
 SELECT jsonb_build_object('index',p.part_index,'base64',replace(encode(p.content,'base64'),E'\n',''),'sha256',p.sha256,'bytes',octet_length(p.content))
 INTO result FROM calibugan_portal.document_parts p JOIN calibugan_portal.document_uploads u ON u.id=p.upload_id
 WHERE p.upload_id=fid AND p.part_index=idx AND u.state='complete' AND u.file_id=fid;
 RETURN result;
END $$;

-- Preserve legacy callers while placing every upload under the shared quota lock.
ALTER FUNCTION calibugan_portal.resource_change(text,text,jsonb) RENAME TO resource_change_inline;
CREATE FUNCTION calibugan_portal.resource_change(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE n bigint;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF op='file.add' THEN
   IF NOT coalesce(length(b->>'base64') BETWEEN 4 AND 2796204,false) THEN RAISE EXCEPTION 'Invalid file' USING ERRCODE='22023'; END IF;
   n:=octet_length(decode(b->>'base64','base64'));
   PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-document-budget',0));
   PERFORM calibugan_portal.expire_document_uploads();
   IF NOT EXISTS(SELECT 1 FROM calibugan_portal.office_files WHERE id=(b->>'id')::uuid) THEN
     IF calibugan_portal.document_usage(auth.uid())+n>104857600 THEN RAISE EXCEPTION 'Owner document quota' USING ERRCODE='PDC01'; END IF;
     IF calibugan_portal.document_usage(NULL)+n>262144000 OR pg_database_size(current_database())+n>400000000
     THEN RAISE EXCEPTION 'Practice document quota' USING ERRCODE='PDC02'; END IF;
   END IF;
 END IF;
 RETURN calibugan_portal.resource_change_inline(s,op,b);
END $$;

CREATE FUNCTION calibugan_portal.document_listing(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('files',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC) FROM
   (SELECT id,case_id,name,mime,coalesce(octet_length(content),byte_count) AS bytes,created_at FROM calibugan_portal.office_files
    WHERE scope=s AND owner_id=auth.uid() AND (target IS NULL OR case_id=target) ORDER BY created_at DESC LIMIT 500) f),'[]'::jsonb),
   'file_bytes',calibugan_portal.document_usage(auth.uid()),'file_limit',104857600,'file_max',26214400,
   'file_usage_scope','account','file_reserved_bytes',(SELECT coalesce(sum(expected_bytes),0) FROM calibugan_portal.document_uploads WHERE owner_id=auth.uid() AND state='uploading'));
END $$;
ALTER FUNCTION calibugan_portal.resources(text) RENAME TO resources_inline;
CREATE FUNCTION calibugan_portal.resources(s text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.resources_inline(s)||calibugan_portal.document_listing(s,NULL)
$$;
ALTER FUNCTION calibugan_portal.case_detail(text,uuid) RENAME TO case_detail_inline;
CREATE FUNCTION calibugan_portal.case_detail(s text,target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.case_detail_inline(s,target)||calibugan_portal.document_listing(s,target)
$$;

CREATE FUNCTION public.calibugan_portal_upload_begin(s text,p jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.upload_begin(s,p) $$;
CREATE FUNCTION public.calibugan_portal_upload_part(s text,upload_id uuid,part_index integer,chunk_base64 text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.upload_part(s,upload_id,part_index,chunk_base64) $$;
CREATE FUNCTION public.calibugan_portal_upload_complete(s text,upload_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.upload_complete(s,upload_id) $$;
CREATE FUNCTION public.calibugan_portal_upload_cancel(s text,upload_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.upload_cancel(s,upload_id) $$;
CREATE FUNCTION public.calibugan_portal_file_part(s text,target uuid,part_index integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.file_part(s,target,part_index,false) $$;
CREATE FUNCTION public.calibugan_portal_document_part(s text,release uuid,part_index integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.file_part(s,release,part_index,true) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_resource_action(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.resource_change(s,op,b) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_case_detail(s text,target uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.case_detail(s,target) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_office(s text) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.office_data(s)||calibugan_portal.resources(s) $$;

REVOKE ALL ON FUNCTION calibugan_portal.resource_change_inline(text,text,jsonb),calibugan_portal.resources_inline(text),calibugan_portal.case_detail_inline(text,uuid),calibugan_portal.document_uploads_enabled(),calibugan_portal.document_usage(uuid),calibugan_portal.expire_document_uploads(),calibugan_portal.document_upload_state(calibugan_portal.document_uploads),calibugan_portal.file_descriptor(calibugan_portal.office_files),calibugan_portal.document_listing(text,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION calibugan_portal.upload_begin(text,jsonb),calibugan_portal.upload_part(text,uuid,integer,text),calibugan_portal.upload_complete(text,uuid),calibugan_portal.upload_cancel(text,uuid),calibugan_portal.file_part(text,uuid,integer,boolean),calibugan_portal.resource_change(text,text,jsonb),calibugan_portal.resources(text),calibugan_portal.case_detail(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.upload_begin(text,jsonb),calibugan_portal.upload_part(text,uuid,integer,text),calibugan_portal.upload_complete(text,uuid),calibugan_portal.upload_cancel(text,uuid),calibugan_portal.file_part(text,uuid,integer,boolean),calibugan_portal.resource_change(text,text,jsonb),calibugan_portal.resources(text),calibugan_portal.case_detail(text,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.calibugan_portal_upload_begin(text,jsonb),public.calibugan_portal_upload_part(text,uuid,integer,text),public.calibugan_portal_upload_complete(text,uuid),public.calibugan_portal_upload_cancel(text,uuid),public.calibugan_portal_file_part(text,uuid,integer),public.calibugan_portal_document_part(text,uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_upload_begin(text,jsonb),public.calibugan_portal_upload_part(text,uuid,integer,text),public.calibugan_portal_upload_complete(text,uuid),public.calibugan_portal_upload_cancel(text,uuid),public.calibugan_portal_file_part(text,uuid,integer),public.calibugan_portal_document_part(text,uuid,integer) TO authenticated;
COMMIT;
