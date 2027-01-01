
-- Rullan-Borromeo Law: Module C — Paralegal Mobile Field Logging
-- Supports duplicate-safe offline-sync idempotency, explicit GPS consent, device vs server timestamps,
-- and append-only amendment records (never silently rewrites submitted field evidence).

CREATE TABLE IF NOT EXISTS calibugan_portal.field_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  workstream_id uuid,
  submitted_by uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 128),
  visit_type text NOT NULL CHECK (visit_type IN (
    'agency_filing', 'agency_follow_up', 'court_filing', 'court_hearing_support',
    'client_meeting', 'document_pickup', 'notarial', 'service_of_pleading', 'other'
  )),
  device_recorded_at timestamptz NOT NULL,
  server_confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  location_description text NOT NULL CHECK (length(btrim(location_description)) BETWEEN 1 AND 500),
  gps_consent_granted boolean NOT NULL DEFAULT false,
  gps_lat numeric(9,6),
  gps_lng numeric(9,6),
  contacted_person_or_office text NOT NULL DEFAULT '',
  purpose text NOT NULL CHECK (length(btrim(purpose)) BETWEEN 1 AND 2000),
  requirements_received text NOT NULL DEFAULT '',
  documents_submitted text NOT NULL DEFAULT '',
  official_receipt_or_ref text,
  outcome text NOT NULL DEFAULT '',
  follow_up_required boolean NOT NULL DEFAULT false,
  follow_up_date date,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (
    (gps_lat IS NULL AND gps_lng IS NULL)
    OR (gps_consent_granted = true AND gps_lat BETWEEN -90 AND 90 AND gps_lng BETWEEN -180 AND 180)
  ),
  UNIQUE (submitted_by, idempotency_key),
  FOREIGN KEY (scope, owner_id, case_id) REFERENCES calibugan_portal.office_cases(scope, owner_id, id),
  FOREIGN KEY (scope, submitted_by) REFERENCES calibugan_portal.memberships(scope, user_id),
  FOREIGN KEY (scope, owner_id, case_id, workstream_id)
    REFERENCES calibugan_portal.agency_workstreams(scope, owner_id, case_id, id)
);

CREATE INDEX IF NOT EXISTS idx_field_logs_case
  ON calibugan_portal.field_logs (scope, owner_id, case_id, server_confirmed_at DESC);
CREATE INDEX IF NOT EXISTS idx_field_logs_user
  ON calibugan_portal.field_logs (scope, submitted_by, server_confirmed_at DESC);

CREATE TABLE IF NOT EXISTS calibugan_portal.field_log_amendments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  field_log_id uuid NOT NULL REFERENCES calibugan_portal.field_logs(id) ON DELETE CASCADE,
  amended_by uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  correction_notes text NOT NULL CHECK (length(btrim(correction_notes)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS calibugan_portal.field_log_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  field_log_id uuid NOT NULL REFERENCES calibugan_portal.field_logs(id) ON DELETE CASCADE,
  scope text NOT NULL,
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  file_id uuid NOT NULL,
  attachment_kind text NOT NULL DEFAULT 'evidence' CHECK (attachment_kind IN ('photo', 'receipt', 'document', 'evidence')),
  uploaded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (scope, owner_id, case_id, file_id)
    REFERENCES calibugan_portal.office_files(scope, owner_id, case_id, id)
);

-- Guard: submitted field_logs evidence cannot be silently overwritten or deleted
DROP TRIGGER IF EXISTS trg_immutable_field_logs ON calibugan_portal.field_logs;
CREATE TRIGGER trg_immutable_field_logs
  BEFORE UPDATE OR DELETE ON calibugan_portal.field_logs
  FOR EACH ROW EXECUTE FUNCTION calibugan_portal.block_audit_delete();

DROP TRIGGER IF EXISTS trg_immutable_field_log_amendments ON calibugan_portal.field_log_amendments;
CREATE TRIGGER trg_immutable_field_log_amendments
  BEFORE UPDATE OR DELETE ON calibugan_portal.field_log_amendments
  FOR EACH ROW EXECUTE FUNCTION calibugan_portal.block_audit_delete();

ALTER TABLE calibugan_portal.field_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.field_log_amendments ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.field_log_attachments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON calibugan_portal.field_logs,
  calibugan_portal.field_log_amendments,
  calibugan_portal.field_log_attachments
  FROM PUBLIC, anon, authenticated;

-- Idempotent field log submission (prevents duplicate submissions on retry/reconnect)
CREATE OR REPLACE FUNCTION calibugan_portal.field_log_submit(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  v_owner uuid;
  v_case uuid := (b->>'case_id')::uuid;
  v_idem text := btrim(b->>'idempotency_key');
  v_existing calibugan_portal.field_logs%ROWTYPE;
  v_id uuid;
  v_gps_consent boolean := coalesce((b->>'gps_consent_granted')::boolean, false);
  v_lat numeric(9,6) := CASE WHEN coalesce((b->>'gps_consent_granted')::boolean, false) THEN nullif(b->>'gps_lat', '')::numeric(9,6) ELSE NULL END;
  v_lng numeric(9,6) := CASE WHEN coalesce((b->>'gps_consent_granted')::boolean, false) THEN nullif(b->>'gps_lng', '')::numeric(9,6) ELSE NULL END;
BEGIN
  SELECT owner_id INTO v_owner FROM calibugan_portal.office_cases WHERE id = v_case AND scope = s;
  IF v_owner IS NULL OR NOT calibugan_portal.can_access_matter(s, v_owner, v_case) THEN
    RAISE EXCEPTION 'Matter unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_existing FROM calibugan_portal.field_logs
  WHERE submitted_by = u AND idempotency_key = v_idem;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'id', v_existing.id,
      'duplicate_prevented', true,
      'server_confirmed_at', v_existing.server_confirmed_at
    );
  END IF;

  INSERT INTO calibugan_portal.field_logs(
    scope, owner_id, case_id, workstream_id, submitted_by, idempotency_key,
    visit_type, device_recorded_at, location_description,
    gps_consent_granted, gps_lat, gps_lng,
    contacted_person_or_office, purpose, requirements_received,
    documents_submitted, official_receipt_or_ref, outcome,
    follow_up_required, follow_up_date, notes
  ) VALUES (
    s, v_owner, v_case, nullif(b->>'workstream_id', '')::uuid, u, v_idem,
    b->>'visit_type',
    coalesce(nullif(b->>'device_recorded_at', '')::timestamptz, clock_timestamp()),
    btrim(b->>'location_description'),
    v_gps_consent, v_lat, v_lng,
    coalesce(btrim(b->>'contacted_person_or_office'), ''),
    btrim(b->>'purpose'),
    coalesce(btrim(b->>'requirements_received'), ''),
    coalesce(btrim(b->>'documents_submitted'), ''),
    nullif(btrim(b->>'official_receipt_or_ref'), ''),
    coalesce(btrim(b->>'outcome'), ''),
    coalesce((b->>'follow_up_required')::boolean, false),
    nullif(b->>'follow_up_date', '')::date,
    coalesce(btrim(b->>'notes'), '')
  ) RETURNING id INTO v_id;

  INSERT INTO calibugan_portal.office_events(scope, owner_id, case_id, event, reason)
  VALUES (s, v_owner, v_case, 'field_log.submitted', b->>'visit_type');

  RETURN jsonb_build_object(
    'id', v_id,
    'duplicate_prevented', false,
    'server_confirmed_at', clock_timestamp()
  );
END;
$$;

CREATE OR REPLACE FUNCTION calibugan_portal.field_log_amend(s text, target_log uuid, p_reason text, p_correction text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  fl calibugan_portal.field_logs%ROWTYPE;
  v_aid bigint;
BEGIN
  SELECT * INTO fl FROM calibugan_portal.field_logs WHERE id = target_log AND scope = s;
  IF NOT FOUND OR NOT calibugan_portal.can_access_matter(s, fl.owner_id, fl.case_id) THEN
    RAISE EXCEPTION 'Field log unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;
  INSERT INTO calibugan_portal.field_log_amendments(field_log_id, amended_by, reason, correction_notes)
  VALUES (target_log, u, btrim(p_reason), btrim(p_correction))
  RETURNING id INTO v_aid;

  RETURN jsonb_build_object('amendment_id', v_aid, 'field_log_id', target_log);
END;
$$;

REVOKE ALL ON FUNCTION calibugan_portal.field_log_submit(text, jsonb),
  calibugan_portal.field_log_amend(text, uuid, text, text)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION calibugan_portal.field_log_submit(text, jsonb),
  calibugan_portal.field_log_amend(text, uuid, text, text)
  TO authenticated;
