
-- Rullan-Borromeo Law: Module A — Multi-Agency Workstream Management
-- Multiple independent agency workstreams belong to one matter; an agency never owns the matter.

CREATE TABLE IF NOT EXISTS calibugan_portal.agency_workstreams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  agency_name text NOT NULL CHECK (length(btrim(agency_name)) BETWEEN 1 AND 200),
  agency_type text NOT NULL CHECK (agency_type IN ('national_agency', 'lgu', 'regulatory_body', 'court', 'office', 'private_counterparty', 'other')),
  responsible_lawyer_id uuid NOT NULL,
  assigned_paralegal_id uuid,
  status text NOT NULL DEFAULT 'not_started' CHECK (status IN (
    'not_started',
    'requirements_gathering',
    'documents_preparing',
    'ready_for_submission',
    'submitted',
    'awaiting_response',
    'additional_requirements',
    'for_follow_up',
    'approved_completed',
    'rejected',
    'on_hold',
    'escalated'
  )),
  official_reference_no text,
  submitted_on date,
  due_date date,
  requirements_summary text NOT NULL DEFAULT '',
  is_blocked boolean NOT NULL DEFAULT false,
  is_escalated boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (scope, owner_id, case_id, id),
  FOREIGN KEY (scope, owner_id, case_id) REFERENCES calibugan_portal.office_cases(scope, owner_id, id),
  FOREIGN KEY (scope, responsible_lawyer_id) REFERENCES calibugan_portal.memberships(scope, user_id),
  FOREIGN KEY (scope, assigned_paralegal_id) REFERENCES calibugan_portal.memberships(scope, user_id),
  FOREIGN KEY (scope, created_by) REFERENCES calibugan_portal.memberships(scope, user_id)
);

CREATE INDEX IF NOT EXISTS idx_agency_workstreams_case
  ON calibugan_portal.agency_workstreams (scope, owner_id, case_id, status);
CREATE INDEX IF NOT EXISTS idx_agency_workstreams_due
  ON calibugan_portal.agency_workstreams (scope, owner_id, due_date);
CREATE INDEX IF NOT EXISTS idx_agency_workstreams_paralegal
  ON calibugan_portal.agency_workstreams (scope, assigned_paralegal_id);

CREATE TABLE IF NOT EXISTS calibugan_portal.agency_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  workstream_id uuid NOT NULL,
  contact_name text NOT NULL CHECK (length(btrim(contact_name)) BETWEEN 1 AND 160),
  office_unit text NOT NULL DEFAULT '',
  contact_details text NOT NULL DEFAULT '' CHECK (length(contact_details) <= 1000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (scope, owner_id, case_id, workstream_id)
    REFERENCES calibugan_portal.agency_workstreams(scope, owner_id, case_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS calibugan_portal.agency_workstream_dependencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  workstream_id uuid NOT NULL,
  depends_on_workstream_id uuid NOT NULL,
  note text NOT NULL DEFAULT '',
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (workstream_id, depends_on_workstream_id),
  CHECK (workstream_id <> depends_on_workstream_id),
  FOREIGN KEY (scope, owner_id, case_id, workstream_id)
    REFERENCES calibugan_portal.agency_workstreams(scope, owner_id, case_id, id) ON DELETE CASCADE,
  FOREIGN KEY (scope, owner_id, case_id, depends_on_workstream_id)
    REFERENCES calibugan_portal.agency_workstreams(scope, owner_id, case_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS calibugan_portal.agency_workstream_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scope text NOT NULL,
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  workstream_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'created', 'status_changed', 'reassigned', 'submission_recorded',
    'response_recorded', 'correspondence', 'follow_up', 'appointment',
    'requirement_added', 'document_attached', 'dependency_added', 'escalated', 'note'
  )),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 1 AND 4000),
  official_reference_no text,
  event_date date,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (scope, owner_id, case_id, workstream_id)
    REFERENCES calibugan_portal.agency_workstreams(scope, owner_id, case_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ws_events_ws
  ON calibugan_portal.agency_workstream_events (workstream_id, created_at DESC);

CREATE TABLE IF NOT EXISTS calibugan_portal.agency_workstream_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  workstream_id uuid NOT NULL,
  file_id uuid,
  google_ref_id uuid,
  note text NOT NULL DEFAULT '',
  attached_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((file_id IS NOT NULL) <> (google_ref_id IS NOT NULL)),
  FOREIGN KEY (scope, owner_id, case_id, workstream_id)
    REFERENCES calibugan_portal.agency_workstreams(scope, owner_id, case_id, id) ON DELETE CASCADE,
  FOREIGN KEY (scope, owner_id, case_id, file_id)
    REFERENCES calibugan_portal.office_files(scope, owner_id, case_id, id)
);

ALTER TABLE calibugan_portal.agency_workstreams ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.agency_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.agency_workstream_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.agency_workstream_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.agency_workstream_documents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON calibugan_portal.agency_workstreams,
  calibugan_portal.agency_contacts,
  calibugan_portal.agency_workstream_dependencies,
  calibugan_portal.agency_workstream_events,
  calibugan_portal.agency_workstream_documents
  FROM PUBLIC, anon, authenticated;

-- Create workstream (authorized matter access)
CREATE OR REPLACE FUNCTION calibugan_portal.workstream_create(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  v_owner uuid;
  v_case uuid := (b->>'case_id')::uuid;
  v_id uuid := coalesce((b->>'id')::uuid, gen_random_uuid());
  v_paralegal uuid := nullif(b->>'assigned_paralegal_id', '')::uuid;
  v_lawyer uuid;
BEGIN
  SELECT owner_id INTO v_owner FROM calibugan_portal.office_cases WHERE id = v_case AND scope = s;
  IF v_owner IS NULL OR NOT calibugan_portal.can_access_matter(s, v_owner, v_case) THEN
    RAISE EXCEPTION 'Matter unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;
  v_lawyer := coalesce(nullif(b->>'responsible_lawyer_id', '')::uuid, v_owner);

  INSERT INTO calibugan_portal.agency_workstreams(
    id, scope, owner_id, case_id, title, agency_name, agency_type,
    responsible_lawyer_id, assigned_paralegal_id, status,
    official_reference_no, submitted_on, due_date, requirements_summary, created_by
  ) VALUES (
    v_id, s, v_owner, v_case,
    btrim(b->>'title'), btrim(b->>'agency_name'), coalesce(b->>'agency_type', 'national_agency'),
    v_lawyer, v_paralegal, coalesce(b->>'status', 'not_started'),
    nullif(btrim(b->>'official_reference_no'), ''),
    nullif(b->>'submitted_on', '')::date,
    nullif(b->>'due_date', '')::date,
    coalesce(btrim(b->>'requirements_summary'), ''),
    u
  );

  INSERT INTO calibugan_portal.agency_workstream_events(
    scope, owner_id, case_id, workstream_id, actor_id, event_type, summary, official_reference_no
  ) VALUES (
    s, v_owner, v_case, v_id, u, 'created',
    'Workstream created for ' || btrim(b->>'agency_name'),
    nullif(btrim(b->>'official_reference_no'), '')
  );

  INSERT INTO calibugan_portal.office_events(scope, owner_id, case_id, event, reason)
  VALUES (s, v_owner, v_case, 'workstream.created', btrim(b->>'agency_name'));

  RETURN jsonb_build_object('id', v_id, 'case_id', v_case, 'status', coalesce(b->>'status', 'not_started'));
END;
$$;

-- Update workstream status / details / reassignment (only lawyer can reassign)
CREATE OR REPLACE FUNCTION calibugan_portal.workstream_update(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  ws calibugan_portal.agency_workstreams%ROWTYPE;
  v_id uuid := (b->>'id')::uuid;
  v_new_status text := nullif(b->>'status', '');
  v_new_paralegal uuid := nullif(b->>'assigned_paralegal_id', '')::uuid;
  v_reassigning boolean := (b ? 'assigned_paralegal_id' OR b ? 'responsible_lawyer_id');
BEGIN
  SELECT * INTO ws FROM calibugan_portal.agency_workstreams WHERE id = v_id AND scope = s FOR UPDATE;
  IF NOT FOUND OR NOT calibugan_portal.can_access_matter(s, ws.owner_id, ws.case_id) THEN
    RAISE EXCEPTION 'Workstream unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;
  IF v_reassigning AND NOT calibugan_portal.is_firm_lawyer(s, ws.owner_id) THEN
    RAISE EXCEPTION 'Only an authorized lawyer can reassign workstream responsibility' USING ERRCODE = '42501';
  END IF;

  UPDATE calibugan_portal.agency_workstreams SET
    status = coalesce(v_new_status, status),
    official_reference_no = coalesce(nullif(btrim(b->>'official_reference_no'), ''), official_reference_no),
    submitted_on = coalesce(nullif(b->>'submitted_on', '')::date, submitted_on),
    due_date = CASE WHEN b ? 'due_date' THEN nullif(b->>'due_date', '')::date ELSE due_date END,
    requirements_summary = CASE WHEN b ? 'requirements_summary' THEN coalesce(btrim(b->>'requirements_summary'), '') ELSE requirements_summary END,
    is_blocked = coalesce((b->>'is_blocked')::boolean, is_blocked),
    is_escalated = coalesce((b->>'is_escalated')::boolean, (v_new_status = 'escalated'), is_escalated),
    assigned_paralegal_id = CASE WHEN b ? 'assigned_paralegal_id' THEN v_new_paralegal ELSE assigned_paralegal_id END,
    responsible_lawyer_id = CASE WHEN b ? 'responsible_lawyer_id' THEN coalesce(nullif(b->>'responsible_lawyer_id', '')::uuid, responsible_lawyer_id) ELSE responsible_lawyer_id END,
    updated_at = clock_timestamp()
  WHERE id = v_id;

  INSERT INTO calibugan_portal.agency_workstream_events(
    scope, owner_id, case_id, workstream_id, actor_id, event_type, summary, official_reference_no
  ) VALUES (
    s, ws.owner_id, ws.case_id, v_id, u,
    CASE WHEN v_reassigning THEN 'reassigned' ELSE 'status_changed' END,
    coalesce(nullif(btrim(b->>'note'), ''), 'Status updated to ' || coalesce(v_new_status, ws.status)),
    nullif(btrim(b->>'official_reference_no'), '')
  );

  RETURN jsonb_build_object('id', v_id, 'status', coalesce(v_new_status, ws.status));
END;
$$;

-- Append event / correspondence / submission / follow-up
CREATE OR REPLACE FUNCTION calibugan_portal.workstream_add_event(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  ws calibugan_portal.agency_workstreams%ROWTYPE;
  v_eid bigint;
BEGIN
  SELECT * INTO ws FROM calibugan_portal.agency_workstreams WHERE id = (b->>'workstream_id')::uuid AND scope = s;
  IF NOT FOUND OR NOT calibugan_portal.can_access_matter(s, ws.owner_id, ws.case_id) THEN
    RAISE EXCEPTION 'Workstream unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;

  INSERT INTO calibugan_portal.agency_workstream_events(
    scope, owner_id, case_id, workstream_id, actor_id, event_type, summary, official_reference_no, event_date, metadata
  ) VALUES (
    s, ws.owner_id, ws.case_id, ws.id, u, b->>'event_type',
    btrim(b->>'summary'), nullif(btrim(b->>'official_reference_no'), ''),
    nullif(b->>'event_date', '')::date, coalesce(b->'metadata', '{}'::jsonb)
  ) RETURNING id INTO v_eid;

  UPDATE calibugan_portal.agency_workstreams SET updated_at = clock_timestamp() WHERE id = ws.id;
  RETURN jsonb_build_object('event_id', v_eid, 'workstream_id', ws.id);
END;
$$;

-- List workstreams with filters + consolidated matter status
CREATE OR REPLACE FUNCTION calibugan_portal.workstream_list(s text, filters jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  v_case uuid := nullif(filters->>'case_id', '')::uuid;
  v_agency text := nullif(btrim(filters->>'agency_name'), '');
  v_status text := nullif(btrim(filters->>'status'), '');
  v_assignee uuid := nullif(filters->>'assigned_paralegal_id', '')::uuid;
  v_due_before date := nullif(filters->>'due_before', '')::date;
BEGIN
  IF NOT calibugan_portal.mfa() THEN
    RAISE EXCEPTION 'MFA authentication required' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(to_jsonb(w) ORDER BY w.due_date NULLS LAST, w.updated_at DESC)
    FROM calibugan_portal.agency_workstreams w
    WHERE w.scope = s
      AND calibugan_portal.can_access_matter(s, w.owner_id, w.case_id)
      AND (v_case IS NULL OR w.case_id = v_case)
      AND (v_agency IS NULL OR w.agency_name ILIKE '%' || v_agency || '%')
      AND (v_status IS NULL OR w.status = v_status)
      AND (v_assignee IS NULL OR w.assigned_paralegal_id = v_assignee)
      AND (v_due_before IS NULL OR w.due_date <= v_due_before)
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION calibugan_portal.matter_consolidated_status(s text, target_case uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  v_owner uuid;
BEGIN
  SELECT owner_id INTO v_owner FROM calibugan_portal.office_cases WHERE id = target_case AND scope = s;
  IF v_owner IS NULL OR NOT calibugan_portal.can_access_matter(s, v_owner, target_case) THEN
    RAISE EXCEPTION 'Matter unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'case_id', target_case,
      'total_workstreams', count(*),
      'completed', count(*) FILTER (WHERE status = 'approved_completed'),
      'blocked', count(*) FILTER (WHERE is_blocked),
      'escalated', count(*) FILTER (WHERE is_escalated OR status = 'escalated'),
      'overdue', count(*) FILTER (WHERE due_date < current_date AND status NOT IN ('approved_completed', 'rejected')),
      'pending', count(*) FILTER (WHERE status NOT IN ('approved_completed', 'rejected'))
    )
    FROM calibugan_portal.agency_workstreams
    WHERE scope = s AND owner_id = v_owner AND case_id = target_case
  );
END;
$$;

REVOKE ALL ON FUNCTION calibugan_portal.workstream_create(text, jsonb),
  calibugan_portal.workstream_update(text, jsonb),
  calibugan_portal.workstream_add_event(text, jsonb),
  calibugan_portal.workstream_list(text, jsonb),
  calibugan_portal.matter_consolidated_status(text, uuid)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION calibugan_portal.workstream_create(text, jsonb),
  calibugan_portal.workstream_update(text, jsonb),
  calibugan_portal.workstream_add_event(text, jsonb),
  calibugan_portal.workstream_list(text, jsonb),
  calibugan_portal.matter_consolidated_status(text, uuid)
  TO authenticated;
