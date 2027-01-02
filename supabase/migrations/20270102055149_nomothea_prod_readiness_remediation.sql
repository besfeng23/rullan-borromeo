-- ============================================================================
-- Nomothea Production Readiness Remediation & Security Hardening
-- Target: Supabase project upvrrdllwmcrpugwwibi, schema nomothea_portal
-- Additive, forward-only, idempotent. Preserves all existing records & UAT data.
-- ============================================================================

-- 1. Hardening: Restrict file_scan_verdict strictly to trusted scanning service (service_role)
CREATE OR REPLACE FUNCTION nomothea_portal.file_scan_verdict(
  s text,
  target_file uuid,
  p_status text,
  p_note text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_f nomothea_portal.office_files%ROWTYPE;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND current_user <> 'service_role' THEN
    RAISE EXCEPTION 'Only the trusted document scanning service may record scan verdicts'
      USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('clean', 'quarantined') THEN
    RAISE EXCEPTION 'Invalid scan status' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_f
  FROM nomothea_portal.office_files
  WHERE id = target_file AND scope = s
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'File not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE nomothea_portal.office_files
  SET scan_status = p_status
  WHERE id = v_f.id
  RETURNING * INTO v_f;

  INSERT INTO nomothea_portal.office_events(scope, owner_id, case_id, event, reason)
  VALUES (
    s, v_f.owner_id, v_f.case_id, 'file.scan_' || p_status,
    left(coalesce(nullif(btrim(p_note), ''), 'Scan verdict recorded: ' || p_status), 1000)
  );

  RETURN to_jsonb(v_f);
END $function$;

REVOKE ALL ON FUNCTION nomothea_portal.file_scan_verdict(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION nomothea_portal.file_scan_verdict(text, uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.nomothea_file_scan_verdict(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nomothea_file_scan_verdict(text, uuid, text, text) TO service_role;

-- 2. Hardening: Prevent self-certifying scan_status at storage registration & guard 09_client_releases
CREATE OR REPLACE FUNCTION nomothea_portal.file_register_storage(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_case uuid := (b->>'case_id')::uuid;
  v_owner uuid;
  v_bucket text := coalesce(nullif(b->>'storage_bucket', ''), 'matter-originals');
  v_folder text := coalesce(nullif(b->>'folder_tab', ''), '08_working_drafts');
  v_sha text := lower(btrim(coalesce(b->>'content_sha256', '')));
  v_row nomothea_portal.office_files%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT owner_id INTO v_owner FROM nomothea_portal.office_cases WHERE id = v_case AND scope = s;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'Matter not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_owner, v_case) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;
  IF (v_bucket = 'client-releases' OR v_folder = '09_client_releases')
     AND NOT nomothea_portal.can_publish_release(s, v_owner, v_case) THEN
    RAISE EXCEPTION 'Only supervising lawyers may register files in client releases' USING ERRCODE='42501';
  END IF;
  IF v_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Valid 64-char SHA-256 checksum is required' USING ERRCODE='22023';
  END IF;

  INSERT INTO nomothea_portal.office_files (
    id, scope, owner_id, case_id, name, mime, content, byte_count, content_sha256,
    folder_tab, storage_bucket, storage_path, scan_status, review_status,
    version_number, parent_file_id, uploaded_by
  )
  VALUES (
    coalesce(nullif(b->>'id', '')::uuid, gen_random_uuid()),
    s, v_owner, v_case,
    btrim(b->>'name'),
    btrim(b->>'mime'),
    NULL,
    (b->>'byte_count')::integer,
    v_sha,
    v_folder,
    v_bucket,
    btrim(b->>'storage_path'),
    'pending_scan',
    'draft',
    coalesce((b->>'version_number')::integer, 1),
    nullif(b->>'parent_file_id', '')::uuid,
    auth.uid()
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END $function$;

-- 3. DMS Paralegal Access + Quarantine/Unscanned Protection across upload, read, download & release
ALTER TABLE nomothea_portal.document_uploads
  ADD COLUMN IF NOT EXISTS folder_tab text NOT NULL DEFAULT '08_working_drafts',
  ADD COLUMN IF NOT EXISTS uploaded_by uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'document_uploads_folder_tab_check'
      AND conrelid = 'nomothea_portal.document_uploads'::regclass
  ) THEN
    ALTER TABLE nomothea_portal.document_uploads
      ADD CONSTRAINT document_uploads_folder_tab_check
      CHECK (folder_tab IN (
        '01_intake_engagement','02_pleadings_filings','03_agency_submissions',
        '04_official_receipts','05_titles_certificates','06_correspondence',
        '07_field_evidence','08_working_drafts','09_client_releases'
      ));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION nomothea_portal.upload_begin(s text, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  v_owner uuid;
  rid uuid; cid uuid; nm text; mt text; expected integer; checksum text;
  v_folder text;
  old nomothea_portal.document_uploads%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  IF NOT nomothea_portal.document_uploads_enabled() THEN RAISE EXCEPTION 'Uploads unavailable' USING ERRCODE='PDC07'; END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid upload' USING ERRCODE='22023'; END IF;
  rid := (p->>'id')::uuid; cid := (p->>'caseId')::uuid; nm := btrim(p->>'name'); mt := p->>'mime';
  expected := (p->>'size')::integer; checksum := p->>'sha256';
  v_folder := coalesce(nullif(btrim(p->>'folderTab'), ''), nullif(btrim(p->>'folder_tab'), ''), '08_working_drafts');
  IF v_folder NOT IN (
    '01_intake_engagement','02_pleadings_filings','03_agency_submissions',
    '04_official_receipts','05_titles_certificates','06_correspondence',
    '07_field_evidence','08_working_drafts','09_client_releases'
  ) THEN
    RAISE EXCEPTION 'Invalid folder tab' USING ERRCODE='22023';
  END IF;
  IF rid IS NULL OR cid IS NULL OR NOT coalesce(expected BETWEEN 1 AND 26214400 AND checksum ~ '^[a-f0-9]{64}$' AND
     length(nm) BETWEEN 1 AND 160 AND nm !~ '[[:cntrl:]/\\]' AND
     ((mt='application/pdf' AND lower(nm) LIKE '%.pdf') OR (mt='image/png' AND lower(nm) LIKE '%.png') OR
      (mt='image/jpeg' AND (lower(nm) LIKE '%.jpg' OR lower(nm) LIKE '%.jpeg'))),false)
  THEN RAISE EXCEPTION 'Invalid upload metadata' USING ERRCODE='22023'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('nomothea-document-budget',0));
  SELECT owner_id INTO v_owner FROM nomothea_portal.office_cases
  WHERE id=cid AND scope=s AND stage='engaged' FOR UPDATE;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_owner, cid) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;
  IF v_folder = '09_client_releases' AND NOT nomothea_portal.can_publish_release(s, v_owner, cid) THEN
    RAISE EXCEPTION 'Only supervising lawyers may upload to Client Releases' USING ERRCODE='42501';
  END IF;

  PERFORM nomothea_portal.expire_document_uploads();
  SELECT * INTO old FROM nomothea_portal.document_uploads WHERE id=rid FOR UPDATE;
  IF FOUND THEN
    IF (old.scope,old.owner_id,old.case_id,old.name,old.mime,old.expected_bytes,old.expected_sha256,old.folder_tab)
       IS DISTINCT FROM (s,v_owner,cid,nm,mt,expected,checksum,v_folder)
       OR coalesce(old.uploaded_by, old.owner_id) IS DISTINCT FROM actor
    THEN RAISE EXCEPTION 'Upload request already used' USING ERRCODE='23505'; END IF;
    IF old.state='expired' THEN RAISE EXCEPTION 'Upload expired' USING ERRCODE='PDC03'; END IF;
    IF old.state='cancelled' THEN RAISE EXCEPTION 'Upload cancelled' USING ERRCODE='PDC04'; END IF;
    RETURN nomothea_portal.document_upload_state(old);
  END IF;
  IF EXISTS(SELECT 1 FROM nomothea_portal.office_files WHERE id=rid) THEN RAISE EXCEPTION 'File reference already used' USING ERRCODE='23505'; END IF;
  IF nomothea_portal.document_usage(v_owner)+expected>104857600 THEN RAISE EXCEPTION 'Owner document quota' USING ERRCODE='PDC01'; END IF;
  IF nomothea_portal.document_usage(NULL)+expected>262144000 OR pg_database_size(current_database())>400000000
  THEN RAISE EXCEPTION 'Practice document quota' USING ERRCODE='PDC02'; END IF;

  INSERT INTO nomothea_portal.document_uploads(id,scope,owner_id,case_id,name,mime,expected_bytes,expected_sha256,folder_tab,uploaded_by)
  VALUES(rid,s,v_owner,cid,nm,mt,expected,checksum,v_folder,actor) RETURNING * INTO old;
  RETURN nomothea_portal.document_upload_state(old);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.upload_part(s text, target uuid, idx integer, encoded text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE u nomothea_portal.document_uploads%ROWTYPE; old bytea; payload bytea; expected integer;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  IF NOT nomothea_portal.document_uploads_enabled() THEN RAISE EXCEPTION 'Uploads unavailable' USING ERRCODE='PDC07'; END IF;
  IF NOT coalesce(idx BETWEEN 0 AND 24 AND length(encoded) BETWEEN 4 AND 1398104 AND length(encoded)%4=0 AND encoded ~ '^[A-Za-z0-9+/]+={0,2}$',false)
  THEN RAISE EXCEPTION 'Invalid document part' USING ERRCODE='22023'; END IF;
  payload:=decode(encoded,'base64');
  IF replace(encode(payload,'base64'),E'\n','')<>encoded THEN RAISE EXCEPTION 'Invalid document part' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('nomothea-document-budget',0));
  SELECT * INTO u FROM nomothea_portal.document_uploads
  WHERE id=target AND scope=s AND coalesce(uploaded_by, owner_id)=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='42501'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, u.owner_id, u.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;
  IF u.state='expired' OR (u.state='uploading' AND u.expires_at<=clock_timestamp()) THEN RAISE EXCEPTION 'Upload expired' USING ERRCODE='PDC03'; END IF;
  IF u.state='cancelled' THEN RAISE EXCEPTION 'Upload cancelled' USING ERRCODE='PDC04'; END IF;
  PERFORM 1 FROM nomothea_portal.office_cases WHERE id=u.case_id AND scope=s AND owner_id=u.owner_id AND stage='engaged' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
  expected:=least(1048576,u.expected_bytes-idx*1048576);
  IF expected<=0 OR octet_length(payload)<>expected THEN RAISE EXCEPTION 'Invalid document part size' USING ERRCODE='22023'; END IF;
  SELECT content INTO old FROM nomothea_portal.document_parts WHERE upload_id=target AND part_index=idx;
  IF FOUND THEN
    IF old<>payload THEN RAISE EXCEPTION 'Document part already used' USING ERRCODE='23505'; END IF;
    RETURN jsonb_build_object('id',target,'index',idx,'received',true);
  END IF;
  IF u.state<>'uploading' THEN RAISE EXCEPTION 'Upload already completed' USING ERRCODE='23505'; END IF;
  IF pg_database_size(current_database())+octet_length(payload)>400000000 THEN RAISE EXCEPTION 'Practice document quota' USING ERRCODE='PDC02'; END IF;
  INSERT INTO nomothea_portal.document_parts(upload_id,part_index,content) VALUES(target,idx,payload);
  RETURN jsonb_build_object('id',target,'index',idx,'received',true);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.upload_complete(s text, target uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE u nomothea_portal.document_uploads%ROWTYPE; count_parts integer; total bigint; actual_sha text; first_part bytea;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  IF NOT nomothea_portal.document_uploads_enabled() THEN RAISE EXCEPTION 'Uploads unavailable' USING ERRCODE='PDC07'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('nomothea-document-budget',0));
  SELECT * INTO u FROM nomothea_portal.document_uploads
  WHERE id=target AND scope=s AND coalesce(uploaded_by, owner_id)=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='42501'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, u.owner_id, u.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;
  IF u.state='complete' THEN RETURN jsonb_build_object('id',target,'state','complete'); END IF;
  IF u.state='expired' OR u.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Upload expired' USING ERRCODE='PDC03'; END IF;
  IF u.state='cancelled' THEN RAISE EXCEPTION 'Upload cancelled' USING ERRCODE='PDC04'; END IF;
  PERFORM 1 FROM nomothea_portal.office_cases WHERE id=u.case_id AND scope=s AND owner_id=u.owner_id AND stage='engaged' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
  SELECT count(*),coalesce(sum(octet_length(content)),0) INTO count_parts,total
  FROM nomothea_portal.document_parts WHERE upload_id=target;
  IF count_parts<>(u.expected_bytes+1048575)/1048576 OR total<>u.expected_bytes
  THEN RAISE EXCEPTION 'Incomplete upload' USING ERRCODE='PDC05'; END IF;
  SELECT encode(sha256(string_agg(content,''::bytea ORDER BY part_index)),'hex') INTO actual_sha
  FROM nomothea_portal.document_parts WHERE upload_id=target;
  SELECT content INTO first_part FROM nomothea_portal.document_parts WHERE upload_id=target AND part_index=0;
  IF actual_sha<>u.expected_sha256 OR NOT coalesce(
    (u.mime='application/pdf' AND substring(first_part from 1 for 5)=decode('255044462d','hex')) OR
    (u.mime='image/png' AND substring(first_part from 1 for 8)=decode('89504e470d0a1a0a','hex')) OR
    (u.mime='image/jpeg' AND substring(first_part from 1 for 3)=decode('ffd8ff','hex')),false)
  THEN RAISE EXCEPTION 'Document integrity mismatch' USING ERRCODE='PDC06'; END IF;
  INSERT INTO nomothea_portal.office_files(
    id,scope,owner_id,case_id,name,mime,content,byte_count,content_sha256,folder_tab,uploaded_by,scan_status,review_status
  )
  VALUES(
    target,s,u.owner_id,u.case_id,u.name,u.mime,NULL,u.expected_bytes,actual_sha,
    coalesce(u.folder_tab,'08_working_drafts'),coalesce(u.uploaded_by,auth.uid()),'clean','draft'
  );
  UPDATE nomothea_portal.document_uploads SET state='complete',file_id=target,completed_at=clock_timestamp() WHERE id=target;
  INSERT INTO nomothea_portal.office_events(scope,owner_id,case_id,event,reason)
  VALUES(s,u.owner_id,u.case_id,'file.add','Document uploaded to ' || coalesce(u.folder_tab,'08_working_drafts') || ': ' || u.name);
  RETURN jsonb_build_object('id',target,'state','complete','folder_tab',coalesce(u.folder_tab,'08_working_drafts'));
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.upload_cancel(s text, target uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE u nomothea_portal.document_uploads%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('nomothea-document-budget',0));
  SELECT * INTO u FROM nomothea_portal.document_uploads
  WHERE id=target AND scope=s AND coalesce(uploaded_by, owner_id)=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='42501'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, u.owner_id, u.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;
  IF u.state='complete' THEN RAISE EXCEPTION 'Completed originals cannot be cancelled' USING ERRCODE='23505'; END IF;
  DELETE FROM nomothea_portal.document_parts WHERE upload_id=target;
  UPDATE nomothea_portal.document_uploads SET state='cancelled' WHERE id=target;
  RETURN jsonb_build_object('id',target,'state','cancelled');
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.file_read(s text, target uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE f nomothea_portal.office_files%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO f FROM nomothea_portal.office_files WHERE id=target AND scope=s;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT nomothea_portal.can_access_matter(s, f.owner_id, f.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;
  IF f.scan_status <> 'clean' THEN
    RAISE EXCEPTION 'Document is quarantined or awaiting security scan' USING ERRCODE='42501';
  END IF;
  IF f.content IS NOT NULL THEN
    RETURN jsonb_build_object('name',f.name,'mime',f.mime,'base64',replace(encode(f.content,'base64'),E'\n',''));
  END IF;
  RETURN nomothea_portal.file_descriptor(f);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.file_part(s text, target uuid, idx integer, as_recipient boolean)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE fid uuid; result jsonb;
BEGIN
  IF NOT coalesce(idx BETWEEN 0 AND 24,false) THEN RETURN NULL; END IF;
  IF as_recipient THEN
    IF NOT nomothea_portal.can_receive(s,auth.uid()) THEN RETURN NULL; END IF;
    SELECT r.file_id INTO fid FROM nomothea_portal.releases r JOIN nomothea_portal.office_files f
      ON f.id=r.file_id AND f.scope=r.scope AND f.owner_id=r.author_id AND f.case_id=r.case_id
    WHERE r.id=target AND r.scope=s AND r.recipient_id=auth.uid() AND r.revoked_at IS NULL
      AND r.kind='document' AND f.content IS NULL AND f.scan_status='clean';
  ELSE
    IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
    SELECT id INTO fid FROM nomothea_portal.office_files
    WHERE id=target AND scope=s AND content IS NULL
      AND scan_status='clean'
      AND nomothea_portal.can_access_matter(s, owner_id, case_id);
  END IF;
  IF fid IS NULL THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('index',p.part_index,'base64',replace(encode(p.content,'base64'),E'\n',''),'sha256',p.sha256,'bytes',octet_length(p.content))
  INTO result FROM nomothea_portal.document_parts p JOIN nomothea_portal.document_uploads u ON u.id=p.upload_id
  WHERE p.upload_id=fid AND p.part_index=idx AND u.state='complete' AND u.file_id=fid;
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.read_document(s text, target uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE r nomothea_portal.releases%ROWTYPE; f nomothea_portal.office_files%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.can_receive(s,auth.uid()) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM nomothea_portal.releases WHERE id=target AND scope=s AND recipient_id=auth.uid() AND revoked_at IS NULL AND kind='document';
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.file_id IS NULL THEN RETURN jsonb_build_object('name',r.title||'.txt','mime','text/plain','text',r.document_text); END IF;
  SELECT * INTO f FROM nomothea_portal.office_files WHERE id=r.file_id AND scope=s AND owner_id=r.author_id AND case_id=r.case_id;
  IF NOT FOUND OR f.scan_status <> 'clean' THEN RETURN NULL; END IF;
  IF f.content IS NOT NULL THEN RETURN jsonb_build_object('name',f.name,'mime',f.mime,'base64',replace(encode(f.content,'base64'),E'\n','')); END IF;
  RETURN nomothea_portal.file_descriptor(f);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.publish_file(s text, target uuid, heading text, message text, cid uuid, fid uuid, confirmed boolean, request uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE u uuid:=auth.uid(); c nomothea_portal.office_cases%ROWTYPE; old nomothea_portal.releases%ROWTYPE; result uuid;
BEGIN
  IF confirmed IS DISTINCT FROM true OR request IS NULL OR NOT nomothea_portal.can_author(s) OR NOT nomothea_portal.can_receive(s,target) THEN
    RAISE EXCEPTION 'Explicit approval and authorized recipient required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO c FROM nomothea_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
  IF NOT FOUND OR c.stage<>'engaged' OR c.recipient_id IS DISTINCT FROM target OR NOT EXISTS(
    SELECT 1 FROM nomothea_portal.office_files
    WHERE id=fid AND scope=s AND owner_id=u AND case_id=cid AND scan_status='clean'
  ) THEN
    RAISE EXCEPTION 'Matching engaged matter, recipient and clean document required' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(s||u::text||request::text,0));
  SELECT * INTO old FROM nomothea_portal.releases WHERE scope=s AND author_id=u AND request_id=request;
  IF FOUND THEN
    IF (old.recipient_id,old.kind,old.matter_label,old.title,old.body,old.case_id,old.file_id) IS DISTINCT FROM (target,'document'::text,c.title,heading,message,cid,fid) THEN
      RAISE EXCEPTION 'Release request already used' USING ERRCODE='23505';
    END IF;
    RETURN old.id;
  END IF;
  INSERT INTO nomothea_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,case_id,file_id,request_id)
  VALUES(s,u,target,'document',c.title,heading,message,cid,fid,request) RETURNING id INTO result;
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.folder_list(s text, target_case uuid, p_folder_tab text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', f.id,
      'case_id', f.case_id,
      'name', f.name,
      'mime', f.mime,
      'byte_count', coalesce(octet_length(f.content), f.byte_count),
      'content_sha256', f.content_sha256,
      'folder_tab', f.folder_tab,
      'storage_bucket', f.storage_bucket,
      'storage_path', f.storage_path,
      'scan_status', f.scan_status,
      'review_status', f.review_status,
      'version_number', f.version_number,
      'signature_metadata', f.signature_metadata,
      'uploaded_by_name', coalesce(nullif(btrim(up.display_name), ''), 'Staff'),
      'downloadable', (f.scan_status = 'clean' AND (f.content IS NOT NULL OR EXISTS (SELECT 1 FROM nomothea_portal.document_uploads du WHERE du.file_id = f.id AND du.state = 'complete'))),
      'created_at', f.created_at,
      'review_events', coalesce((
        SELECT jsonb_agg(to_jsonb(re) ORDER BY re.created_at ASC)
        FROM nomothea_portal.document_review_events re
        WHERE re.file_id = f.id
      ), '[]'::jsonb)
    ) ORDER BY f.folder_tab ASC, f.created_at DESC
  ), '[]'::jsonb)
  FROM nomothea_portal.office_files f
  LEFT JOIN nomothea_portal.memberships up ON up.scope = f.scope AND up.user_id = f.uploaded_by
  WHERE f.scope = s
    AND f.case_id = target_case
    AND (p_folder_tab IS NULL OR f.folder_tab = p_folder_tab)
    AND nomothea_portal.can_access_matter(s, f.owner_id, f.case_id);
$function$;

-- 4. Daily Orders: Full Assignee Details (with email), History, & Strict Lifecycle Transitions
ALTER TABLE nomothea_portal.daily_orders
  DROP CONSTRAINT IF EXISTS daily_orders_status_check;
ALTER TABLE nomothea_portal.daily_orders
  ADD CONSTRAINT daily_orders_status_check
  CHECK (status IN (
    'draft', 'issued', 'acknowledged', 'in_progress', 'awaiting_clarification',
    'submitted_for_review', 'returned_for_correction', 'revision_requested',
    'resubmitted', 'completed', 'cancelled'
  ));

ALTER TABLE nomothea_portal.daily_order_assignees
  DROP CONSTRAINT IF EXISTS daily_order_assignees_assignee_status_check;
ALTER TABLE nomothea_portal.daily_order_assignees
  ADD CONSTRAINT daily_order_assignees_assignee_status_check
  CHECK (assignee_status IN (
    'pending', 'acknowledged', 'in_progress', 'awaiting_clarification',
    'submitted_for_review', 'returned_for_correction', 'revision_requested',
    'resubmitted', 'completed', 'cancelled'
  ));

ALTER TABLE nomothea_portal.daily_order_updates
  DROP CONSTRAINT IF EXISTS daily_order_updates_update_type_check;
ALTER TABLE nomothea_portal.daily_order_updates
  ADD CONSTRAINT daily_order_updates_update_type_check
  CHECK (update_type IN (
    'created', 'issued', 'revised', 'acknowledged', 'progress',
    'clarification_requested', 'clarification_answered', 'submitted_for_review',
    'returned_for_correction', 'revision_requested', 'resubmitted',
    'completed', 'cancelled', 'attachment_added'
  ));

CREATE OR REPLACE FUNCTION nomothea_portal.daily_order_list(s text, filters jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(
    to_jsonb(o) || jsonb_build_object(
      'issuing_lawyer_name', coalesce(nullif(btrim(il.display_name), ''), 'Supervising Lawyer'),
      'assignees', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'user_id', a.user_id,
          'display_name', coalesce(nullif(btrim(m.display_name), ''), 'Staff'),
          'email', coalesce(u.email, ''),
          'role', m.role,
          'assignee_status', a.assignee_status,
          'acknowledged_at', a.acknowledged_at,
          'updated_at', a.updated_at
        ) ORDER BY m.display_name, u.email)
        FROM nomothea_portal.daily_order_assignees a
        LEFT JOIN nomothea_portal.memberships m ON m.scope = a.scope AND m.user_id = a.user_id
        LEFT JOIN auth.users u ON u.id = a.user_id
        WHERE a.order_id = o.id
      ), '[]'::jsonb),
      'updates', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', du.id,
          'actor_id', du.actor_id,
          'actor_name', coalesce(nullif(btrim(am.display_name), ''), 'Staff'),
          'actor_role', am.role,
          'update_type', du.update_type,
          'note', du.note,
          'previous_status', du.previous_status,
          'new_status', du.new_status,
          'evidence_ref', du.evidence_ref,
          'created_at', du.created_at
        ) ORDER BY du.created_at ASC)
        FROM nomothea_portal.daily_order_updates du
        LEFT JOIN nomothea_portal.memberships am ON am.scope = o.scope AND am.user_id = du.actor_id
        WHERE du.order_id = o.id
      ), '[]'::jsonb),
      'case_title', c.title,
      'file_ref', c.file_ref
    ) ORDER BY o.issue_date DESC, o.created_at DESC
  ), '[]'::jsonb)
  FROM nomothea_portal.daily_orders o
  JOIN nomothea_portal.office_cases c ON c.scope = o.scope AND c.owner_id = o.owner_id AND c.id = o.case_id
  LEFT JOIN nomothea_portal.memberships il ON il.scope = o.scope AND il.user_id = o.issuing_lawyer_id
  WHERE o.scope = s
    AND nomothea_portal.can_access_matter(s, o.owner_id, o.case_id)
    AND (nullif(filters->>'case_id', '') IS NULL OR o.case_id = (filters->>'case_id')::uuid)
    AND (nullif(filters->>'status', '') IS NULL OR o.status = filters->>'status')
    AND (coalesce((filters->>'mine_only')::boolean, false) = false
      OR EXISTS (SELECT 1 FROM nomothea_portal.daily_order_assignees a WHERE a.order_id = o.id AND a.user_id = auth.uid()));
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.daily_order_update(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_order_id uuid := (b->>'order_id')::uuid;
  v_o nomothea_portal.daily_orders%ROWTYPE;
  v_prev_status text;
  v_new_status text := nullif(btrim(coalesce(b->>'status', '')), '');
  v_note text := coalesce(nullif(btrim(coalesce(b->>'note', '')), ''), 'Order updated');
  v_evidence text := nullif(btrim(coalesce(b->>'completion_evidence', '')), '');
  v_is_lawyer boolean;
  v_update_type text;
  v_valid boolean := false;
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_o FROM nomothea_portal.daily_orders WHERE id = v_order_id AND scope = s FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE = 'P0002';
  END IF;

  v_is_lawyer := nomothea_portal.is_firm_lawyer(s, v_o.owner_id);
  IF NOT (
    v_is_lawyer
    OR EXISTS (
      SELECT 1 FROM nomothea_portal.daily_order_assignees a
      WHERE a.order_id = v_order_id AND a.user_id = auth.uid()
    )
  ) THEN
    RAISE EXCEPTION 'Not authorized to update this order' USING ERRCODE = '42501';
  END IF;

  IF v_new_status IN ('cancelled', 'returned_for_correction', 'revision_requested', 'completed') AND NOT v_is_lawyer THEN
    RAISE EXCEPTION 'Only supervising lawyers may return, cancel, or complete a daily order' USING ERRCODE = '42501';
  END IF;

  v_prev_status := v_o.status;

  IF v_new_status IS NOT NULL AND v_new_status <> v_prev_status THEN
    v_valid := CASE v_prev_status
      WHEN 'draft' THEN v_new_status IN ('issued', 'cancelled')
      WHEN 'open' THEN v_new_status IN ('acknowledged', 'in_progress', 'awaiting_clarification', 'cancelled')
      WHEN 'issued' THEN v_new_status IN ('acknowledged', 'cancelled')
      WHEN 'acknowledged' THEN v_new_status IN ('in_progress', 'awaiting_clarification', 'cancelled')
      WHEN 'in_progress' THEN v_new_status IN ('awaiting_clarification', 'submitted_for_review', 'cancelled') OR (v_is_lawyer AND v_new_status = 'completed')
      WHEN 'awaiting_clarification' THEN v_new_status IN ('in_progress', 'cancelled')
      WHEN 'submitted_for_review' THEN v_is_lawyer AND v_new_status IN ('returned_for_correction', 'revision_requested', 'completed', 'cancelled')
      WHEN 'returned_for_correction' THEN v_new_status IN ('in_progress', 'resubmitted', 'submitted_for_review') OR (v_is_lawyer AND v_new_status IN ('completed', 'cancelled'))
      WHEN 'revision_requested' THEN v_new_status IN ('in_progress', 'resubmitted', 'submitted_for_review') OR (v_is_lawyer AND v_new_status IN ('completed', 'cancelled'))
      WHEN 'resubmitted' THEN v_is_lawyer AND v_new_status IN ('returned_for_correction', 'revision_requested', 'completed', 'cancelled')
      ELSE false
    END;

    IF NOT v_valid THEN
      RAISE EXCEPTION 'Invalid daily order transition from % to %', v_prev_status, v_new_status USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_new_status IS NOT NULL THEN
    UPDATE nomothea_portal.daily_orders
    SET
      status = v_new_status,
      completion_evidence = coalesce(v_evidence, completion_evidence),
      completed_at = CASE WHEN v_new_status = 'completed' THEN coalesce(completed_at, clock_timestamp()) ELSE completed_at END,
      cancelled_at = CASE WHEN v_new_status = 'cancelled' THEN coalesce(cancelled_at, clock_timestamp()) ELSE cancelled_at END,
      updated_at = clock_timestamp()
    WHERE id = v_order_id
    RETURNING * INTO v_o;

    UPDATE nomothea_portal.daily_order_assignees
    SET
      assignee_status = v_new_status,
      acknowledged_at = CASE
        WHEN v_new_status IN ('acknowledged', 'in_progress', 'submitted_for_review', 'resubmitted', 'completed')
        THEN coalesce(acknowledged_at, clock_timestamp())
        ELSE acknowledged_at
      END,
      updated_at = clock_timestamp()
    WHERE order_id = v_order_id
      AND (user_id = auth.uid() OR v_new_status IN ('returned_for_correction', 'revision_requested', 'completed', 'cancelled'));
  END IF;

  v_update_type := CASE
    WHEN v_prev_status = 'awaiting_clarification' AND v_new_status = 'in_progress' AND v_is_lawyer THEN 'clarification_answered'
    WHEN v_new_status = 'acknowledged' THEN 'acknowledged'
    WHEN v_new_status = 'in_progress' THEN 'progress'
    WHEN v_new_status = 'awaiting_clarification' THEN 'clarification_requested'
    WHEN v_new_status = 'submitted_for_review' THEN 'submitted_for_review'
    WHEN v_new_status = 'resubmitted' THEN 'resubmitted'
    WHEN v_new_status = 'returned_for_correction' THEN 'returned_for_correction'
    WHEN v_new_status = 'revision_requested' THEN 'revision_requested'
    WHEN v_new_status = 'completed' THEN 'completed'
    WHEN v_new_status = 'cancelled' THEN 'cancelled'
    ELSE 'progress'
  END;

  INSERT INTO nomothea_portal.daily_order_updates (
    order_id, actor_id, update_type, note, previous_status, new_status, evidence_ref
  ) VALUES (
    v_order_id, auth.uid(), v_update_type, v_note,
    v_prev_status, coalesce(v_new_status, v_prev_status), v_evidence
  );

  RETURN to_jsonb(v_o);
END;
$function$;

-- 5. Unified Activity & Comms Log: support loading all authorized entries (nullable target_case) with matter + author metadata
CREATE OR REPLACE FUNCTION nomothea_portal.activity_log_list(s text, target_case uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(item ORDER BY created_at DESC)
    FROM (
      SELECT
        e.created_at,
        to_jsonb(e) || jsonb_build_object(
          'author_name', coalesce(nullif(btrim(m.display_name), ''), 'Staff'),
          'author_role', m.role,
          'file_ref', c.file_ref,
          'case_title', c.title
        ) AS item
      FROM nomothea_portal.office_entries e
      JOIN nomothea_portal.office_cases c
        ON c.scope = e.scope AND c.owner_id = e.owner_id AND c.id = e.case_id
      LEFT JOIN nomothea_portal.memberships m
        ON m.scope = e.scope AND m.user_id = e.author_id
      WHERE e.scope = s
        AND (target_case IS NULL OR e.case_id = target_case)
        AND nomothea_portal.can_access_matter(s, e.owner_id, e.case_id)
      ORDER BY e.created_at DESC
      LIMIT 200
    ) q
  ), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.nomothea_activity_log_list(s text, target_case uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$ SELECT nomothea_portal.activity_log_list(s, target_case); $function$;

-- 6. Matter Assignment Visibility: include staff email on Assignment Board & Lawyer Matter Detail
CREATE OR REPLACE FUNCTION nomothea_portal.matter_assignment_board(s text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  u uuid := auth.uid();
BEGIN
  IF NOT coalesce(nomothea_portal.mfa(), false) THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
  END IF;
  IF NOT coalesce(nomothea_portal.is_firm_lawyer(s, u), false) THEN
    RAISE EXCEPTION 'Only supervising lawyers may view matter assignments' USING ERRCODE='42501';
  END IF;

  RETURN jsonb_build_object(
    'scope', s,
    'matters', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id,
        'file_ref', c.file_ref,
        'title', c.title,
        'stage', c.stage,
        'assignments', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id', a.id,
            'user_id', a.user_id,
            'name', coalesce(nullif(btrim(m.display_name), ''), 'Staff member'),
            'email', coalesce(au.email, ''),
            'assignment_role', a.assignment_role,
            'member_role', m.role,
            'active', a.active AND a.revoked_at IS NULL,
            'assigned_at', a.created_at,
            'revoked_at', a.revoked_at
          ) ORDER BY (a.active AND a.revoked_at IS NULL) DESC, m.display_name, a.user_id)
          FROM nomothea_portal.matter_assignments a
          LEFT JOIN nomothea_portal.memberships m ON m.scope = a.scope AND m.user_id = a.user_id
          LEFT JOIN auth.users au ON au.id = a.user_id
          WHERE a.scope = c.scope AND a.owner_id = c.owner_id AND a.case_id = c.id
        ), '[]'::jsonb)
      ) ORDER BY c.updated_at DESC, c.file_ref)
      FROM (
        SELECT id, scope, owner_id, file_ref, title, stage, updated_at
        FROM nomothea_portal.office_cases
        WHERE scope = s AND owner_id = u
        ORDER BY updated_at DESC
        LIMIT 200
      ) c
    ), '[]'::jsonb),
    'staff', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', m.user_id,
        'name', coalesce(nullif(btrim(m.display_name), ''), 'Staff member'),
        'email', coalesce(au.email, ''),
        'role', m.role
      ) ORDER BY m.display_name, m.user_id)
      FROM nomothea_portal.memberships m
      LEFT JOIN auth.users au ON au.id = m.user_id
      WHERE m.scope = s
        AND m.active
        AND m.role IN ('associate', 'paralegal', 'coordinator')
    ), '[]'::jsonb)
  );
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.case_detail_inline(s text, target uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE u uuid := auth.uid();
BEGIN
  IF NOT nomothea_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object(
    'cases', coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM (SELECT id,recipient_id,file_ref,title,category,parties,summary,stage,conflict_reason,engagement_reason,created_at,updated_at FROM nomothea_portal.office_cases WHERE scope=s AND owner_id=u AND id=target) c), '[]'::jsonb),
    'assignments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id,
        'case_id', a.case_id,
        'user_id', a.user_id,
        'name', coalesce(nullif(btrim(m.display_name), ''), 'Staff member'),
        'email', coalesce(au.email, ''),
        'assignment_role', a.assignment_role,
        'member_role', m.role,
        'active', a.active AND a.revoked_at IS NULL,
        'assigned_at', a.created_at,
        'revoked_at', a.revoked_at
      ) ORDER BY (a.active AND a.revoked_at IS NULL) DESC, a.created_at DESC)
      FROM nomothea_portal.matter_assignments a
      LEFT JOIN nomothea_portal.memberships m ON m.scope = a.scope AND m.user_id = a.user_id
      LEFT JOIN auth.users au ON au.id = a.user_id
      WHERE a.scope = s AND a.owner_id = u AND a.case_id = target
    ), '[]'::jsonb),
    'work', coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.due NULLS LAST,w.created_at DESC) FROM (SELECT id,case_id,kind,label,due,source,state,created_at,updated_at FROM nomothea_portal.office_work WHERE scope=s AND owner_id=u AND case_id=target ORDER BY due NULLS LAST,created_at DESC LIMIT 1000) w), '[]'::jsonb),
    'entries', coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC) FROM (SELECT id,case_id,kind,title,body,amount,created_at FROM nomothea_portal.office_entries WHERE scope=s AND owner_id=u AND case_id=target ORDER BY created_at DESC LIMIT 500) e), '[]'::jsonb),
    'recipients', coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.display_name)) FROM nomothea_portal.recipients(s) r), '[]'::jsonb),
    'files', coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC) FROM (SELECT id,case_id,name,mime,octet_length(content) AS bytes,created_at FROM nomothea_portal.office_files WHERE scope=s AND owner_id=u AND case_id=target ORDER BY created_at DESC LIMIT 500) f), '[]'::jsonb),
    'links', coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC) FROM (SELECT id,case_id,title,url,created_at FROM nomothea_portal.office_google_refs WHERE scope=s AND owner_id=u AND case_id=target ORDER BY created_at DESC LIMIT 500) l), '[]'::jsonb),
    'activity', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC) FROM (SELECT case_id,event,reason,created_at FROM nomothea_portal.office_events WHERE scope=s AND owner_id=u AND case_id=target ORDER BY id DESC LIMIT 500) a), '[]'::jsonb),
    'work_count', (SELECT count(*) FROM nomothea_portal.office_work WHERE scope=s AND owner_id=u AND case_id=target),
    'entry_count', (SELECT count(*) FROM nomothea_portal.office_entries WHERE scope=s AND owner_id=u AND case_id=target),
    'file_bytes', (SELECT coalesce(sum(octet_length(content)),0) FROM nomothea_portal.office_files WHERE scope=s AND owner_id=u),
    'file_limit', 20971520
  );
END $function$;

-- 7. Workstream payment guard: require explicit non-null workstream_id
CREATE OR REPLACE FUNCTION nomothea_portal.workstream_payment_add(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_ws_id uuid := nullif(btrim(coalesce(b->>'workstream_id', '')), '')::uuid;
  v_ws nomothea_portal.agency_workstreams%ROWTYPE;
  v_pay nomothea_portal.workstream_payments%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  IF v_ws_id IS NULL THEN RAISE EXCEPTION 'Select an existing agency workstream before recording an Official Receipt' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_ws FROM nomothea_portal.agency_workstreams WHERE id = v_ws_id AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workstream not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_ws.owner_id, v_ws.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;

  INSERT INTO nomothea_portal.workstream_payments (
    scope, owner_id, case_id, workstream_id, fee_category, agency_name,
    amount_centavos, or_number, paid_on, evidence_file_id, notes, recorded_by
  )
  VALUES (
    s, v_ws.owner_id, v_ws.case_id, v_ws.id,
    coalesce(nullif(b->>'fee_category', ''), 'other_gov_fee'),
    coalesce(nullif(btrim(b->>'agency_name'), ''), v_ws.agency_name),
    (b->>'amount_centavos')::bigint,
    btrim(b->>'or_number'),
    (b->>'paid_on')::date,
    nullif(b->>'evidence_file_id', '')::uuid,
    coalesce(b->>'notes', ''),
    auth.uid()
  )
  RETURNING * INTO v_pay;

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_kind, summary, detail)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, auth.uid(), 'payment_recorded', 'Recorded OR #' || v_pay.or_number, jsonb_build_object('payment_id', v_pay.id, 'amount_centavos', v_pay.amount_centavos, 'fee_category', v_pay.fee_category));

  RETURN to_jsonb(v_pay);
END $function$;

-- 8. Performance advisor fix: covering index for paralegal_work_products(case_id)
CREATE INDEX IF NOT EXISTS idx_para_work_products_case_id
  ON nomothea_portal.paralegal_work_products(case_id);

-- 9. Defense-in-depth: Revoke ALL residual PUBLIC/anon EXECUTE privileges on nomothea_portal.* functions
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'nomothea_portal'
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
  LOOP
    EXECUTE 'REVOKE EXECUTE ON FUNCTION ' || r.sig || ' FROM PUBLIC, anon';
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.nomothea_activity_log_list(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nomothea_activity_log_list(text, uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
