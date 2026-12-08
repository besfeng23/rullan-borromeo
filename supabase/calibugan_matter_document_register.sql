BEGIN;
CREATE TABLE calibugan_portal.office_files (
 id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 160 AND name !~ '[[:cntrl:]/\\]'),
 mime text NOT NULL CHECK(mime IN ('application/pdf','image/png','image/jpeg')),
 content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 2097152),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(scope,owner_id,id), UNIQUE(scope,owner_id,case_id,id),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE TABLE calibugan_portal.office_google_refs (
 id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
 url text NOT NULL CHECK(length(url)<=1600 AND url ~ '^https://(docs\.google\.com/(document|spreadsheets|presentation)/d/[A-Za-z0-9_-]{10,180}/edit|drive\.google\.com/(file/d/[A-Za-z0-9_-]{10,180}/view|drive/folders/[A-Za-z0-9_-]{10,180}))(\?resourcekey=[A-Za-z0-9_-]{1,200})?$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(scope,owner_id,case_id,url),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE INDEX office_files_matter ON calibugan_portal.office_files(scope,owner_id,case_id,created_at DESC);
CREATE INDEX office_google_refs_matter ON calibugan_portal.office_google_refs(scope,owner_id,case_id,created_at DESC);
ALTER TABLE calibugan_portal.office_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.office_google_refs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.office_files,calibugan_portal.office_google_refs FROM PUBLIC,anon,authenticated;
ALTER TABLE calibugan_portal.releases ADD COLUMN file_id uuid;
ALTER TABLE calibugan_portal.releases ADD FOREIGN KEY(scope,author_id,case_id,file_id)
 REFERENCES calibugan_portal.office_files(scope,owner_id,case_id,id);
ALTER TABLE calibugan_portal.releases DROP CONSTRAINT releases_check2;
ALTER TABLE calibugan_portal.releases ADD CONSTRAINT release_document_snapshot CHECK (
 (kind='document' AND num_nonnulls(document_text,file_id)=1) OR
 (kind<>'document' AND document_text IS NULL AND file_id IS NULL));
ALTER TABLE calibugan_portal.releases ADD CONSTRAINT release_file_matter CHECK(file_id IS NULL OR case_id IS NOT NULL);

CREATE FUNCTION calibugan_portal.resources(s text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid();
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'files',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM
 (SELECT id,case_id,name,mime,octet_length(content) AS bytes,created_at FROM calibugan_portal.office_files
 WHERE scope=s AND owner_id=u ORDER BY created_at DESC LIMIT 500)x),'[]'::jsonb),
 'links',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM
 (SELECT id,case_id,title,url,created_at FROM calibugan_portal.office_google_refs
 WHERE scope=s AND owner_id=u ORDER BY created_at DESC LIMIT 500)x),'[]'::jsonb),
 'activity',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM
 (SELECT case_id,event,reason,created_at FROM calibugan_portal.office_events WHERE scope=s AND owner_id=u ORDER BY id DESC LIMIT 500)x),'[]'::jsonb),
 'file_bytes',(SELECT coalesce(sum(octet_length(content)),0) FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u),
 'file_limit',20971520);
END $$;

CREATE FUNCTION calibugan_portal.resource_change(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); cid uuid; rid uuid; c calibugan_portal.office_cases%ROWTYPE;
 f calibugan_portal.office_files%ROWTYPE; g calibugan_portal.office_google_refs%ROWTYPE;
 bytes bytea; nm text; mt text; url_value text; title_value text; used bigint;
BEGIN
 IF NOT calibugan_portal.can_author(s) OR jsonb_typeof(b) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 cid:=(b->>'caseId')::uuid; rid:=(b->>'id')::uuid;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
 IF NOT FOUND OR c.stage<>'engaged' THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
 IF op='file.add' THEN
  nm:=btrim(b->>'name'); mt:=b->>'mime';
  IF coalesce(length(b->>'base64'),0) NOT BETWEEN 4 AND 2796204 OR (b->>'base64') !~ '^[A-Za-z0-9+/]+={0,2}$' THEN RAISE EXCEPTION 'Invalid file data' USING ERRCODE='22023'; END IF;
  bytes:=decode(b->>'base64','base64');
  IF NOT coalesce(octet_length(bytes) BETWEEN 1 AND 2097152 AND
    ((mt='application/pdf' AND lower(nm) LIKE '%.pdf' AND substring(bytes from 1 for 5)=decode('255044462d','hex')) OR
     (mt='image/png' AND lower(nm) LIKE '%.png' AND substring(bytes from 1 for 8)=decode('89504e470d0a1a0a','hex')) OR
     (mt='image/jpeg' AND (lower(nm) LIKE '%.jpg' OR lower(nm) LIKE '%.jpeg') AND substring(bytes from 1 for 3)=decode('ffd8ff','hex'))),false)
  THEN RAISE EXCEPTION 'Only PDF, PNG and JPEG documents up to 2 MiB are accepted' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-file-quota:'||s||u::text,0));
  SELECT * INTO f FROM calibugan_portal.office_files WHERE id=rid;
  IF FOUND THEN
   IF (f.scope,f.owner_id,f.case_id,f.name,f.mime,f.content) IS DISTINCT FROM (s,u,cid,nm,mt,bytes) THEN RAISE EXCEPTION 'Upload request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  SELECT coalesce(sum(octet_length(content)),0) INTO used FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u;
  IF used+octet_length(bytes)>20971520 THEN RAISE EXCEPTION 'File quota reached' USING ERRCODE='22023'; END IF;
  INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content) VALUES(rid,s,u,cid,nm,mt,bytes);
 ELSIF op='google.add' THEN
  url_value:=b->>'url'; title_value:=btrim(b->>'title');
  SELECT * INTO g FROM calibugan_portal.office_google_refs WHERE id=rid;
  IF FOUND THEN
   IF (g.scope,g.owner_id,g.case_id,g.title,g.url) IS DISTINCT FROM (s,u,cid,title_value,url_value) THEN RAISE EXCEPTION 'Reference request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  INSERT INTO calibugan_portal.office_google_refs(id,scope,owner_id,case_id,title,url) VALUES(rid,s,u,cid,title_value,url_value);
 ELSIF op='google.remove' THEN
  DELETE FROM calibugan_portal.office_google_refs WHERE id=rid AND scope=s AND owner_id=u AND case_id=cid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reference unavailable' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Unknown resource action' USING ERRCODE='22023'; END IF;
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,u,cid,op);
 RETURN jsonb_build_object('id',rid);
END $$;
CREATE FUNCTION calibugan_portal.file_read(s text, target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('name',name,'mime',mime,'base64',replace(encode(content,'base64'),E'\n',''))
 FROM calibugan_portal.office_files WHERE id=target AND scope=s AND owner_id=auth.uid());
END $$;
CREATE FUNCTION calibugan_portal.publish_file(s text,target uuid,heading text,message text,cid uuid,fid uuid,confirmed boolean,request uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); c calibugan_portal.office_cases%ROWTYPE; old calibugan_portal.releases%ROWTYPE; result uuid;
BEGIN
 IF confirmed IS DISTINCT FROM true OR request IS NULL OR NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.can_receive(s,target) THEN RAISE EXCEPTION 'Explicit approval and authorized recipient required' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
 IF NOT FOUND OR c.stage<>'engaged' OR c.recipient_id IS DISTINCT FROM target OR NOT EXISTS(
 SELECT 1 FROM calibugan_portal.office_files WHERE id=fid AND scope=s AND owner_id=u AND case_id=cid) THEN RAISE EXCEPTION 'Matching engaged matter, recipient and document required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s||u::text||request::text,0));
 SELECT * INTO old FROM calibugan_portal.releases WHERE scope=s AND author_id=u AND request_id=request;
 IF FOUND THEN
  IF (old.recipient_id,old.kind,old.matter_label,old.title,old.body,old.case_id,old.file_id) IS DISTINCT FROM (target,'document'::text,c.title,heading,message,cid,fid) THEN RAISE EXCEPTION 'Release request already used' USING ERRCODE='23505'; END IF;
  RETURN old.id;
 END IF;
 INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,case_id,file_id,request_id)
 VALUES(s,u,target,'document',c.title,heading,message,cid,fid,request) RETURNING id INTO result;
 RETURN result;
END $$;
CREATE FUNCTION calibugan_portal.read_document(s text, target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE r calibugan_portal.releases%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.can_receive(s,auth.uid()) THEN RETURN NULL; END IF;
 SELECT * INTO r FROM calibugan_portal.releases WHERE id=target AND scope=s AND recipient_id=auth.uid() AND revoked_at IS NULL AND kind='document';
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF r.file_id IS NULL THEN RETURN jsonb_build_object('name',r.title||'.txt','mime','text/plain','text',r.document_text); END IF;
 RETURN (SELECT jsonb_build_object('name',name,'mime',mime,'base64',replace(encode(content,'base64'),E'\n',''))
 FROM calibugan_portal.office_files WHERE id=r.file_id AND scope=s AND owner_id=r.author_id AND case_id=r.case_id);
END $$;

REVOKE ALL ON FUNCTION calibugan_portal.resources(text),calibugan_portal.resource_change(text,text,jsonb),calibugan_portal.file_read(text,uuid),calibugan_portal.publish_file(text,uuid,text,text,uuid,uuid,boolean,uuid),calibugan_portal.read_document(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.resources(text),calibugan_portal.resource_change(text,text,jsonb),calibugan_portal.file_read(text,uuid),calibugan_portal.publish_file(text,uuid,text,text,uuid,uuid,boolean,uuid),calibugan_portal.read_document(text,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.calibugan_portal_office(s text) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.office_data(s)||calibugan_portal.resources(s) $$;
CREATE FUNCTION public.calibugan_portal_resource_action(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.resource_change(s,op,b) $$;
CREATE FUNCTION public.calibugan_portal_file(s text,target uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.file_read(s,target) $$;
CREATE FUNCTION public.calibugan_portal_publish_file(s text,target uuid,heading text,message text,case_id uuid,file_id uuid,confirmed boolean,request_id uuid) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.publish_file(s,target,heading,message,case_id,file_id,confirmed,request_id) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_document(s text,release uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.read_document(s,release) $$;
REVOKE ALL ON FUNCTION public.calibugan_portal_resource_action(text,text,jsonb),public.calibugan_portal_file(text,uuid),public.calibugan_portal_publish_file(text,uuid,text,text,uuid,uuid,boolean,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_resource_action(text,text,jsonb),public.calibugan_portal_file(text,uuid),public.calibugan_portal_publish_file(text,uuid,text,text,uuid,uuid,boolean,uuid) TO authenticated;
COMMIT;