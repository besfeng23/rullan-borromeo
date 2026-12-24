-- ============================================================================
-- PHASE 1: SQL Bug Fixes, 44 FK Indexes, Legacy Default Cleanup, Role/Tenancy
-- Unification, CPRA Hard-Blocks, and Complete public.nomothea_* RPC Spine
-- ============================================================================

-- 1.1 Retire legacy column defaults
ALTER TABLE nomothea_portal.public_inquiries
  ALTER COLUMN intake_practice SET DEFAULT 'rullan_borromeo';

ALTER TABLE nomothea_portal.discovery_plan_sections
  ALTER COLUMN plan_key SET DEFAULT 'nomothea-rullan-borromeo-v1';

-- 1.2 Unify memberships role & tenancy constraints
ALTER TABLE nomothea_portal.memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
ALTER TABLE nomothea_portal.memberships ADD CONSTRAINT memberships_role_check
  CHECK (role IN ('review_operator', 'managing_partner', 'admin', 'attorney', 'associate', 'paralegal', 'coordinator', 'client'));

ALTER TABLE nomothea_portal.memberships DROP CONSTRAINT IF EXISTS memberships_check;
ALTER TABLE nomothea_portal.memberships ADD CONSTRAINT memberships_check
  CHECK (
    (scope = 'review' AND role IN ('review_operator', 'client'))
    OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney', 'associate', 'paralegal', 'coordinator', 'client'))
  );

ALTER TABLE nomothea_portal.memberships DROP CONSTRAINT IF EXISTS membership_live_client_access;
ALTER TABLE nomothea_portal.memberships ADD CONSTRAINT membership_live_client_access
  CHECK ((NOT client_access) OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney')));

-- 1.3 Add clients & matter_client_grants for RA 10173 multi-client isolation
CREATE TABLE IF NOT EXISTS nomothea_portal.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  display_name text NOT NULL CHECK (char_length(btrim(display_name)) > 0),
  client_type text NOT NULL DEFAULT 'individual' CHECK (client_type IN ('individual', 'corporation', 'estate', 'government', 'other')),
  contact_email text,
  tin_masked text,
  active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT clients_scope_owner_fkey FOREIGN KEY (scope, owner_id) REFERENCES nomothea_portal.memberships(scope, user_id)
);

CREATE TABLE IF NOT EXISTS nomothea_portal.matter_client_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  client_id uuid NOT NULL REFERENCES nomothea_portal.clients(id) ON DELETE CASCADE,
  client_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  grant_level text NOT NULL DEFAULT 'read_only' CHECK (grant_level IN ('read_only', 'upload_requirements')),
  active boolean NOT NULL DEFAULT true,
  granted_by uuid NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  CONSTRAINT matter_client_grants_case_fkey FOREIGN KEY (scope, owner_id, case_id) REFERENCES nomothea_portal.office_cases(scope, owner_id, id) ON DELETE CASCADE,
  CONSTRAINT matter_client_grants_unique UNIQUE (scope, owner_id, case_id, client_user_id)
);

ALTER TABLE nomothea_portal.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE nomothea_portal.matter_client_grants ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_clients_scope_owner ON nomothea_portal.clients (scope, owner_id);
CREATE INDEX IF NOT EXISTS idx_clients_user_id ON nomothea_portal.clients (user_id);
CREATE INDEX IF NOT EXISTS idx_matter_client_grants_case ON nomothea_portal.matter_client_grants (scope, owner_id, case_id);
CREATE INDEX IF NOT EXISTS idx_matter_client_grants_client ON nomothea_portal.matter_client_grants (client_id);
CREATE INDEX IF NOT EXISTS idx_matter_client_grants_user ON nomothea_portal.matter_client_grants (client_user_id);

-- 1.4 Index all 44 unindexed foreign keys in nomothea_portal
CREATE INDEX IF NOT EXISTS idx_fk_agency_contacts_workstream ON nomothea_portal.agency_contacts (scope, owner_id, case_id, workstream_id);
CREATE INDEX IF NOT EXISTS idx_fk_agency_ws_deps_depends_on ON nomothea_portal.agency_workstream_dependencies (scope, owner_id, case_id, depends_on_workstream_id);
CREATE INDEX IF NOT EXISTS idx_fk_agency_ws_deps_workstream ON nomothea_portal.agency_workstream_dependencies (scope, owner_id, case_id, workstream_id);
CREATE INDEX IF NOT EXISTS idx_fk_agency_ws_docs_file ON nomothea_portal.agency_workstream_documents (scope, owner_id, case_id, file_id);
CREATE INDEX IF NOT EXISTS idx_fk_agency_ws_docs_workstream ON nomothea_portal.agency_workstream_documents (scope, owner_id, case_id, workstream_id);
CREATE INDEX IF NOT EXISTS idx_fk_agency_ws_events_workstream ON nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id);
CREATE INDEX IF NOT EXISTS idx_fk_agency_ws_created_by ON nomothea_portal.agency_workstreams (scope, created_by);
CREATE INDEX IF NOT EXISTS idx_fk_agency_ws_resp_lawyer ON nomothea_portal.agency_workstreams (scope, responsible_lawyer_id);
CREATE INDEX IF NOT EXISTS idx_fk_audit_events_release_id ON nomothea_portal.audit_events (release_id);
CREATE INDEX IF NOT EXISTS idx_fk_client_inv_events_inv_id ON nomothea_portal.client_invitation_events (invitation_id);
CREATE INDEX IF NOT EXISTS idx_fk_client_inv_accepted_by ON nomothea_portal.client_invitations (accepted_by);
CREATE INDEX IF NOT EXISTS idx_fk_daily_order_assignees_user ON nomothea_portal.daily_order_assignees (scope, user_id);
CREATE INDEX IF NOT EXISTS idx_fk_daily_orders_issuing_lawyer ON nomothea_portal.daily_orders (scope, issuing_lawyer_id);
CREATE INDEX IF NOT EXISTS idx_fk_daily_orders_workstream ON nomothea_portal.daily_orders (scope, owner_id, case_id, workstream_id);
CREATE INDEX IF NOT EXISTS idx_fk_deadline_approvals_comp ON nomothea_portal.deadline_approvals (computation_id);
CREATE INDEX IF NOT EXISTS idx_fk_deadline_calsync_approval ON nomothea_portal.deadline_calendar_sync (approval_id);
CREATE INDEX IF NOT EXISTS idx_fk_deadline_calsync_comp ON nomothea_portal.deadline_calendar_sync (computation_id);
CREATE INDEX IF NOT EXISTS idx_fk_deadline_comp_cal_ver ON nomothea_portal.deadline_computations (calendar_version_id);
CREATE INDEX IF NOT EXISTS idx_fk_deadline_comp_case ON nomothea_portal.deadline_computations (scope, owner_id, case_id);
CREATE INDEX IF NOT EXISTS idx_fk_deadline_comp_work ON nomothea_portal.deadline_computations (scope, owner_id, work_id);
CREATE INDEX IF NOT EXISTS idx_fk_disc_plan_events_impact ON nomothea_portal.discovery_plan_events (impact_id);
CREATE INDEX IF NOT EXISTS idx_fk_disc_plan_impacts_section ON nomothea_portal.discovery_plan_impacts (section);
CREATE INDEX IF NOT EXISTS idx_fk_disc_plan_updates_section ON nomothea_portal.discovery_plan_updates (section);
CREATE INDEX IF NOT EXISTS idx_fk_disc_plan_updates_invite ON nomothea_portal.discovery_plan_updates (source_invite_id);
CREATE INDEX IF NOT EXISTS idx_fk_doc_uploads_case ON nomothea_portal.document_uploads (scope, owner_id, case_id);
CREATE INDEX IF NOT EXISTS idx_fk_field_log_amend_log ON nomothea_portal.field_log_amendments (field_log_id);
CREATE INDEX IF NOT EXISTS idx_fk_field_log_attach_log ON nomothea_portal.field_log_attachments (field_log_id);
CREATE INDEX IF NOT EXISTS idx_fk_field_log_attach_file ON nomothea_portal.field_log_attachments (scope, owner_id, case_id, file_id);
CREATE INDEX IF NOT EXISTS idx_fk_field_logs_workstream ON nomothea_portal.field_logs (scope, owner_id, case_id, workstream_id);
CREATE INDEX IF NOT EXISTS idx_fk_matter_assign_assigned_by ON nomothea_portal.matter_assignments (scope, assigned_by);
CREATE INDEX IF NOT EXISTS idx_fk_matter_tracker_ans_q ON nomothea_portal.matter_tracker_answers (question_id);
CREATE INDEX IF NOT EXISTS idx_fk_matter_tracker_ev_inst ON nomothea_portal.matter_tracker_events (instance_id);
CREATE INDEX IF NOT EXISTS idx_fk_matter_tracker_inst_case ON nomothea_portal.matter_tracker_instances (scope, owner_id, case_id);
CREATE INDEX IF NOT EXISTS idx_fk_matter_tracker_inst_ver ON nomothea_portal.matter_tracker_instances (template_version_id);
CREATE INDEX IF NOT EXISTS idx_fk_memberships_user_id ON nomothea_portal.memberships (user_id);
CREATE INDEX IF NOT EXISTS idx_fk_office_cases_recipient ON nomothea_portal.office_cases (scope, recipient_id);
CREATE INDEX IF NOT EXISTS idx_fk_office_work_case ON nomothea_portal.office_work (scope, owner_id, case_id);
CREATE INDEX IF NOT EXISTS idx_fk_onboarding_fin_inv ON nomothea_portal.onboarding_finishes (invitation_id);
CREATE INDEX IF NOT EXISTS idx_fk_onboarding_fin_user ON nomothea_portal.onboarding_finishes (user_id);
CREATE INDEX IF NOT EXISTS idx_fk_pub_inq_settings_owner ON nomothea_portal.public_inquiry_settings (scope, owner_id);
CREATE INDEX IF NOT EXISTS idx_fk_releases_file ON nomothea_portal.releases (scope, author_id, case_id, file_id);
CREATE INDEX IF NOT EXISTS idx_fk_releases_case ON nomothea_portal.releases (scope, author_id, case_id);
CREATE INDEX IF NOT EXISTS idx_fk_releases_work ON nomothea_portal.releases (scope, author_id, work_id);
CREATE INDEX IF NOT EXISTS idx_fk_rb_inq_dest_owner ON nomothea_portal.rullan_borromeo_inquiry_destination (scope, owner_id);

-- 1.5 Role & Access Helper Functions (CPRA Canon II §§ 34-35 boundaries)
CREATE OR REPLACE FUNCTION nomothea_portal.is_managing_partner(s text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.mfa() AND EXISTS (
    SELECT 1 FROM nomothea_portal.memberships m
    WHERE m.user_id = auth.uid() AND m.active AND m.scope = s
      AND ((s = 'live' AND m.role IN ('managing_partner', 'admin')) OR (s = 'review' AND m.role = 'review_operator'))
  );
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.can_author(s text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.mfa() AND EXISTS (
    SELECT 1 FROM nomothea_portal.memberships m
    WHERE m.user_id = auth.uid() AND m.active AND m.scope = s
      AND ((s = 'review' AND m.role = 'review_operator') OR (s = 'live' AND m.role IN ('managing_partner', 'admin', 'attorney')))
  );
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.is_firm_lawyer(s text, target_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.can_author(s) AND (
    auth.uid() = target_owner
    OR nomothea_portal.is_managing_partner(s)
  );
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.can_access_matter(s text, target_owner uuid, target_case uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.mfa() AND (
    nomothea_portal.is_firm_lawyer(s, target_owner)
    OR EXISTS (
      SELECT 1
      FROM nomothea_portal.matter_assignments ma
      JOIN nomothea_portal.memberships m
        ON m.scope = ma.scope AND m.user_id = ma.user_id AND m.active
      WHERE ma.scope = s
        AND ma.owner_id = target_owner
        AND ma.case_id = target_case
        AND ma.user_id = auth.uid()
        AND ma.active
        AND ma.revoked_at IS NULL
        AND m.role IN ('managing_partner', 'admin', 'attorney', 'review_operator', 'associate', 'paralegal', 'coordinator')
    )
  );
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.can_approve_deadline(s text, target_owner uuid, target_case uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.mfa() AND (
    nomothea_portal.is_firm_lawyer(s, target_owner)
    OR EXISTS (
      SELECT 1
      FROM nomothea_portal.matter_assignments ma
      JOIN nomothea_portal.memberships m
        ON m.scope = ma.scope AND m.user_id = ma.user_id AND m.active
      WHERE ma.scope = s
        AND ma.owner_id = target_owner
        AND ma.case_id = target_case
        AND ma.user_id = auth.uid()
        AND ma.active
        AND ma.revoked_at IS NULL
        AND ma.can_approve_deadlines = true
        AND m.role IN ('managing_partner', 'admin', 'attorney', 'review_operator', 'associate')
    )
  );
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.can_publish_release(s text, target_owner uuid, target_case uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.mfa() AND (
    nomothea_portal.is_firm_lawyer(s, target_owner)
    OR EXISTS (
      SELECT 1
      FROM nomothea_portal.matter_assignments ma
      JOIN nomothea_portal.memberships m
        ON m.scope = ma.scope AND m.user_id = ma.user_id AND m.active
      WHERE ma.scope = s
        AND ma.owner_id = target_owner
        AND ma.case_id = target_case
        AND ma.user_id = auth.uid()
        AND ma.active
        AND ma.revoked_at IS NULL
        AND m.role IN ('managing_partner', 'admin', 'attorney', 'review_operator')
    )
  );
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.can_sign_or_approve_doc(s text, target_owner uuid, target_case uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.can_publish_release(s, target_owner, target_case);
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.can_access_client_matter(s text, target_case uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.mfa() AND (
    EXISTS (
      SELECT 1 FROM nomothea_portal.matter_client_grants g
      WHERE g.scope = s AND g.case_id = target_case AND g.client_user_id = auth.uid()
        AND g.active AND g.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM nomothea_portal.office_cases c
      WHERE c.scope = s AND c.id = target_case AND c.recipient_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM nomothea_portal.releases r
      WHERE r.scope = s AND r.case_id = target_case AND r.recipient_id = auth.uid() AND r.revoked_at IS NULL
    )
  );
$function$;

-- 1.6 Patch 3 verified Dec 23 SQL bugs
CREATE OR REPLACE FUNCTION nomothea_portal.workstream_update(s text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_id uuid := (b->>'id')::uuid;
  v_ws nomothea_portal.agency_workstreams%ROWTYPE;
  v_new_status text := coalesce(b->>'status', '');
  v_next_escalated boolean;
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_ws FROM nomothea_portal.agency_workstreams WHERE id = v_id AND scope = s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workstream not found' USING ERRCODE='P0002';
  END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_ws.owner_id, v_ws.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;

  IF v_new_status = '' THEN
    v_new_status := v_ws.status;
  END IF;

  v_next_escalated := CASE
    WHEN b ? 'is_escalated' THEN (b->>'is_escalated')::boolean
    WHEN v_new_status = 'escalated' THEN true
    ELSE v_ws.is_escalated
  END;

  UPDATE nomothea_portal.agency_workstreams
  SET
    status = v_new_status,
    official_reference_no = coalesce(b->>'official_reference_no', official_reference_no),
    submitted_on = coalesce((b->>'submitted_on')::date, submitted_on),
    due_date = coalesce((b->>'due_date')::date, due_date),
    requirements_summary = coalesce(b->>'requirements_summary', requirements_summary),
    is_blocked = coalesce((b->>'is_blocked')::boolean, (v_new_status = 'blocked'), is_blocked),
    is_escalated = v_next_escalated,
    assigned_paralegal_id = CASE WHEN b ? 'assigned_paralegal_id' THEN nullif(b->>'assigned_paralegal_id', '')::uuid ELSE assigned_paralegal_id END,
    updated_at = clock_timestamp()
  WHERE id = v_id
  RETURNING * INTO v_ws;

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_kind, summary, detail)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, auth.uid(), 'updated', coalesce(b->>'event_summary', 'Workstream updated: ' || v_ws.status), coalesce(b->'detail', '{}'::jsonb));

  RETURN to_jsonb(v_ws);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.workstream_create(s text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_owner uuid;
  v_case uuid := (b->>'case_id')::uuid;
  v_lawyer uuid;
  v_row nomothea_portal.agency_workstreams%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
  END IF;
  SELECT owner_id INTO v_owner FROM nomothea_portal.office_cases WHERE id = v_case AND scope = s;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Matter not found' USING ERRCODE='P0002';
  END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_owner, v_case) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;

  v_lawyer := coalesce(nullif(b->>'responsible_lawyer_id', '')::uuid, v_owner);

  IF NOT EXISTS (
    SELECT 1 FROM nomothea_portal.memberships m
    WHERE m.scope = s AND m.user_id = v_lawyer AND m.active
      AND (
        (s = 'live' AND m.role IN ('managing_partner', 'admin', 'attorney', 'associate'))
        OR (s = 'review' AND m.role = 'review_operator')
      )
      AND (
        v_lawyer = v_owner
        OR m.role IN ('managing_partner', 'admin')
        OR EXISTS (
          SELECT 1 FROM nomothea_portal.matter_assignments ma
          WHERE ma.scope = s AND ma.owner_id = v_owner AND ma.case_id = v_case
            AND ma.user_id = v_lawyer AND ma.active AND ma.revoked_at IS NULL
        )
      )
  ) THEN
    RAISE EXCEPTION 'Responsible lawyer must be an active lawyer with access to this matter' USING ERRCODE='42501';
  END IF;

  INSERT INTO nomothea_portal.agency_workstreams (
    scope, owner_id, case_id, title, agency_name, agency_type,
    responsible_lawyer_id, assigned_paralegal_id, status,
    official_reference_no, submitted_on, due_date, requirements_summary, created_by
  )
  VALUES (
    s, v_owner, v_case,
    btrim(b->>'title'),
    btrim(b->>'agency_name'),
    coalesce(nullif(btrim(b->>'agency_type'), ''), 'other'),
    v_lawyer,
    nullif(b->>'assigned_paralegal_id', '')::uuid,
    coalesce(nullif(b->>'status', ''), 'not_started'),
    nullif(btrim(b->>'official_reference_no'), ''),
    nullif(b->>'submitted_on', '')::date,
    nullif(b->>'due_date', '')::date,
    coalesce(b->>'requirements_summary', ''),
    auth.uid()
  )
  RETURNING * INTO v_row;

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_kind, summary, detail)
  VALUES (s, v_owner, v_case, v_row.id, auth.uid(), 'created', 'Workstream created: ' || v_row.title, jsonb_build_object('agency_name', v_row.agency_name, 'status', v_row.status));

  RETURN to_jsonb(v_row);
END $function$;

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
  v_new_status text := nullif(b->>'status', '');
  v_note text := coalesce(b->>'note', '');
  v_evidence text := nullif(b->>'completion_evidence', '');
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_o FROM nomothea_portal.daily_orders WHERE id = v_order_id AND scope = s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002';
  END IF;
  IF NOT (
    nomothea_portal.is_firm_lawyer(s, v_o.owner_id)
    OR EXISTS (SELECT 1 FROM nomothea_portal.daily_order_assignees a WHERE a.order_id = v_order_id AND a.user_id = auth.uid())
  ) THEN
    RAISE EXCEPTION 'Not authorized to update this order' USING ERRCODE='42501';
  END IF;

  IF v_new_status = 'cancelled' AND NOT nomothea_portal.is_firm_lawyer(s, v_o.owner_id) THEN
    RAISE EXCEPTION 'Only supervising lawyers may cancel a daily order' USING ERRCODE='42501';
  END IF;

  v_prev_status := v_o.status;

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
      acknowledged_at = CASE WHEN v_new_status IN ('acknowledged', 'in_progress', 'completed') THEN coalesce(acknowledged_at, clock_timestamp()) ELSE acknowledged_at END,
      updated_at = clock_timestamp()
    WHERE order_id = v_order_id
      AND (user_id = auth.uid() OR v_new_status IN ('completed', 'cancelled'));
  END IF;

  INSERT INTO nomothea_portal.daily_order_updates (order_id, actor_id, update_type, note, previous_status, new_status, evidence_ref)
  VALUES (v_order_id, auth.uid(), CASE WHEN v_new_status IS NOT NULL THEN 'status_change' ELSE 'progress_note' END, v_note, v_prev_status, coalesce(v_new_status, v_prev_status), v_evidence);

  RETURN to_jsonb(v_o);
END $function$;

-- 1.7 Additional Read/Dashboard Functions for Paralegals & Lawyers
CREATE OR REPLACE FUNCTION nomothea_portal.daily_order_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(
    to_jsonb(o) || jsonb_build_object(
      'assignees', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'user_id', a.user_id,
          'display_name', m.display_name,
          'role', m.role,
          'assignee_status', a.assignee_status,
          'acknowledged_at', a.acknowledged_at,
          'updated_at', a.updated_at
        ))
        FROM nomothea_portal.daily_order_assignees a
        LEFT JOIN nomothea_portal.memberships m ON m.scope = a.scope AND m.user_id = a.user_id
        WHERE a.order_id = o.id
      ), '[]'::jsonb),
      'case_title', c.title,
      'file_ref', c.file_ref
    ) ORDER BY o.issue_date DESC, o.created_at DESC
  ), '[]'::jsonb)
  FROM nomothea_portal.daily_orders o
  JOIN nomothea_portal.office_cases c ON c.scope = o.scope AND c.owner_id = o.owner_id AND c.id = o.case_id
  WHERE o.scope = s
    AND nomothea_portal.can_access_matter(s, o.owner_id, o.case_id)
    AND (nullif(filters->>'case_id', '') IS NULL OR o.case_id = (filters->>'case_id')::uuid)
    AND (nullif(filters->>'status', '') IS NULL OR o.status = filters->>'status')
    AND (coalesce((filters->>'mine_only')::boolean, false) = false
      OR EXISTS (SELECT 1 FROM nomothea_portal.daily_order_assignees a WHERE a.order_id = o.id AND a.user_id = auth.uid()));
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.field_log_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(
    to_jsonb(fl) || jsonb_build_object(
      'case_title', c.title,
      'file_ref', c.file_ref,
      'submitted_by_name', m.display_name,
      'amendments', coalesce((
        SELECT jsonb_agg(to_jsonb(am) ORDER BY am.created_at ASC)
        FROM nomothea_portal.field_log_amendments am
        WHERE am.field_log_id = fl.id
      ), '[]'::jsonb)
    ) ORDER BY fl.server_confirmed_at DESC
  ), '[]'::jsonb)
  FROM nomothea_portal.field_logs fl
  JOIN nomothea_portal.office_cases c ON c.scope = fl.scope AND c.owner_id = fl.owner_id AND c.id = fl.case_id
  LEFT JOIN nomothea_portal.memberships m ON m.scope = fl.scope AND m.user_id = fl.submitted_by
  WHERE fl.scope = s
    AND nomothea_portal.can_access_matter(s, fl.owner_id, fl.case_id)
    AND (nullif(filters->>'case_id', '') IS NULL OR fl.case_id = (filters->>'case_id')::uuid)
    AND (nullif(filters->>'workstream_id', '') IS NULL OR fl.workstream_id = (filters->>'workstream_id')::uuid);
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.deadline_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(
    to_jsonb(d) || jsonb_build_object(
      'case_title', c.title,
      'file_ref', c.file_ref,
      'calendar_version_code', cv.version_code
    ) ORDER BY d.proposed_due_date ASC, d.created_at DESC
  ), '[]'::jsonb)
  FROM nomothea_portal.deadline_computations d
  JOIN nomothea_portal.office_cases c ON c.scope = d.scope AND c.owner_id = d.owner_id AND c.id = d.case_id
  LEFT JOIN nomothea_portal.ph_calendar_versions cv ON cv.id = d.calendar_version_id
  WHERE d.scope = s
    AND nomothea_portal.can_access_matter(s, d.owner_id, d.case_id)
    AND (nullif(filters->>'case_id', '') IS NULL OR d.case_id = (filters->>'case_id')::uuid)
    AND (nullif(filters->>'state', '') IS NULL OR d.state = filters->>'state');
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.paralegal_today(s text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object(
    'scope', s,
    'as_of', clock_timestamp(),
    'my_orders', nomothea_portal.daily_order_list(s, jsonb_build_object('mine_only', true)),
    'all_assigned_orders', nomothea_portal.daily_order_list(s, '{}'::jsonb),
    'workstreams', nomothea_portal.workstream_list(s, '{}'::jsonb),
    'recent_field_logs', nomothea_portal.field_log_list(s, '{}'::jsonb),
    'deadlines', nomothea_portal.deadline_list(s, '{}'::jsonb)
  );
END $function$;

-- 1.8 Update public.nomothea_portal_access() with capabilities (backward-compatible)
CREATE OR REPLACE FUNCTION public.nomothea_portal_access()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'scope', scope,
  'role', role,
  'name', display_name,
  'client_access', client_access,
  'capabilities', jsonb_build_object(
    'can_author', ((scope = 'review' AND role = 'review_operator') OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney'))),
    'can_approve_deadlines', ((scope = 'review' AND role = 'review_operator') OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney', 'associate'))),
    'can_publish_client_releases', ((scope = 'review' AND role = 'review_operator') OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney'))),
    'can_sign_or_approve_docs', ((scope = 'review' AND role = 'review_operator') OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney'))),
    'can_issue_daily_orders', ((scope = 'review' AND role = 'review_operator') OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney', 'associate'))),
    'can_manage_workstreams', (role IN ('managing_partner', 'admin', 'attorney', 'associate', 'paralegal', 'coordinator', 'review_operator')),
    'can_submit_field_logs', (role IN ('managing_partner', 'admin', 'attorney', 'associate', 'paralegal', 'coordinator', 'review_operator')),
    'can_draft_client_updates', (role IN ('managing_partner', 'admin', 'attorney', 'associate', 'paralegal', 'coordinator', 'review_operator')),
    'is_client_only', (role = 'client')
  )
 ) ORDER BY scope), '[]'::jsonb)
 FROM nomothea_portal.memberships WHERE user_id = auth.uid() AND active;
$function$;

-- 1.9 Expose complete public.nomothea_* PostgREST RPC wrappers
CREATE OR REPLACE FUNCTION public.nomothea_workstream_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.workstream_list(s, filters); $$;

CREATE OR REPLACE FUNCTION public.nomothea_workstream_create(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.workstream_create(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_workstream_update(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.workstream_update(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_workstream_add_event(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.workstream_add_event(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_daily_order_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.daily_order_list(s, filters); $$;

CREATE OR REPLACE FUNCTION public.nomothea_daily_order_create(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.daily_order_create(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_daily_order_update(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.daily_order_update(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_daily_order_acknowledge(s text, target_order uuid, p_note text DEFAULT '')
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.daily_order_acknowledge(s, target_order, p_note); $$;

CREATE OR REPLACE FUNCTION public.nomothea_field_log_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.field_log_list(s, filters); $$;

CREATE OR REPLACE FUNCTION public.nomothea_field_log_submit(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.field_log_submit(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_field_log_amend(s text, target_log uuid, p_reason text, p_correction text)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.field_log_amend(s, target_log, p_reason, p_correction); $$;

CREATE OR REPLACE FUNCTION public.nomothea_deadline_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.deadline_list(s, filters); $$;

CREATE OR REPLACE FUNCTION public.nomothea_deadline_propose(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.deadline_propose(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_deadline_approve(s text, target_computation uuid, expected_payload_sha256 text, p_note text DEFAULT '')
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.deadline_approve(s, target_computation, expected_payload_sha256, p_note); $$;

CREATE OR REPLACE FUNCTION public.nomothea_deadline_reject(s text, target_computation uuid, p_reason text)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.deadline_reject(s, target_computation, p_reason); $$;

CREATE OR REPLACE FUNCTION public.nomothea_deadline_begin_calendar_sync(s text, target_computation uuid, p_idempotency_key text, p_google_calendar_id text)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.deadline_begin_calendar_sync(s, target_computation, p_idempotency_key, p_google_calendar_id); $$;

CREATE OR REPLACE FUNCTION public.nomothea_tracker_init(s text, target_case uuid, p_template_key text)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.tracker_init_for_matter(s, target_case, p_template_key); $$;

CREATE OR REPLACE FUNCTION public.nomothea_tracker_save_answer(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.tracker_save_answer(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_tracker_approve(s text, target_instance uuid, p_note text DEFAULT '')
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.tracker_approve_matter(s, target_instance, p_note); $$;

CREATE OR REPLACE FUNCTION public.nomothea_matter_assign_staff(s text, target_case uuid, target_user uuid, p_role text, p_can_approve_deadlines boolean DEFAULT false, p_active boolean DEFAULT true)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.matter_assign_staff(s, target_case, target_user, p_role, p_can_approve_deadlines, p_active); $$;

CREATE OR REPLACE FUNCTION public.nomothea_matter_status(s text, target_case uuid)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.matter_consolidated_status(s, target_case); $$;

CREATE OR REPLACE FUNCTION public.nomothea_lawyer_overview(s text)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.lawyer_daily_overview(s); $$;

CREATE OR REPLACE FUNCTION public.nomothea_paralegal_today(s text)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.paralegal_today(s); $$;

DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.nomothea_workstream_list(text, jsonb)',
    'public.nomothea_workstream_create(text, jsonb)',
    'public.nomothea_workstream_update(text, jsonb)',
    'public.nomothea_workstream_add_event(text, jsonb)',
    'public.nomothea_daily_order_list(text, jsonb)',
    'public.nomothea_daily_order_create(text, jsonb)',
    'public.nomothea_daily_order_update(text, jsonb)',
    'public.nomothea_daily_order_acknowledge(text, uuid, text)',
    'public.nomothea_field_log_list(text, jsonb)',
    'public.nomothea_field_log_submit(text, jsonb)',
    'public.nomothea_field_log_amend(text, uuid, text, text)',
    'public.nomothea_deadline_list(text, jsonb)',
    'public.nomothea_deadline_propose(text, jsonb)',
    'public.nomothea_deadline_approve(text, uuid, text, text)',
    'public.nomothea_deadline_reject(text, uuid, text)',
    'public.nomothea_deadline_begin_calendar_sync(text, uuid, text, text)',
    'public.nomothea_tracker_init(text, uuid, text)',
    'public.nomothea_tracker_save_answer(text, jsonb)',
    'public.nomothea_tracker_approve(text, uuid, text)',
    'public.nomothea_matter_assign_staff(text, uuid, uuid, text, boolean, boolean)',
    'public.nomothea_matter_status(text, uuid)',
    'public.nomothea_lawyer_overview(text)',
    'public.nomothea_paralegal_today(text)'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated';
  END LOOP;
END $$;
