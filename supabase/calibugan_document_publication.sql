-- Apply after matter_access, private_object_documents, scan_worker, capacity and document_sessions.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Keep all pre-cutover bytes and release identifiers. Guard the storage boundary
-- at the table as well as the public RPC so alternate historical entry points,
-- background jobs and a paused gateway cannot re-enable database-byte writes.
CREATE FUNCTION calibugan_portal.deny_new_document_bytes() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'Private Storage is required for new document content' USING ERRCODE='PDS07';
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.deny_new_document_bytes() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER deny_inline_document BEFORE INSERT OR UPDATE OF content ON calibugan_portal.office_files
 FOR EACH ROW WHEN (NEW.content IS NOT NULL) EXECUTE FUNCTION calibugan_portal.deny_new_document_bytes();
CREATE TRIGGER deny_database_parts BEFORE INSERT OR UPDATE ON calibugan_portal.document_parts
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.deny_new_document_bytes();
CREATE TRIGGER deny_new_text_snapshots BEFORE INSERT OR UPDATE OF document_text ON calibugan_portal.releases
 FOR EACH ROW WHEN (NEW.document_text IS NOT NULL) EXECUTE FUNCTION calibugan_portal.deny_new_document_bytes();
REVOKE SELECT ON calibugan_portal.releases FROM authenticated;
GRANT SELECT(id,scope,author_id,recipient_id,kind,matter_label,title,body,release_date,fee_centavos,
 approved_at,revoked_at,case_id,work_id,request_id,file_id) ON calibugan_portal.releases TO authenticated;

CREATE TABLE calibugan_portal.document_snapshots (
 release_id uuid PRIMARY KEY REFERENCES calibugan_portal.releases(id),
 file_id uuid NOT NULL REFERENCES calibugan_portal.office_files(id),
 source_kind text NOT NULL CHECK(source_kind IN ('uploaded_pdf','approved_text')),
 source_revision_sha256 text NOT NULL CHECK(source_revision_sha256 ~ '^[0-9a-f]{64}$'),
 content_sha256 text NOT NULL CHECK(content_sha256 ~ '^[0-9a-f]{64}$'),
 approved_by uuid NOT NULL REFERENCES auth.users(id),
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE calibugan_portal.document_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.document_snapshots FROM PUBLIC,anon,authenticated;
CREATE TRIGGER immutable_document_snapshot BEFORE UPDATE OR DELETE ON calibugan_portal.document_snapshots
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_immutable();
CREATE TABLE calibugan_portal.document_access_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 scope text NOT NULL, actor_id uuid NOT NULL, release_id uuid REFERENCES calibugan_portal.releases(id),
 file_id uuid REFERENCES calibugan_portal.office_files(id), event text NOT NULL CHECK(event IN ('document.view','document.download')),
 part_index integer, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE calibugan_portal.document_access_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.document_access_events FROM PUBLIC,anon,authenticated;
CREATE TRIGGER immutable_document_access BEFORE UPDATE OR DELETE ON calibugan_portal.document_access_events
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_immutable();

CREATE FUNCTION calibugan_portal.recipient_release(s text,target uuid) RETURNS calibugan_portal.releases
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT r FROM calibugan_portal.releases r WHERE r.id=target AND r.scope=s AND r.recipient_id=auth.uid()
 AND r.revoked_at IS NULL AND calibugan_portal.can_receive(s,auth.uid())
 AND (r.case_id IS NULL OR calibugan_portal.matter_client(s,r.case_id,auth.uid()))
$$;
REVOKE ALL ON FUNCTION calibugan_portal.recipient_release(text,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION calibugan_portal.document_client(s text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'matterLabel',r.matter_label,'title',r.title,
  'body',r.body,'date',r.release_date,'created_at',r.approved_at,'rows',CASE WHEN r.kind='fee' THEN
  jsonb_build_array(jsonb_build_object('category',r.title,'centavos',r.fee_centavos,'state','approved')) ELSE '[]'::jsonb END)
  || CASE WHEN r.file_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('availability',calibugan_portal.document_availability(r.file_id),
  'can_download',calibugan_portal.document_available(r.file_id)) END ORDER BY r.approved_at DESC),'[]'::jsonb)
 FROM calibugan_portal.releases r WHERE r.scope=s AND r.recipient_id=auth.uid() AND r.revoked_at IS NULL
 AND calibugan_portal.can_receive(s,auth.uid())
 AND (r.case_id IS NULL OR calibugan_portal.matter_client(s,r.case_id,auth.uid()))
$$;

-- Only the private gateway can attest to the text it actually rendered.
CREATE TABLE calibugan_portal.document_text_origins (
 file_id uuid PRIMARY KEY REFERENCES calibugan_portal.document_originals(file_id),
 content_sha256 text NOT NULL CHECK(content_sha256 ~ '^[0-9a-f]{64}$'),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[0-9a-f]{64}$')
);
ALTER TABLE calibugan_portal.document_text_origins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.document_text_origins FROM PUBLIC,anon,authenticated;
CREATE TRIGGER immutable_text_origin BEFORE UPDATE OR DELETE ON calibugan_portal.document_text_origins
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_immutable();
CREATE FUNCTION calibugan_portal.attest_text_origin(fid uuid,digest text,source_revision text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_document_machine('gateway') OR NOT EXISTS(
  SELECT 1 FROM calibugan_portal.document_originals WHERE file_id=fid AND sha256=digest AND mime='application/pdf')
 THEN RAISE EXCEPTION 'Private rendering attestation required' USING ERRCODE='42501'; END IF;
 INSERT INTO calibugan_portal.document_text_origins(file_id,content_sha256,source_sha256) VALUES(fid,digest,source_revision)
 ON CONFLICT(file_id) DO NOTHING;
 RETURN EXISTS(SELECT 1 FROM calibugan_portal.document_text_origins a WHERE a.file_id=fid AND a.content_sha256=digest AND a.source_sha256=source_revision);
END $$;
CREATE FUNCTION public.calibugan_portal_attest_text_origin(fid uuid,digest text,source_revision text) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.attest_text_origin(fid,digest,source_revision) $$;
REVOKE ALL ON FUNCTION calibugan_portal.attest_text_origin(uuid,text,text),public.calibugan_portal_attest_text_origin(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.attest_text_origin(uuid,text,text),public.calibugan_portal_attest_text_origin(uuid,text,text) TO authenticated;

CREATE FUNCTION calibugan_portal.publish_snapshot(s text,target uuid,heading text,message text,cid uuid,fid uuid,
 confirmed boolean,request uuid,source_kind text,source_revision text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c calibugan_portal.office_cases%ROWTYPE; previous calibugan_portal.releases%ROWTYPE;
 snap calibugan_portal.document_snapshots%ROWTYPE; f calibugan_portal.office_files%ROWTYPE;
 digest text; result uuid;
BEGIN
 IF confirmed IS DISTINCT FROM true OR request IS NULL OR source_kind IS NULL OR
    source_kind NOT IN ('approved_text','uploaded_pdf') OR
    (source_kind='approved_text' AND NOT coalesce(source_revision ~ '^[0-9a-f]{64}$',false)) THEN
    RAISE EXCEPTION 'Explicit snapshot approval and revision required' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND stage='engaged' FOR UPDATE;
 IF NOT FOUND OR NOT coalesce(calibugan_portal.matter_staff_role(s,cid) IN ('owner','lawyer'),false)
 OR NOT coalesce(calibugan_portal.matter_client(s,cid,target),false) THEN
   RAISE EXCEPTION 'Assigned lawyer and active matter recipient required' USING ERRCODE='42501'; END IF;
 SELECT * INTO f FROM calibugan_portal.office_files WHERE id=fid AND case_id=cid AND scope=s AND owner_id=c.owner_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matching matter file required' USING ERRCODE='42501'; END IF;
 IF f.mime <> 'application/pdf' THEN RAISE EXCEPTION 'Upload the approved PDF snapshot of this original' USING ERRCODE='PDS09'; END IF;
 IF NOT EXISTS(SELECT 1 FROM calibugan_portal.document_originals WHERE file_id=fid) THEN
   RAISE EXCEPTION 'Prepare private copy of retained original' USING ERRCODE='PDS10'; END IF;
 IF NOT calibugan_portal.document_scan_current(fid) THEN RAISE EXCEPTION 'A cleared private PDF is required' USING ERRCODE='PDS01'; END IF;
 SELECT sha256 INTO digest FROM calibugan_portal.document_originals WHERE file_id=fid;
 IF source_kind='uploaded_pdf' THEN source_revision:=digest;
 ELSIF NOT EXISTS(SELECT 1 FROM calibugan_portal.document_text_origins a WHERE a.file_id=fid AND a.content_sha256=digest AND a.source_sha256=source_revision)
 THEN RAISE EXCEPTION 'Missing verified source revision' USING ERRCODE='42501'; END IF;
 SELECT * INTO previous FROM calibugan_portal.releases WHERE scope=s AND author_id=c.owner_id AND request_id=request;
 IF FOUND THEN
  SELECT * INTO snap FROM calibugan_portal.document_snapshots WHERE release_id=previous.id;
  IF NOT FOUND OR previous.revoked_at IS NOT NULL OR (previous.recipient_id,previous.case_id,previous.file_id,previous.title,previous.body,
   snap.approved_by,snap.source_kind,snap.source_revision_sha256,snap.content_sha256)
   IS DISTINCT FROM (target,cid,fid,heading,message,auth.uid(),source_kind,source_revision,digest) THEN
   RAISE EXCEPTION 'Approval request already used' USING ERRCODE='23505'; END IF;
  RETURN previous.id;
 END IF;
 INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,case_id,file_id,request_id)
 VALUES(s,c.owner_id,target,'document',c.title,heading,message,cid,fid,request) RETURNING id INTO result;
 INSERT INTO calibugan_portal.document_snapshots(release_id,file_id,source_kind,source_revision_sha256,content_sha256,approved_by)
 VALUES(result,fid,source_kind,source_revision,digest,auth.uid());
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION calibugan_portal.publish_file(s text,target uuid,heading text,message text,cid uuid,fid uuid,confirmed boolean,request uuid) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.publish_snapshot(s,target,heading,message,cid,fid,confirmed,request,'uploaded_pdf',NULL)
$$;
CREATE FUNCTION public.calibugan_portal_publish_text_snapshot(s text,target uuid,heading text,message text,case_id uuid,file_id uuid,
 confirmed boolean,request_id uuid,source_sha256 text) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.publish_snapshot(s,target,heading,message,case_id,file_id,confirmed,request_id,'approved_text',source_sha256)
$$;
REVOKE ALL ON FUNCTION calibugan_portal.publish_snapshot(text,uuid,text,text,uuid,uuid,boolean,uuid,text,text),
 public.calibugan_portal_publish_text_snapshot(text,uuid,text,text,uuid,uuid,boolean,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION calibugan_portal.publish_snapshot(text,uuid,text,text,uuid,uuid,boolean,uuid,text,text),
 public.calibugan_portal_publish_text_snapshot(text,uuid,text,text,uuid,uuid,boolean,uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION calibugan_portal.file_read(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f calibugan_portal.office_files%ROWTYPE;
BEGIN
 SELECT * INTO f FROM calibugan_portal.office_files WHERE id=target AND scope=s AND
   calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer');
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT calibugan_portal.document_available(f.id) THEN RAISE EXCEPTION 'Scan unavailable' USING ERRCODE='PDS01'; END IF;
 INSERT INTO calibugan_portal.document_access_events(scope,actor_id,file_id,event) VALUES(s,auth.uid(),f.id,'document.view');
 RETURN calibugan_portal.file_descriptor(f);
END $$;
CREATE OR REPLACE FUNCTION calibugan_portal.read_document(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r calibugan_portal.releases%ROWTYPE; f calibugan_portal.office_files%ROWTYPE;
BEGIN
 r:=calibugan_portal.recipient_release(s,target);
 IF r.id IS NULL OR r.kind<>'document' THEN RETURN NULL; END IF;
 IF r.file_id IS NULL THEN
  INSERT INTO calibugan_portal.document_access_events(scope,actor_id,release_id,event) VALUES(s,auth.uid(),r.id,'document.download');
  RETURN jsonb_build_object('name',r.title||'.txt','mime','text/plain','text',r.document_text);
 END IF;
 SELECT * INTO f FROM calibugan_portal.office_files WHERE id=r.file_id AND case_id=r.case_id AND scope=s AND owner_id=r.author_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT calibugan_portal.document_available(f.id) THEN RAISE EXCEPTION 'Scan unavailable' USING ERRCODE='PDS01'; END IF;
 INSERT INTO calibugan_portal.document_access_events(scope,actor_id,release_id,file_id,event)
 VALUES(s,auth.uid(),r.id,f.id,'document.view');
 RETURN calibugan_portal.file_descriptor(f);
END $$;
CREATE OR REPLACE FUNCTION calibugan_portal.file_part(s text,target uuid,idx integer,as_recipient boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r calibugan_portal.releases%ROWTYPE; f calibugan_portal.office_files%ROWTYPE; result jsonb; part bytea;
BEGIN
 IF idx IS NULL OR idx NOT BETWEEN 0 AND 24 THEN RETURN NULL; END IF;
 IF as_recipient THEN
  r:=calibugan_portal.recipient_release(s,target);
  IF r.id IS NULL OR r.kind<>'document' THEN RETURN NULL; END IF;
  SELECT * INTO f FROM calibugan_portal.office_files WHERE id=r.file_id AND case_id=r.case_id AND scope=s AND owner_id=r.author_id;
 ELSE
  SELECT * INTO f FROM calibugan_portal.office_files WHERE id=target AND scope=s
   AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer');
 END IF;
 IF f.id IS NULL THEN RETURN NULL; END IF;
 IF NOT calibugan_portal.document_available(f.id) THEN RAISE EXCEPTION 'Scan unavailable' USING ERRCODE='PDS01'; END IF;
 IF EXISTS(SELECT 1 FROM calibugan_portal.document_originals WHERE file_id=f.id) THEN
  SELECT jsonb_build_object('storage','object','actorId',auth.uid(),'index',p.part_index,'bucket',o.bucket,'path',o.object_path,'objectId',o.object_id,
   'sha256',p.sha256,'bytes',p.bytes,'offset',p.part_index*1048576,'totalBytes',o.bytes,'fullSha256',o.sha256)
  INTO result FROM calibugan_portal.document_originals o JOIN calibugan_portal.document_original_parts p ON p.file_id=o.file_id
   WHERE o.file_id=f.id AND p.part_index=idx;
 ELSE
  IF f.content IS NOT NULL THEN
   part:=substring(f.content FROM idx*1048576+1 FOR 1048576);
  ELSE
   SELECT p.content INTO part FROM calibugan_portal.document_parts p JOIN calibugan_portal.document_uploads u ON u.id=p.upload_id
    WHERE u.file_id=f.id AND u.state='complete' AND p.part_index=idx;
  END IF;
  IF length(part)>0 THEN result:=jsonb_build_object('index',idx,'base64',replace(encode(part,'base64'),E'\n',''),
   'bytes',length(part),'sha256',encode(sha256(part),'hex')); END IF;
 END IF;
 IF result IS NOT NULL AND part IS NOT NULL THEN
  INSERT INTO calibugan_portal.document_access_events(scope,actor_id,release_id,file_id,event,part_index)
   VALUES(s,auth.uid(),r.id,f.id,'document.download',idx);
 END IF;
 RETURN result;
END $$;
-- The gateway issues a single-use, short-lived receipt only after reading the
-- requested bytes and verifying them. Redeeming it rechecks the human's live
-- authorization in the same transaction that records access.
CREATE TABLE calibugan_portal.document_delivery_receipts (
 token_hash text PRIMARY KEY, actor_id uuid NOT NULL, scope text NOT NULL, target uuid NOT NULL,
 as_recipient boolean NOT NULL, object_id uuid NOT NULL, part_index integer NOT NULL,
 part_sha256 text NOT NULL, expires_at timestamptz NOT NULL
);
ALTER TABLE calibugan_portal.document_delivery_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.document_delivery_receipts FROM PUBLIC,anon,authenticated;
CREATE INDEX document_delivery_expiry ON calibugan_portal.document_delivery_receipts(expires_at);
CREATE FUNCTION calibugan_portal.attest_document_read(actor uuid,s text,target uuid,as_recipient boolean,object_id uuid,idx integer,digest text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE proof text;
BEGIN
 IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM calibugan_portal.document_originals o JOIN calibugan_portal.document_original_parts p ON p.file_id=o.file_id
   WHERE o.object_id=attest_document_read.object_id AND p.part_index=idx AND p.sha256=digest)
 THEN RAISE EXCEPTION 'Stored part changed' USING ERRCODE='PDS02'; END IF;
 DELETE FROM calibugan_portal.document_delivery_receipts WHERE expires_at<=clock_timestamp();
 proof:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 INSERT INTO calibugan_portal.document_delivery_receipts VALUES(encode(sha256(convert_to(proof,'UTF8')),'hex'),actor,s,target,as_recipient,
   object_id,idx,digest,clock_timestamp()+interval '30 seconds');
 RETURN proof;
END $$;
CREATE FUNCTION calibugan_portal.finish_document_read(proof text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE receipt calibugan_portal.document_delivery_receipts%ROWTYPE; verified jsonb; fid uuid;
BEGIN
 DELETE FROM calibugan_portal.document_delivery_receipts WHERE token_hash=encode(sha256(convert_to(proof,'UTF8')),'hex')
 AND actor_id=auth.uid() AND expires_at>clock_timestamp() RETURNING * INTO receipt;
 IF NOT FOUND THEN RETURN NULL; END IF;
 verified:=calibugan_portal.file_part(receipt.scope,receipt.target,receipt.part_index,receipt.as_recipient);
 IF verified IS NULL OR verified->>'objectId' IS DISTINCT FROM receipt.object_id::text
 OR verified->>'sha256' IS DISTINCT FROM receipt.part_sha256 THEN RETURN NULL; END IF;
 SELECT file_id INTO STRICT fid FROM calibugan_portal.document_originals WHERE object_id=receipt.object_id;
 INSERT INTO calibugan_portal.document_access_events(scope,actor_id,release_id,file_id,event,part_index)
  VALUES(receipt.scope,auth.uid(),CASE WHEN receipt.as_recipient THEN receipt.target END,fid,'document.download',receipt.part_index);
 RETURN verified;
END $$;
CREATE FUNCTION public.calibugan_portal_attest_document_read(actor uuid,s text,target uuid,as_recipient boolean,object_id uuid,idx integer,digest text) RETURNS text
 LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.attest_document_read(actor,s,target,as_recipient,object_id,idx,digest) $$;
CREATE FUNCTION public.calibugan_portal_finish_document_read(proof text) RETURNS jsonb
 LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.finish_document_read(proof) $$;
REVOKE ALL ON FUNCTION calibugan_portal.attest_document_read(uuid,text,uuid,boolean,uuid,integer,text),public.calibugan_portal_attest_document_read(uuid,text,uuid,boolean,uuid,integer,text),
 calibugan_portal.finish_document_read(text),public.calibugan_portal_finish_document_read(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.attest_document_read(uuid,text,uuid,boolean,uuid,integer,text),public.calibugan_portal_attest_document_read(uuid,text,uuid,boolean,uuid,integer,text),
 calibugan_portal.finish_document_read(text),public.calibugan_portal_finish_document_read(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.calibugan_portal_file(s text,target uuid) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.file_read(s,target) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_document(s text,release uuid) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.read_document(s,release) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_file_part(s text,target uuid,part_index integer) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.file_part(s,target,part_index,false) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_document_part(s text,release uuid,part_index integer) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.file_part(s,release,part_index,true) $$;

-- Older review callers send a matter label instead of a case ID. Resolve it
-- only when one engaged, authorized review matter matches the approved recipient.
CREATE FUNCTION calibugan_portal.review_snapshot_matter(matter text,target uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE matches uuid[];
BEGIN
 SELECT array_agg(c.id) INTO matches FROM calibugan_portal.office_cases c WHERE c.scope='review'
  AND c.title=matter AND c.stage='engaged' AND calibugan_portal.matter_staff_role('review',c.id) IN ('owner','lawyer')
  AND calibugan_portal.matter_client('review',c.id,target);
 IF coalesce(cardinality(matches),0)<>1 THEN RAISE EXCEPTION 'Choose the engaged review matter explicitly' USING ERRCODE='22023'; END IF;
 RETURN matches[1];
END $$;
CREATE FUNCTION public.calibugan_portal_review_snapshot_matter(matter text,target uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.review_snapshot_matter(matter,target)
$$;
REVOKE ALL ON FUNCTION calibugan_portal.review_snapshot_matter(text,uuid),public.calibugan_portal_review_snapshot_matter(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.review_snapshot_matter(text,uuid),public.calibugan_portal_review_snapshot_matter(text,uuid) TO authenticated;
COMMIT;
