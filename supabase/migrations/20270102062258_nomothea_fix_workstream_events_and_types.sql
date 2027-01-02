-- ============================================================================
-- Fix Agency Workstream Event Columns (event_type/metadata) & Agency Type Aliases
-- Fixes runtime SQL 42703 ("column event_kind does not exist") in 5 workstream RPCs
-- discovered during live PostgreSQL 17 cross-role acceptance testing.
-- Additive, forward-only, idempotent.
-- ============================================================================

ALTER TABLE nomothea_portal.agency_workstream_events
  DROP CONSTRAINT IF EXISTS agency_workstream_events_event_type_check;
ALTER TABLE nomothea_portal.agency_workstream_events
  ADD CONSTRAINT agency_workstream_events_event_type_check
  CHECK (event_type IN (
    'created', 'updated', 'status_changed', 'reassigned', 'submission_recorded',
    'response_recorded', 'correspondence', 'follow_up', 'appointment',
    'requirement_added', 'document_attached', 'dependency_added',
    'template_applied', 'payment_recorded', 'exception_escalated',
    'escalated', 'note'
  ));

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
  v_raw_type text := lower(coalesce(nullif(btrim(b->>'agency_type'), ''), 'other'));
  v_agency_type text;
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

  v_agency_type := CASE v_raw_type
    WHEN 'bir' THEN 'national_agency'
    WHEN 'rd' THEN 'office'
    WHEN 'sec' THEN 'regulatory_body'
    ELSE v_raw_type
  END;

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
    v_agency_type,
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

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_type, summary, metadata)
  VALUES (s, v_owner, v_case, v_row.id, auth.uid(), 'created', 'Workstream created: ' || v_row.title, jsonb_build_object('agency_name', v_row.agency_name, 'status', v_row.status));

  RETURN to_jsonb(v_row);
END $function$;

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

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_type, summary, metadata)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, auth.uid(), 'updated', coalesce(b->>'event_summary', 'Workstream updated: ' || v_ws.status), coalesce(b->'metadata', b->'detail', '{}'::jsonb));

  RETURN to_jsonb(v_ws);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.workstream_add_event(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  u uuid := auth.uid();
  ws nomothea_portal.agency_workstreams%ROWTYPE;
  v_eid bigint;
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO ws FROM nomothea_portal.agency_workstreams WHERE id = (b->>'workstream_id')::uuid AND scope = s;
  IF NOT FOUND OR NOT nomothea_portal.can_access_matter(s, ws.owner_id, ws.case_id) THEN
    RAISE EXCEPTION 'Workstream unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;

  INSERT INTO nomothea_portal.agency_workstream_events(
    scope, owner_id, case_id, workstream_id, actor_id, event_type, summary, official_reference_no, event_date, metadata
  ) VALUES (
    s, ws.owner_id, ws.case_id, ws.id, u,
    coalesce(nullif(btrim(b->>'event_type'), ''), nullif(btrim(b->>'event_kind'), ''), 'note'),
    btrim(b->>'summary'),
    nullif(btrim(b->>'official_reference_no'), ''),
    nullif(b->>'event_date', '')::date,
    coalesce(b->'metadata', b->'detail', '{}'::jsonb)
  ) RETURNING id INTO v_eid;

  UPDATE nomothea_portal.agency_workstreams SET updated_at = clock_timestamp() WHERE id = ws.id;
  RETURN jsonb_build_object('event_id', v_eid, 'workstream_id', ws.id);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.workstream_apply_template(s text, target_workstream uuid, p_template_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_ws nomothea_portal.agency_workstreams%ROWTYPE;
  v_tpl nomothea_portal.agency_workflow_templates%ROWTYPE;
  v_count integer;
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_ws FROM nomothea_portal.agency_workstreams WHERE id = target_workstream AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workstream not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_ws.owner_id, v_ws.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_tpl FROM nomothea_portal.agency_workflow_templates WHERE template_key = p_template_key AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Agency template not found' USING ERRCODE='P0002'; END IF;

  UPDATE nomothea_portal.agency_workstreams
  SET template_id = v_tpl.id, template_version = v_tpl.version_code, updated_at = clock_timestamp()
  WHERE id = v_ws.id;

  INSERT INTO nomothea_portal.workstream_checklist_items (
    scope, owner_id, case_id, workstream_id, template_step_id, step_order, title, description, evidence_required, expected_evidence_type
  )
  SELECT
    v_ws.scope, v_ws.owner_id, v_ws.case_id, v_ws.id, st.id, st.step_order, st.title, st.description, st.evidence_required, st.expected_evidence_type
  FROM nomothea_portal.agency_workflow_template_steps st
  WHERE st.template_id = v_tpl.id
    AND NOT EXISTS (
      SELECT 1 FROM nomothea_portal.workstream_checklist_items ex
      WHERE ex.workstream_id = v_ws.id AND ex.template_step_id = st.id
    );

  GET DIAGNOSTICS v_count = ROW_COUNT;

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_type, summary, metadata)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, auth.uid(), 'template_applied', 'Applied template ' || v_tpl.template_key || ' (' || v_tpl.version_code || ')', jsonb_build_object('template_key', v_tpl.template_key, 'steps_added', v_count));

  RETURN jsonb_build_object(
    'workstream_id', v_ws.id,
    'template_key', v_tpl.template_key,
    'template_version', v_tpl.version_code,
    'steps_added', v_count,
    'checklist', coalesce((
      SELECT jsonb_agg(to_jsonb(ci) ORDER BY ci.step_order ASC)
      FROM nomothea_portal.workstream_checklist_items ci
      WHERE ci.workstream_id = v_ws.id
    ), '[]'::jsonb)
  );
END $function$;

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

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_type, summary, metadata)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, auth.uid(), 'payment_recorded', 'Recorded OR #' || v_pay.or_number, jsonb_build_object('payment_id', v_pay.id, 'amount_centavos', v_pay.amount_centavos, 'fee_category', v_pay.fee_category));

  RETURN to_jsonb(v_pay);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.workstream_log_exception(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_ws_id uuid := (b->>'workstream_id')::uuid;
  v_ws nomothea_portal.agency_workstreams%ROWTYPE;
  v_ex_type text := coalesce(nullif(b->>'exception_type', ''), 'other');
  v_sev text := coalesce(nullif(b->>'severity', ''), 'high');
  v_notice_date date := coalesce(nullif(b->>'notice_date', '')::date, CURRENT_DATE);
  v_consulta_due date := NULL;
  v_warning text := NULL;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_ws FROM nomothea_portal.agency_workstreams WHERE id = v_ws_id AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workstream not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_ws.owner_id, v_ws.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;

  IF v_ex_type = 'rd_denial_consulta' THEN
    v_consulta_due := v_notice_date + 5;
    v_sev := 'critical';
    v_warning := 'P.D. 1529 Sec. 117 CRITICAL WARNING: Registry of Deeds denial/refusal must be elevated en consulta to the LRA Administrator within 5 days from notice (' || v_consulta_due::text || '). Supervising lawyer verification required immediately.';
  END IF;

  UPDATE nomothea_portal.agency_workstreams
  SET
    status = 'escalated',
    is_escalated = true,
    is_blocked = true,
    exception_type = v_ex_type,
    exception_severity = v_sev,
    consulta_deadline_at = coalesce(v_consulta_due, consulta_deadline_at),
    updated_at = clock_timestamp()
  WHERE id = v_ws.id
  RETURNING * INTO v_ws;

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_type, summary, metadata)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, auth.uid(), 'exception_escalated',
    coalesce(nullif(btrim(b->>'summary'), ''), 'Exception escalated: ' || v_ex_type),
    jsonb_build_object('exception_type', v_ex_type, 'severity', v_sev, 'notice_date', v_notice_date, 'consulta_deadline_at', v_consulta_due, 'warning', v_warning));

  RETURN to_jsonb(v_ws) || jsonb_build_object('statutory_warning', v_warning);
END $function$;

REVOKE EXECUTE ON FUNCTION nomothea_portal.workstream_create(text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION nomothea_portal.workstream_update(text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION nomothea_portal.workstream_add_event(text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION nomothea_portal.workstream_apply_template(text, uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION nomothea_portal.workstream_payment_add(text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION nomothea_portal.workstream_log_exception(text, jsonb) FROM PUBLIC, anon;

NOTIFY pgrst, 'reload schema';
