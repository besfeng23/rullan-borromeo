-- ============================================================================
-- PHASE 3: Private Supabase Storage Buckets, 9-Tab Project Folder DMS,
-- Scan Quarantine & SHA-256 Verification, Attorney Review & Signature Handoff
-- (Wet-Ink + SC A.M. 24-10-14-SC ENF)
-- ============================================================================

ALTER TABLE nomothea_portal.office_files
  ADD COLUMN IF NOT EXISTS folder_tab text NOT NULL DEFAULT '08_working_drafts'
    CHECK (folder_tab IN (
      '01_intake_engagement', '02_pleadings_filings', '03_agency_submissions',
      '04_official_receipts', '05_titles_certificates', '06_correspondence',
      '07_field_evidence', '08_working_drafts', '09_client_releases'
    )),
  ADD COLUMN IF NOT EXISTS storage_bucket text CHECK (storage_bucket IS NULL OR storage_bucket IN ('matter-originals', 'client-releases')),
  ADD COLUMN IF NOT EXISTS storage_path text,
  ADD COLUMN IF NOT EXISTS scan_status text NOT NULL DEFAULT 'clean'
    CHECK (scan_status IN ('pending_scan', 'clean', 'quarantined')),
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'draft'
    CHECK (review_status IN ('draft', 'ready_for_review', 'changes_requested', 'approved_for_signing', 'signed_wet_ink', 'signed_enf', 'released')),
  ADD COLUMN IF NOT EXISTS version_number integer NOT NULL DEFAULT 1 CHECK (version_number > 0),
  ADD COLUMN IF NOT EXISTS parent_file_id uuid,
  ADD COLUMN IF NOT EXISTS uploaded_by uuid,
  ADD COLUMN IF NOT EXISTS signature_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_office_files_folder_tab ON nomothea_portal.office_files (scope, owner_id, case_id, folder_tab);
CREATE INDEX IF NOT EXISTS idx_office_files_storage_path ON nomothea_portal.office_files (storage_bucket, storage_path) WHERE storage_path IS NOT NULL;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('matter-originals', 'matter-originals', false, 52428800, ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/plain']),
  ('client-releases', 'client-releases', false, 52428800, ARRAY['application/pdf', 'image/png', 'image/jpeg', 'text/plain'])
ON CONFLICT (id) DO UPDATE
SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "nomothea_matter_originals_read" ON storage.objects;
CREATE POLICY "nomothea_matter_originals_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'matter-originals'
    AND nomothea_portal.mfa()
    AND EXISTS (
      SELECT 1 FROM nomothea_portal.office_files f
      WHERE f.storage_bucket = 'matter-originals'
        AND f.storage_path = storage.objects.name
        AND f.scan_status = 'clean'
        AND nomothea_portal.can_access_matter(f.scope, f.owner_id, f.case_id)
    )
  );

DROP POLICY IF EXISTS "nomothea_matter_originals_insert" ON storage.objects;
CREATE POLICY "nomothea_matter_originals_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'matter-originals'
    AND nomothea_portal.mfa()
    AND EXISTS (
      SELECT 1 FROM nomothea_portal.memberships m
      WHERE m.user_id = auth.uid() AND m.active
        AND m.role IN ('managing_partner', 'admin', 'attorney', 'associate', 'paralegal', 'coordinator', 'review_operator')
    )
  );

DROP POLICY IF EXISTS "nomothea_client_releases_read" ON storage.objects;
CREATE POLICY "nomothea_client_releases_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'client-releases'
    AND nomothea_portal.mfa()
    AND EXISTS (
      SELECT 1 FROM nomothea_portal.office_files f
      WHERE f.storage_bucket = 'client-releases'
        AND f.storage_path = storage.objects.name
        AND f.scan_status = 'clean'
        AND (
          nomothea_portal.can_access_matter(f.scope, f.owner_id, f.case_id)
          OR (f.review_status = 'released' AND nomothea_portal.can_access_client_matter(f.scope, f.case_id))
        )
    )
  );

DROP POLICY IF EXISTS "nomothea_client_releases_insert" ON storage.objects;
CREATE POLICY "nomothea_client_releases_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'client-releases'
    AND nomothea_portal.mfa()
    AND EXISTS (
      SELECT 1 FROM nomothea_portal.memberships m
      WHERE m.user_id = auth.uid() AND m.active
        AND m.role IN ('managing_partner', 'admin', 'attorney', 'review_operator')
    )
  );

CREATE TABLE IF NOT EXISTS nomothea_portal.document_review_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  file_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  from_status text NOT NULL,
  to_status text NOT NULL,
  signing_mode text CHECK (signing_mode IS NULL OR signing_mode IN ('wet_ink', 'enf_am_24_10_14_sc')),
  notary_roll_no text,
  enf_reference_no text,
  note text NOT NULL DEFAULT '',
  file_sha256 text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT doc_review_events_file_fkey FOREIGN KEY (scope, owner_id, case_id, file_id)
    REFERENCES nomothea_portal.office_files(scope, owner_id, case_id, id) ON DELETE CASCADE
);

ALTER TABLE nomothea_portal.document_review_events ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_doc_review_events_file ON nomothea_portal.document_review_events (scope, owner_id, case_id, file_id);

CREATE OR REPLACE FUNCTION nomothea_portal.file_register_storage(s text, b jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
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
  IF NOT nomothea_portal.can_access_matter(s, v_owner, v_case) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;
  IF v_bucket = 'client-releases' AND NOT nomothea_portal.can_publish_release(s, v_owner, v_case) THEN
    RAISE EXCEPTION 'Only supervising lawyers may write to client-releases' USING ERRCODE='42501';
  END IF;
  IF v_sha !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Valid 64-char SHA-256 checksum is required' USING ERRCODE='22023'; END IF;

  INSERT INTO nomothea_portal.office_files (
    id, scope, owner_id, case_id, name, mime, content, byte_count, content_sha256,
    folder_tab, storage_bucket, storage_path, scan_status, review_status,
    version_number, parent_file_id, uploaded_by
  )
  VALUES (
    coalesce(nullif(b->>'id', '')::uuid, gen_random_uuid()),
    s, v_owner, v_case, btrim(b->>'name'), btrim(b->>'mime'), NULL, (b->>'byte_count')::integer, v_sha,
    v_folder, v_bucket, btrim(b->>'storage_path'), coalesce(nullif(b->>'scan_status', ''), 'pending_scan'), 'draft',
    coalesce((b->>'version_number')::integer, 1), nullif(b->>'parent_file_id', '')::uuid, auth.uid()
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.file_scan_verdict(s text, target_file uuid, p_status text, p_note text DEFAULT '')
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE v_f nomothea_portal.office_files%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  IF p_status NOT IN ('clean', 'quarantined') THEN RAISE EXCEPTION 'Invalid scan status' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_f FROM nomothea_portal.office_files WHERE id = target_file AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'File not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_f.owner_id, v_f.case_id) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;

  UPDATE nomothea_portal.office_files SET scan_status = p_status WHERE id = v_f.id RETURNING * INTO v_f;
  RETURN to_jsonb(v_f);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.file_review_transition(s text, b jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_file_id uuid := (b->>'file_id')::uuid;
  v_to text := b->>'to_status';
  v_signing_mode text := nullif(b->>'signing_mode', '');
  v_f nomothea_portal.office_files%ROWTYPE;
  v_from text;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_f FROM nomothea_portal.office_files WHERE id = v_file_id AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'File not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_f.owner_id, v_f.case_id) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;

  IF v_f.scan_status <> 'clean' AND v_to IN ('approved_for_signing', 'signed_wet_ink', 'signed_enf', 'released') THEN
    RAISE EXCEPTION 'File must pass clean scan before approval, signing, or release' USING ERRCODE='22023';
  END IF;

  IF v_to IN ('changes_requested', 'approved_for_signing', 'signed_wet_ink', 'signed_enf', 'released')
     AND NOT nomothea_portal.can_sign_or_approve_doc(s, v_f.owner_id, v_f.case_id) THEN
    RAISE EXCEPTION 'Only supervising lawyers may approve, sign, or release legal documents (CPRA)' USING ERRCODE='42501';
  END IF;

  IF v_to = 'signed_enf' AND coalesce(nullif(btrim(b->>'enf_reference_no'), ''), '') = '' THEN
    RAISE EXCEPTION 'SC A.M. 24-10-14-SC ENF reference number is required for electronic notarization' USING ERRCODE='22023';
  END IF;

  v_from := v_f.review_status;

  UPDATE nomothea_portal.office_files
  SET
    review_status = v_to,
    folder_tab = CASE WHEN v_to = 'released' THEN '09_client_releases' ELSE folder_tab END,
    signature_metadata = CASE
      WHEN v_to IN ('signed_wet_ink', 'signed_enf') THEN signature_metadata || jsonb_build_object(
        'signing_mode', coalesce(v_signing_mode, CASE WHEN v_to = 'signed_enf' THEN 'enf_am_24_10_14_sc' ELSE 'wet_ink' END),
        'signed_by', auth.uid(),
        'signed_at', clock_timestamp(),
        'notary_roll_no', nullif(btrim(coalesce(b->>'notary_roll_no', '')), ''),
        'enf_reference_no', nullif(btrim(coalesce(b->>'enf_reference_no', '')), '')
      )
      ELSE signature_metadata
    END
  WHERE id = v_f.id RETURNING * INTO v_f;

  INSERT INTO nomothea_portal.document_review_events (scope, owner_id, case_id, file_id, actor_id, from_status, to_status, signing_mode, notary_roll_no, enf_reference_no, note, file_sha256)
  VALUES (s, v_f.owner_id, v_f.case_id, v_f.id, auth.uid(), v_from, v_to, v_signing_mode, nullif(btrim(coalesce(b->>'notary_roll_no', '')), ''), nullif(btrim(coalesce(b->>'enf_reference_no', '')), ''), coalesce(b->>'note', ''), v_f.content_sha256);

  RETURN to_jsonb(v_f);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.folder_list(s text, target_case uuid, p_folder_tab text DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', f.id, 'case_id', f.case_id, 'name', f.name, 'mime', f.mime,
      'byte_count', coalesce(octet_length(f.content), f.byte_count), 'content_sha256', f.content_sha256,
      'folder_tab', f.folder_tab, 'storage_bucket', f.storage_bucket, 'storage_path', f.storage_path,
      'scan_status', f.scan_status, 'review_status', f.review_status, 'version_number', f.version_number,
      'signature_metadata', f.signature_metadata, 'created_at', f.created_at,
      'review_events', coalesce((SELECT jsonb_agg(to_jsonb(re) ORDER BY re.created_at ASC) FROM nomothea_portal.document_review_events re WHERE re.file_id = f.id), '[]'::jsonb)
    ) ORDER BY f.folder_tab ASC, f.created_at DESC
  ), '[]'::jsonb)
  FROM nomothea_portal.office_files f
  WHERE f.scope = s AND f.case_id = target_case AND (p_folder_tab IS NULL OR f.folder_tab = p_folder_tab)
    AND nomothea_portal.can_access_matter(s, f.owner_id, f.case_id);
$function$;

CREATE OR REPLACE FUNCTION public.nomothea_file_register_storage(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.file_register_storage(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_file_scan_verdict(s text, target_file uuid, p_status text, p_note text DEFAULT '')
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.file_scan_verdict(s, target_file, p_status, p_note); $$;

CREATE OR REPLACE FUNCTION public.nomothea_file_review_transition(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.file_review_transition(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_folder_list(s text, target_case uuid, p_folder_tab text DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.folder_list(s, target_case, p_folder_tab); $$;

DO $$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.nomothea_file_register_storage(text, jsonb)',
    'public.nomothea_file_scan_verdict(text, uuid, text, text)',
    'public.nomothea_file_review_transition(text, jsonb)',
    'public.nomothea_folder_list(text, uuid, text)'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated';
  END LOOP;
END $$;
