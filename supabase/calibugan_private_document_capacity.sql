BEGIN;

-- Apply after private_object_documents and document_scan_worker. Logical user
-- allowances remain 100 MiB / 250 MiB. Physical storage reserves both copies,
-- including an append-only transfer that finishes after a caller cancels.
ALTER TABLE calibugan_portal.document_storage_policy
 ADD COLUMN original_owner_budget_bytes bigint NOT NULL DEFAULT 104857600 CHECK(original_owner_budget_bytes>0),
 ADD COLUMN original_total_budget_bytes bigint NOT NULL DEFAULT 262144000 CHECK(original_total_budget_bytes>0),
 ADD COLUMN staging_owner_budget_bytes bigint NOT NULL DEFAULT 104857600 CHECK(staging_owner_budget_bytes>0),
 ADD COLUMN staging_total_budget_bytes bigint NOT NULL DEFAULT 262144000 CHECK(staging_total_budget_bytes>0),
 ADD CONSTRAINT document_original_capacity_order CHECK(original_owner_budget_bytes<=original_total_budget_bytes),
 ADD CONSTRAINT document_staging_capacity_order CHECK(staging_owner_budget_bytes<=staging_total_budget_bytes);

-- Each prepared part is a permanent capacity hold in this release, whether or
-- not its provider response/commit was observed. Cancellation and expiry free
-- only the not-yet-allocated remainder. Counting Storage metadata alone would
-- miss a late provider write whose permission was checked before cancellation.
CREATE FUNCTION calibugan_portal.object_staging_usage(target_owner uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT
  (SELECT coalesce(sum(d.bytes),0) FROM calibugan_portal.document_parts_object d
   JOIN calibugan_portal.document_uploads u ON u.id=d.upload_id
   WHERE target_owner IS NULL OR u.owner_id=target_owner)
  +
  (SELECT coalesce(sum(greatest(u.expected_bytes-coalesce(
    (SELECT sum(d.bytes) FROM calibugan_portal.document_parts_object d WHERE d.upload_id=u.id),0),0)),0)
   FROM calibugan_portal.document_uploads u WHERE u.storage_mode='object' AND u.state='uploading'
    AND (target_owner IS NULL OR u.owner_id=target_owner))
$$;

-- Office files reserve their original copy, including retained database files
-- awaiting migration. Active uploads reserve their future original. If a
-- cancelled/expired upload ever obtained finalization authority, keep one
-- original-sized hold: its immutable provider object may already exist or may
-- still arrive. Repeated leases for the same upload do not multiply the hold.
CREATE FUNCTION calibugan_portal.object_original_usage(target_owner uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.document_usage(target_owner)+
  (SELECT coalesce(sum(u.expected_bytes),0) FROM calibugan_portal.document_uploads u
   WHERE u.storage_mode='object' AND u.state IN ('cancelled','expired')
    AND (target_owner IS NULL OR u.owner_id=target_owner)
    AND EXISTS(SELECT 1 FROM calibugan_portal.document_object_leases l
      WHERE l.kind='finalize' AND l.target=u.id AND l.owner_id=u.owner_id AND l.scope=u.scope AND l.case_id=u.case_id))
$$;

CREATE FUNCTION calibugan_portal.lock_document_capacity() RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT pg_advisory_xact_lock(hashtextextended('calibugan-document-budget',0))
$$;

-- Serialize activation with the decision to start a legacy/object upload.
-- Without this, a legacy begin could pass its mode check just before activation
-- and insert an unconverted reservation immediately afterwards.
CREATE FUNCTION calibugan_portal.document_capacity_policy_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 PERFORM calibugan_portal.lock_document_capacity();
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER document_capacity_policy_lock BEFORE UPDATE OR DELETE ON calibugan_portal.document_storage_policy
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_capacity_policy_lock();

CREATE FUNCTION calibugan_portal.capacity_upload_begin(s text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE actor uuid:=auth.uid(); original_owner uuid; rid uuid; cid uuid; nm text; mt text; expected integer; checksum text;
 previous calibugan_portal.document_uploads%ROWTYPE; policy calibugan_portal.document_storage_policy%ROWTYPE;
 result jsonb;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 PERFORM calibugan_portal.lock_document_capacity();
 -- Human authority may have changed while this request waited for capacity.
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF NOT calibugan_portal.object_gate_active() THEN
  RAISE EXCEPTION 'Private storage has not been activated' USING ERRCODE='PDS07';
 END IF;
 SELECT * INTO policy FROM calibugan_portal.document_storage_policy WHERE singleton;
 IF NOT FOUND OR NOT policy.staging_enabled OR NOT policy.uploads_enabled
 THEN RAISE EXCEPTION 'New document uploads are paused' USING ERRCODE='PDS07'; END IF;
 IF NOT calibugan_portal.document_uploads_enabled() THEN RAISE EXCEPTION 'Uploads unavailable' USING ERRCODE='PDC07'; END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid upload' USING ERRCODE='22023'; END IF;
 rid:=(p->>'id')::uuid; cid:=(p->>'caseId')::uuid; nm:=btrim(p->>'name'); mt:=p->>'mime';
 expected:=(p->>'size')::integer; checksum:=p->>'sha256';
 IF rid IS NULL OR cid IS NULL OR NOT coalesce(expected BETWEEN 1 AND 26214400 AND checksum ~ '^[a-f0-9]{64}$' AND
    length(nm) BETWEEN 1 AND 160 AND nm !~ '[[:cntrl:]/\\]' AND
    ((mt='application/pdf' AND lower(nm) LIKE '%.pdf') OR (mt='image/png' AND lower(nm) LIKE '%.png') OR
     (mt='image/jpeg' AND (lower(nm) LIKE '%.jpg' OR lower(nm) LIKE '%.jpeg'))),false)
 THEN RAISE EXCEPTION 'Invalid upload metadata' USING ERRCODE='22023'; END IF;
 SELECT owner_id INTO original_owner FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND stage='engaged'
   AND calibugan_portal.matter_staff_role(s,cid) IN ('owner','lawyer') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
 PERFORM calibugan_portal.expire_document_uploads();
 SELECT * INTO previous FROM calibugan_portal.document_uploads WHERE id=rid FOR UPDATE;
 IF FOUND THEN
  IF (previous.scope,previous.owner_id,previous.case_id,previous.name,previous.mime,previous.expected_bytes,previous.expected_sha256)
   IS DISTINCT FROM (s,original_owner,cid,nm,mt,expected,checksum) OR coalesce(previous.uploader_id,previous.owner_id)<>actor
  THEN RAISE EXCEPTION 'Upload request already used' USING ERRCODE='23505'; END IF;
  IF previous.state='expired' THEN RAISE EXCEPTION 'Upload expired' USING ERRCODE='PDC03'; END IF;
  IF previous.state='cancelled' THEN RAISE EXCEPTION 'Upload cancelled' USING ERRCODE='PDC04'; END IF;
  IF previous.state='uploading' AND previous.storage_mode<>'object'
  THEN RAISE EXCEPTION 'A retained database upload must be resolved before object storage' USING ERRCODE='PDS07'; END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM calibugan_portal.office_files WHERE id=rid)
  THEN RAISE EXCEPTION 'File reference already used' USING ERRCODE='23505'; END IF;
  -- Logical document allowances remain unchanged. Object storage does not
  -- inherit the old 400 MB PostgreSQL byte-capacity condition.
  IF calibugan_portal.document_usage(original_owner)+expected>104857600
  THEN RAISE EXCEPTION 'Owner document quota' USING ERRCODE='PDC01'; END IF;
  IF calibugan_portal.document_usage(NULL)+expected>262144000
  THEN RAISE EXCEPTION 'Practice document quota' USING ERRCODE='PDC02'; END IF;
  IF calibugan_portal.object_original_usage(original_owner)+expected>policy.original_owner_budget_bytes
   OR calibugan_portal.object_original_usage(NULL)+expected>policy.original_total_budget_bytes
   OR calibugan_portal.object_staging_usage(original_owner)+expected>policy.staging_owner_budget_bytes
   OR calibugan_portal.object_staging_usage(NULL)+expected>policy.staging_total_budget_bytes
  THEN RAISE EXCEPTION 'Retained transfer capacity is full' USING ERRCODE='PDS08'; END IF;
  INSERT INTO calibugan_portal.document_uploads(id,scope,owner_id,case_id,name,mime,expected_bytes,expected_sha256,storage_mode,uploader_id)
   VALUES(rid,s,original_owner,cid,nm,mt,expected,checksum,'object',actor) RETURNING * INTO previous;
 END IF;
 result:=calibugan_portal.document_upload_state(previous)||jsonb_build_object('storage','object','received',
  coalesce((SELECT jsonb_agg(part_index ORDER BY part_index) FROM calibugan_portal.document_parts_object
   WHERE upload_id=rid AND committed_at IS NOT NULL),'[]'::jsonb));
 IF previous.state='complete' THEN result:=result||jsonb_build_object('availability',calibugan_portal.document_availability(rid)); END IF;
 RETURN result;
END $$;

-- Unbudgeted implementations remain private, preserving their function names
-- and PL/pgSQL parameter labels. Only these narrow wrappers are callable. Each
-- takes the same lock before acquiring upload, part, lease or matter row locks.
CREATE FUNCTION calibugan_portal.capacity_object_part_prepare(s text,target uuid,idx integer,bytes integer,sha256 text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 PERFORM calibugan_portal.lock_document_capacity();
 RETURN calibugan_portal.object_part_prepare(s,target,idx,bytes,sha256);
END $$;
CREATE FUNCTION calibugan_portal.capacity_object_part_commit(lease_token text,observed_bytes integer,observed_sha256 text,command_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway access denied' USING ERRCODE='42501'; END IF;
 PERFORM calibugan_portal.lock_document_capacity();
 RETURN calibugan_portal.object_part_commit(lease_token,observed_bytes,observed_sha256,command_id);
END $$;
CREATE FUNCTION calibugan_portal.capacity_object_finalize_prepare(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 PERFORM calibugan_portal.lock_document_capacity();
 RETURN calibugan_portal.object_finalize_prepare(s,target);
END $$;
CREATE FUNCTION calibugan_portal.capacity_object_finalize_commit(lease_token text,observed_bytes integer,observed_sha256 text,command_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway access denied' USING ERRCODE='42501'; END IF;
 PERFORM calibugan_portal.lock_document_capacity();
 RETURN calibugan_portal.object_finalize_commit(lease_token,observed_bytes,observed_sha256,command_id);
END $$;
CREATE FUNCTION calibugan_portal.capacity_object_migrate_prepare(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 PERFORM calibugan_portal.lock_document_capacity();
 RETURN calibugan_portal.object_migrate_prepare(s,target);
END $$;
CREATE FUNCTION calibugan_portal.capacity_upload_cancel(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 PERFORM calibugan_portal.lock_document_capacity();
 PERFORM 1 FROM calibugan_portal.document_uploads u WHERE u.id=target AND u.scope=s
   AND coalesce(u.uploader_id,u.owner_id)=auth.uid() AND calibugan_portal.matter_staff_role(s,u.case_id) IN ('owner','lawyer') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Transfer unavailable' USING ERRCODE='42501'; END IF;
 UPDATE calibugan_portal.document_uploads SET state='cancelled' WHERE id=target AND state='uploading';
 RETURN (SELECT calibugan_portal.document_upload_state(u) FROM calibugan_portal.document_uploads u WHERE id=target);
END $$;
CREATE FUNCTION calibugan_portal.capacity_resource_change(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF op='file.add' THEN PERFORM calibugan_portal.lock_document_capacity(); END IF;
 RETURN calibugan_portal.resource_change(s,op,b);
END $$;

CREATE OR REPLACE FUNCTION public.calibugan_portal_upload_begin(s text,p jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.capacity_upload_begin(s,p) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_upload_cancel(s text,upload_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.capacity_upload_cancel(s,upload_id) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_resource_action(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.capacity_resource_change(s,op,b) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_object_part_prepare(s text,target uuid,idx integer,bytes integer,sha256 text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.capacity_object_part_prepare(s,target,idx,bytes,sha256) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_object_part_commit(lease_token text,observed_bytes integer,observed_sha256 text,command_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.capacity_object_part_commit(lease_token,observed_bytes,observed_sha256,command_id) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_object_finalize_prepare(s text,target uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.capacity_object_finalize_prepare(s,target) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_object_finalize_commit(lease_token text,observed_bytes integer,observed_sha256 text,command_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.capacity_object_finalize_commit(lease_token,observed_bytes,observed_sha256,command_id) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_object_migrate_prepare(s text,target uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.capacity_object_migrate_prepare(s,target) $$;

REVOKE ALL ON FUNCTION calibugan_portal.upload_begin(text,jsonb),calibugan_portal.upload_begin_pre_object(text,jsonb),
 calibugan_portal.object_part_prepare(text,uuid,integer,integer,text),calibugan_portal.object_part_commit(text,integer,text,uuid),
 calibugan_portal.object_finalize_prepare(text,uuid),calibugan_portal.object_finalize_commit(text,integer,text,uuid),
 calibugan_portal.object_migrate_prepare(text,uuid),calibugan_portal.upload_cancel(text,uuid),calibugan_portal.resource_change(text,text,jsonb),
 calibugan_portal.object_staging_usage(uuid),calibugan_portal.object_original_usage(uuid),calibugan_portal.lock_document_capacity(),
 calibugan_portal.document_capacity_policy_lock() FROM PUBLIC,anon,authenticated;

DO $$ DECLARE p record; BEGIN
 FOR p IN SELECT oid::regprocedure AS signature FROM pg_proc
  WHERE pronamespace='calibugan_portal'::regnamespace AND proname IN
   ('capacity_upload_begin','capacity_upload_cancel','capacity_resource_change','capacity_object_part_prepare',
    'capacity_object_part_commit','capacity_object_finalize_prepare','capacity_object_finalize_commit','capacity_object_migrate_prepare')
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',p.signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',p.signature);
 END LOOP;
END $$;

COMMIT;
