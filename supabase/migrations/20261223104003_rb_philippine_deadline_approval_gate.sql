
-- Rullan-Borromeo Law: Critical Module — Philippine Deadline & Holiday Approval Gate
-- Extends existing calibugan_portal.office_work; NEVER creates a competing deadline table.
-- Database-level trigger strictly prevents unapproved or stale deadlines from entering Google Calendar sync.

CREATE TABLE IF NOT EXISTS calibugan_portal.ph_calendar_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_code text NOT NULL UNIQUE,
  calendar_year integer NOT NULL,
  source_name text NOT NULL,
  source_url text,
  published_date date,
  retrieved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  notes text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS calibugan_portal.ph_calendar_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_version_id uuid NOT NULL REFERENCES calibugan_portal.ph_calendar_versions(id) ON DELETE RESTRICT,
  entry_date date NOT NULL,
  name text NOT NULL,
  entry_type text NOT NULL CHECK (entry_type IN (
    'regular_holiday',
    'special_non_working_day',
    'special_working_day',
    'local_holiday',
    'court_suspension',
    'agency_suspension',
    'emergency_closure'
  )),
  jurisdiction_scope text NOT NULL DEFAULT 'nationwide',
  affected_agency text,
  affects_working_days boolean NOT NULL DEFAULT true,
  affects_calendar_days boolean NOT NULL DEFAULT false,
  source_citation text NOT NULL,
  UNIQUE (calendar_version_id, entry_date, entry_type, jurisdiction_scope, name)
);

CREATE INDEX IF NOT EXISTS idx_ph_calendar_entries_date
  ON calibugan_portal.ph_calendar_entries (entry_date, entry_type);

-- Seed verified 2026 Philippine national holiday calendar (Proclamation No. 1006, s. 2025; 1189, s. 2026; 1264, s. 2026)
DO $$
DECLARE v_cal uuid;
BEGIN
  INSERT INTO calibugan_portal.ph_calendar_versions(version_code, calendar_year, source_name, source_url, published_date, notes)
  VALUES (
    'PH-2026-v1',
    2026,
    'Proclamation No. 1006, s. 2025; Proclamation No. 1189, s. 2026; Proclamation No. 1264, s. 2026',
    'https://lawphil.net/executive/proc/proc2025/proc_1006_2025.html',
    '2025-09-03',
    'Nationwide regular holidays, special non-working days, and special working day for 2026. Local holidays, court suspensions, and agency closures must be added separately when officially issued.'
  )
  ON CONFLICT (version_code) DO UPDATE SET source_name = EXCLUDED.source_name
  RETURNING id INTO v_cal;

  INSERT INTO calibugan_portal.ph_calendar_entries(calendar_version_id, entry_date, name, entry_type, affects_working_days, affects_calendar_days, source_citation) VALUES
    (v_cal, '2026-01-01', 'New Year''s Day', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-02-17', 'Chinese New Year', 'special_non_working_day', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-02-25', 'EDSA People Power Revolution Anniversary', 'special_working_day', false, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-03-20', 'Eid''l Fitr (Feast of Ramadhan)', 'regular_holiday', true, false, 'Proclamation No. 1189, s. 2026'),
    (v_cal, '2026-04-02', 'Maundy Thursday', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-04-03', 'Good Friday', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-04-04', 'Black Saturday', 'special_non_working_day', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-04-09', 'Araw ng Kagitingan', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-05-01', 'Labor Day', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-05-27', 'Eid''l Adha (Feast of Sacrifice)', 'regular_holiday', true, false, 'Proclamation No. 1264, s. 2026'),
    (v_cal, '2026-06-12', 'Independence Day', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-08-21', 'Ninoy Aquino Day', 'special_non_working_day', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-08-31', 'National Heroes Day', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-11-01', 'All Saints'' Day', 'special_non_working_day', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-11-02', 'All Souls'' Day', 'special_non_working_day', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-11-30', 'Bonifacio Day', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-12-08', 'Feast of the Immaculate Conception of Mary', 'special_non_working_day', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-12-24', 'Christmas Eve', 'special_non_working_day', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-12-25', 'Christmas Day', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-12-30', 'Rizal Day', 'regular_holiday', true, false, 'Proclamation No. 1006, s. 2025'),
    (v_cal, '2026-12-31', 'Last Day of the Year', 'special_non_working_day', true, false, 'Proclamation No. 1006, s. 2025')
  ON CONFLICT DO NOTHING;
END $$;

-- Versioned deadline computations bound to existing office_work rows
CREATE TABLE IF NOT EXISTS calibugan_portal.deadline_computations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  work_id uuid NOT NULL,
  version_number integer NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  is_current boolean NOT NULL DEFAULT true,
  deadline_type text NOT NULL,
  source_document_ref text NOT NULL CHECK (length(btrim(source_document_ref)) BETWEEN 1 AND 1000),
  source_date date NOT NULL,
  period_count integer NOT NULL DEFAULT 0 CHECK (period_count >= 0 AND period_count <= 3650),
  day_count_mode text NOT NULL CHECK (day_count_mode IN ('calendar_days', 'working_days', 'manual_lawyer_override')),
  governing_rule text NOT NULL CHECK (length(btrim(governing_rule)) BETWEEN 1 AND 500),
  proposed_due_date date NOT NULL,
  holiday_adjustments jsonb NOT NULL DEFAULT '[]'::jsonb,
  weekend_adjustments jsonb NOT NULL DEFAULT '[]'::jsonb,
  suspension_info jsonb NOT NULL DEFAULT '[]'::jsonb,
  explanation text NOT NULL,
  confidence text NOT NULL DEFAULT 'needs_verification' CHECK (confidence IN ('high', 'needs_verification', 'uncertain')),
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  calendar_version_id uuid REFERENCES calibugan_portal.ph_calendar_versions(id),
  payload_sha256 text NOT NULL,
  state text NOT NULL DEFAULT 'pending_lawyer_approval' CHECK (state IN (
    'proposed',
    'computed',
    'needs_verification',
    'pending_lawyer_approval',
    'approved',
    'rejected',
    'superseded',
    'cancelled',
    'sync_pending',
    'synced',
    'sync_failed'
  )),
  proposed_by uuid NOT NULL,
  override_reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (work_id, version_number),
  FOREIGN KEY (scope, owner_id, case_id) REFERENCES calibugan_portal.office_cases(scope, owner_id, id),
  FOREIGN KEY (scope, owner_id, work_id) REFERENCES calibugan_portal.office_work(scope, owner_id, id)
);

CREATE INDEX IF NOT EXISTS idx_deadline_computations_queue
  ON calibugan_portal.deadline_computations (scope, owner_id, state, is_current);

-- Append-only lawyer approvals/rejections bound to exact version + SHA-256 hash
CREATE TABLE IF NOT EXISTS calibugan_portal.deadline_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  computation_id uuid NOT NULL REFERENCES calibugan_portal.deadline_computations(id) ON DELETE RESTRICT,
  work_id uuid NOT NULL,
  version_number integer NOT NULL,
  bound_payload_sha256 text NOT NULL,
  reviewer_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected')),
  review_note text NOT NULL DEFAULT '',
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Google Calendar sync ledger (STRICTLY guarded by database trigger!)
CREATE TABLE IF NOT EXISTS calibugan_portal.deadline_calendar_sync (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  computation_id uuid NOT NULL REFERENCES calibugan_portal.deadline_computations(id) ON DELETE RESTRICT,
  work_id uuid NOT NULL,
  approval_id uuid NOT NULL REFERENCES calibugan_portal.deadline_approvals(id) ON DELETE RESTRICT,
  bound_payload_sha256 text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  lawyer_account_id uuid NOT NULL,
  google_calendar_id text,
  google_event_id text,
  sync_status text NOT NULL DEFAULT 'sync_pending' CHECK (sync_status IN ('sync_pending', 'synced', 'sync_failed', 'revoked')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Stamp canonical payload SHA-256 on insert
CREATE OR REPLACE FUNCTION calibugan_portal.stamp_deadline_payload_hash()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.payload_sha256 := encode(sha256(convert_to(
    concat_ws('|',
      NEW.work_id::text,
      NEW.version_number::text,
      NEW.source_document_ref,
      NEW.source_date::text,
      NEW.period_count::text,
      NEW.day_count_mode,
      NEW.governing_rule,
      NEW.proposed_due_date::text
    ), 'UTF8'
  )), 'hex');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_deadline_hash ON calibugan_portal.deadline_computations;
CREATE TRIGGER trg_stamp_deadline_hash
  BEFORE INSERT ON calibugan_portal.deadline_computations
  FOR EACH ROW EXECUTE FUNCTION calibugan_portal.stamp_deadline_payload_hash();

-- CRITICAL SECURITY TRIGGER:
-- Physically blocks ANY Calendar sync row unless backed by a current, exact-hash, lawyer-only approval!
CREATE OR REPLACE FUNCTION calibugan_portal.enforce_calendar_sync_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  comp calibugan_portal.deadline_computations%ROWTYPE;
  appr calibugan_portal.deadline_approvals%ROWTYPE;
  reviewer_role text;
BEGIN
  IF NEW.sync_status IN ('sync_pending', 'synced') THEN
    SELECT * INTO comp FROM calibugan_portal.deadline_computations WHERE id = NEW.computation_id;
    IF NOT FOUND OR comp.is_current = false THEN
      RAISE EXCEPTION 'BLOCKED: Cannot sync superseded or missing deadline computation to Google Calendar' USING ERRCODE = '42501';
    END IF;
    IF comp.state IN ('rejected', 'superseded', 'cancelled', 'proposed', 'computed', 'needs_verification', 'pending_lawyer_approval') THEN
      RAISE EXCEPTION 'BLOCKED: Deadline is not approved for Google Calendar synchronization (state=%)', comp.state USING ERRCODE = '42501';
    END IF;

    SELECT * INTO appr FROM calibugan_portal.deadline_approvals WHERE id = NEW.approval_id;
    IF NOT FOUND OR appr.decision <> 'approved' OR appr.computation_id <> comp.id OR appr.version_number <> comp.version_number THEN
      RAISE EXCEPTION 'BLOCKED: Missing or mismatched lawyer approval record' USING ERRCODE = '42501';
    END IF;
    IF appr.bound_payload_sha256 <> comp.payload_sha256 OR NEW.bound_payload_sha256 <> comp.payload_sha256 THEN
      RAISE EXCEPTION 'BLOCKED: Stale approval — deadline material fields changed after lawyer approval' USING ERRCODE = '42501';
    END IF;

    SELECT role INTO reviewer_role FROM calibugan_portal.memberships
    WHERE scope = comp.scope AND user_id = appr.reviewer_id AND active;
    IF reviewer_role NOT IN ('attorney', 'review_operator', 'associate') THEN
      RAISE EXCEPTION 'BLOCKED: Approval was not granted by an authorized lawyer' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_calendar_sync_approval ON calibugan_portal.deadline_calendar_sync;
CREATE TRIGGER trg_enforce_calendar_sync_approval
  BEFORE INSERT OR UPDATE ON calibugan_portal.deadline_calendar_sync
  FOR EACH ROW EXECUTE FUNCTION calibugan_portal.enforce_calendar_sync_approval();

DROP TRIGGER IF EXISTS trg_immutable_deadline_approvals ON calibugan_portal.deadline_approvals;
CREATE TRIGGER trg_immutable_deadline_approvals
  BEFORE UPDATE OR DELETE ON calibugan_portal.deadline_approvals
  FOR EACH ROW EXECUTE FUNCTION calibugan_portal.block_audit_delete();

ALTER TABLE calibugan_portal.ph_calendar_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.ph_calendar_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.deadline_computations ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.deadline_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.deadline_calendar_sync ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON calibugan_portal.ph_calendar_versions,
  calibugan_portal.ph_calendar_entries,
  calibugan_portal.deadline_computations,
  calibugan_portal.deadline_approvals,
  calibugan_portal.deadline_calendar_sync
  FROM PUBLIC, anon, authenticated;

-- RPC: Propose & compute deadline (marks any older version superseded; NEVER sets approved!)
CREATE OR REPLACE FUNCTION calibugan_portal.deadline_propose(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  w calibugan_portal.office_work%ROWTYPE;
  v_work uuid := (b->>'work_id')::uuid;
  v_source_date date := (b->>'source_date')::date;
  v_period integer := coalesce((b->>'period_count')::integer, 0);
  v_mode text := coalesce(b->>'day_count_mode', 'calendar_days');
  v_due date;
  v_days_added integer := 0;
  v_hols jsonb := '[]'::jsonb;
  v_wknds jsonb := '[]'::jsonb;
  v_cal_id uuid;
  v_ver integer;
  v_comp_id uuid;
  v_is_non_work boolean;
  v_hol_name text;
BEGIN
  SELECT * INTO w FROM calibugan_portal.office_work WHERE id = v_work AND scope = s;
  IF NOT FOUND OR NOT calibugan_portal.can_access_matter(s, w.owner_id, w.case_id) THEN
    RAISE EXCEPTION 'Work item unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_cal_id FROM calibugan_portal.ph_calendar_versions
  WHERE is_active = true AND calendar_year = extract(year from v_source_date)::integer
  ORDER BY retrieved_at DESC LIMIT 1;

  v_due := v_source_date;
  IF v_mode = 'manual_lawyer_override' THEN
    IF NOT calibugan_portal.can_approve_deadline(s, w.owner_id, w.case_id) THEN
      RAISE EXCEPTION 'Only an authorized lawyer can enter a manual deadline override' USING ERRCODE = '42501';
    END IF;
    v_due := (b->>'proposed_due_date')::date;
  ELSIF v_mode = 'calendar_days' THEN
    v_due := v_source_date + v_period;
    -- Roll forward if final day lands on weekend or working-day-affecting holiday
    LOOP
      SELECT name INTO v_hol_name FROM calibugan_portal.ph_calendar_entries
      WHERE entry_date = v_due AND affects_working_days = true
        AND (calendar_version_id = v_cal_id OR v_cal_id IS NULL) LIMIT 1;
      IF extract(dow from v_due) IN (0, 6) THEN
        v_wknds := v_wknds || to_jsonb(v_due::text);
        v_due := v_due + 1;
      ELSIF v_hol_name IS NOT NULL THEN
        v_hols := v_hols || jsonb_build_object('date', v_due::text, 'name', v_hol_name);
        v_due := v_due + 1;
      ELSE
        EXIT;
      END IF;
    END LOOP;
  ELSIF v_mode = 'working_days' THEN
    WHILE v_days_added < v_period LOOP
      v_due := v_due + 1;
      SELECT name INTO v_hol_name FROM calibugan_portal.ph_calendar_entries
      WHERE entry_date = v_due AND affects_working_days = true
        AND (calendar_version_id = v_cal_id OR v_cal_id IS NULL) LIMIT 1;
      IF extract(dow from v_due) IN (0, 6) THEN
        v_wknds := v_wknds || to_jsonb(v_due::text);
      ELSIF v_hol_name IS NOT NULL THEN
        v_hols := v_hols || jsonb_build_object('date', v_due::text, 'name', v_hol_name);
      ELSE
        v_days_added := v_days_added + 1;
      END IF;
    END LOOP;
  END IF;

  -- Mark previous versions superseded and invalidate prior approval state!
  UPDATE calibugan_portal.deadline_computations
  SET is_current = false, state = CASE WHEN state IN ('approved', 'sync_pending', 'synced') THEN 'superseded' ELSE state END
  WHERE work_id = v_work AND is_current = true;

  SELECT coalesce(max(version_number), 0) + 1 INTO v_ver
  FROM calibugan_portal.deadline_computations WHERE work_id = v_work;

  INSERT INTO calibugan_portal.deadline_computations(
    scope, owner_id, case_id, work_id, version_number, is_current,
    deadline_type, source_document_ref, source_date, period_count, day_count_mode,
    governing_rule, proposed_due_date, holiday_adjustments, weekend_adjustments,
    explanation, confidence, calendar_version_id, payload_sha256,
    state, proposed_by, override_reason
  ) VALUES (
    s, w.owner_id, w.case_id, v_work, v_ver, true,
    coalesce(b->>'deadline_type', 'filing_deadline'),
    btrim(b->>'source_document_ref'), v_source_date, v_period, v_mode,
    btrim(b->>'governing_rule'), v_due, v_hols, v_wknds,
    coalesce(nullif(btrim(b->>'explanation'), ''), 'Computed under ' || v_mode || ' from ' || v_source_date::text || '; pending lawyer verification and approval.'),
    CASE WHEN v_cal_id IS NULL THEN 'needs_verification' ELSE coalesce(b->>'confidence', 'needs_verification') END,
    v_cal_id, '',
    'pending_lawyer_approval', u, nullif(btrim(b->>'override_reason'), '')
  ) RETURNING id INTO v_comp_id;

  -- Update office_work to 'proposed' (never 'confirmed' automatically!)
  UPDATE calibugan_portal.office_work SET state = 'proposed', due = v_due, updated_at = clock_timestamp()
  WHERE id = v_work;

  INSERT INTO calibugan_portal.office_events(scope, owner_id, case_id, event, reason)
  VALUES (s, w.owner_id, w.case_id, 'deadline.proposed', 'v' || v_ver::text || ' due ' || v_due::text);

  RETURN jsonb_build_object('computation_id', v_comp_id, 'version_number', v_ver, 'proposed_due_date', v_due, 'state', 'pending_lawyer_approval');
END;
$$;

-- RPC: Explicit lawyer approval bound to exact computation_id & expected_payload_sha256
CREATE OR REPLACE FUNCTION calibugan_portal.deadline_approve(s text, target_computation uuid, expected_payload_sha256 text, p_note text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  comp calibugan_portal.deadline_computations%ROWTYPE;
  v_appr_id uuid;
BEGIN
  SELECT * INTO comp FROM calibugan_portal.deadline_computations WHERE id = target_computation AND scope = s FOR UPDATE;
  IF NOT FOUND OR NOT calibugan_portal.can_approve_deadline(s, comp.owner_id, comp.case_id) THEN
    RAISE EXCEPTION 'Only an authorized lawyer can approve a deadline for Google Calendar sync' USING ERRCODE = '42501';
  END IF;
  IF NOT comp.is_current OR comp.state NOT IN ('pending_lawyer_approval', 'needs_verification', 'computed') THEN
    RAISE EXCEPTION 'Deadline computation is not in an approvable current state' USING ERRCODE = '40001';
  END IF;
  IF comp.payload_sha256 <> expected_payload_sha256 THEN
    RAISE EXCEPTION 'Stale hash: deadline changed before approval; refresh and review again' USING ERRCODE = '40001';
  END IF;

  INSERT INTO calibugan_portal.deadline_approvals(computation_id, work_id, version_number, bound_payload_sha256, reviewer_id, decision, review_note)
  VALUES (comp.id, comp.work_id, comp.version_number, comp.payload_sha256, u, 'approved', btrim(coalesce(p_note, '')))
  RETURNING id INTO v_appr_id;

  UPDATE calibugan_portal.deadline_computations SET state = 'approved' WHERE id = comp.id;
  UPDATE calibugan_portal.office_work SET state = 'confirmed', due = comp.proposed_due_date, updated_at = clock_timestamp()
  WHERE id = comp.work_id;

  INSERT INTO calibugan_portal.office_events(scope, owner_id, case_id, event, reason)
  VALUES (s, comp.owner_id, comp.case_id, 'deadline.approved', 'v' || comp.version_number::text || ' approved for Calendar sync');

  RETURN jsonb_build_object('approval_id', v_appr_id, 'computation_id', comp.id, 'state', 'approved');
END;
$$;

-- RPC: Explicit lawyer rejection
CREATE OR REPLACE FUNCTION calibugan_portal.deadline_reject(s text, target_computation uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  comp calibugan_portal.deadline_computations%ROWTYPE;
  v_appr_id uuid;
BEGIN
  SELECT * INTO comp FROM calibugan_portal.deadline_computations WHERE id = target_computation AND scope = s FOR UPDATE;
  IF NOT FOUND OR NOT calibugan_portal.can_approve_deadline(s, comp.owner_id, comp.case_id) THEN
    RAISE EXCEPTION 'Only an authorized lawyer can reject a deadline' USING ERRCODE = '42501';
  END IF;
  INSERT INTO calibugan_portal.deadline_approvals(computation_id, work_id, version_number, bound_payload_sha256, reviewer_id, decision, review_note)
  VALUES (comp.id, comp.work_id, comp.version_number, comp.payload_sha256, u, 'rejected', btrim(p_reason))
  RETURNING id INTO v_appr_id;
  UPDATE calibugan_portal.deadline_computations SET state = 'rejected' WHERE id = comp.id;
  RETURN jsonb_build_object('approval_id', v_appr_id, 'computation_id', comp.id, 'state', 'rejected');
END;
$$;

-- RPC: Server-side guarded Calendar sync initiation (enforces idempotency + exact current approval!)
CREATE OR REPLACE FUNCTION calibugan_portal.deadline_begin_calendar_sync(s text, target_computation uuid, p_idempotency_key text, p_google_calendar_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  comp calibugan_portal.deadline_computations%ROWTYPE;
  appr calibugan_portal.deadline_approvals%ROWTYPE;
  existing calibugan_portal.deadline_calendar_sync%ROWTYPE;
  v_sync_id uuid;
BEGIN
  SELECT * INTO existing FROM calibugan_portal.deadline_calendar_sync WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object('sync_id', existing.id, 'status', existing.sync_status, 'google_event_id', existing.google_event_id, 'duplicate_prevented', true);
  END IF;

  SELECT * INTO comp FROM calibugan_portal.deadline_computations WHERE id = target_computation AND scope = s;
  IF NOT FOUND OR NOT calibugan_portal.is_firm_lawyer(s, comp.owner_id) THEN
    RAISE EXCEPTION 'Only the authorized lawyer can initiate Google Calendar sync' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO appr FROM calibugan_portal.deadline_approvals
  WHERE computation_id = comp.id AND decision = 'approved' AND bound_payload_sha256 = comp.payload_sha256
  ORDER BY decided_at DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BLOCKED: No current lawyer approval exists for this deadline version' USING ERRCODE = '42501';
  END IF;

  INSERT INTO calibugan_portal.deadline_calendar_sync(
    computation_id, work_id, approval_id, bound_payload_sha256,
    idempotency_key, lawyer_account_id, google_calendar_id, sync_status, attempts
  ) VALUES (
    comp.id, comp.work_id, appr.id, comp.payload_sha256,
    p_idempotency_key, u, p_google_calendar_id, 'sync_pending', 1
  ) RETURNING id INTO v_sync_id;

  UPDATE calibugan_portal.deadline_computations SET state = 'sync_pending' WHERE id = comp.id;

  RETURN jsonb_build_object('sync_id', v_sync_id, 'status', 'sync_pending', 'duplicate_prevented', false);
END;
$$;

REVOKE ALL ON FUNCTION calibugan_portal.deadline_propose(text, jsonb),
  calibugan_portal.deadline_approve(text, uuid, text, text),
  calibugan_portal.deadline_reject(text, uuid, text),
  calibugan_portal.deadline_begin_calendar_sync(text, uuid, text, text)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION calibugan_portal.deadline_propose(text, jsonb),
  calibugan_portal.deadline_approve(text, uuid, text, text),
  calibugan_portal.deadline_reject(text, uuid, text),
  calibugan_portal.deadline_begin_calendar_sync(text, uuid, text, text)
  TO authenticated;
