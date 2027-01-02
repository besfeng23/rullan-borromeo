-- ============================================================================
-- Nomothea UAT3 Remediation:
-- 1. Surface assigned matters' Docket & Tasks (office_work) on #operations
--    via nomothea_portal.docket_task_list + paralegal_today.docket_tasks,
--    strictly gated by mfa() and can_access_matter().
-- 2. Allow pre-portal Client Update Drafts (recipient_id IS NULL) at draft
--    creation while strictly requiring an enrolled, authorized client
--    recipient at Lawyer publish time (client_draft_approve_and_publish).
--
-- Forward-only, additive, idempotent. Preserves all existing records & UAT data.
-- ============================================================================

-- 1. Allow pre-portal drafts before a client portal account is enrolled
ALTER TABLE nomothea_portal.client_update_drafts
  ALTER COLUMN recipient_id DROP NOT NULL;

-- 2. Docket tasks helper scoped strictly to matters the signed-in staff member can access
CREATE OR REPLACE FUNCTION nomothea_portal.docket_task_list(s text, target_case uuid DEFAULT NULL::uuid)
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
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', w.id,
        'case_id', w.case_id,
        'file_ref', c.file_ref,
        'case_title', c.title,
        'kind', w.kind,
        'label', w.label,
        'due', w.due,
        'source', w.source,
        'state', w.state,
        'created_at', w.created_at,
        'updated_at', w.updated_at
      ) ORDER BY w.due ASC NULLS LAST, w.created_at DESC
    )
    FROM nomothea_portal.office_work w
    JOIN nomothea_portal.office_cases c
      ON c.scope = w.scope AND c.owner_id = w.owner_id AND c.id = w.case_id
    WHERE w.scope = s
      AND (target_case IS NULL OR w.case_id = target_case)
      AND nomothea_portal.can_access_matter(s, w.owner_id, w.case_id)
  ), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.nomothea_docket_task_list(s text, target_case uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.docket_task_list(s, target_case);
$function$;

-- 3. Include assigned docket_tasks in paralegal_today payload (additive, backward-compatible)
CREATE OR REPLACE FUNCTION nomothea_portal.paralegal_today(s text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'scope', s,
    'as_of', clock_timestamp(),
    'my_orders', nomothea_portal.daily_order_list(s, jsonb_build_object('mine_only', true)),
    'all_assigned_orders', nomothea_portal.daily_order_list(s, '{}'::jsonb),
    'docket_tasks', nomothea_portal.docket_task_list(s, NULL),
    'workstreams', nomothea_portal.workstream_list(s, '{}'::jsonb),
    'recent_field_logs', nomothea_portal.field_log_list(s, '{}'::jsonb),
    'deadlines', nomothea_portal.deadline_list(s, '{}'::jsonb)
  );
END $function$;

-- 4. Allow Client Update Draft creation on pre-portal matters (recipient_id may be NULL until publish)
CREATE OR REPLACE FUNCTION nomothea_portal.client_draft_create(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_case uuid := (b->>'case_id')::uuid;
  v_owner uuid;
  v_recipient uuid;
  v_row nomothea_portal.client_update_drafts%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT owner_id, recipient_id INTO v_owner, v_recipient
  FROM nomothea_portal.office_cases
  WHERE id = v_case AND scope = s;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'Matter not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_owner, v_case) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;

  v_recipient := coalesce(nullif(b->>'recipient_id', '')::uuid, v_recipient);

  INSERT INTO nomothea_portal.client_update_drafts (
    scope, owner_id, case_id, recipient_id, source_kind, source_id,
    release_kind, title, body, client_action_required, due_date, status, drafted_by
  )
  VALUES (
    s, v_owner, v_case, v_recipient,
    coalesce(nullif(b->>'source_kind', ''), 'manual'),
    nullif(b->>'source_id', '')::uuid,
    coalesce(nullif(b->>'release_kind', ''), 'update'),
    btrim(b->>'title'),
    btrim(b->>'body'),
    coalesce((b->>'client_action_required')::boolean, false),
    nullif(b->>'due_date', '')::date,
    'pending_lawyer_approval',
    auth.uid()
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row) || jsonb_build_object('has_client_recipient', (v_recipient IS NOT NULL));
END $function$;

-- 5. Expose has_client_recipient on client_draft_list so UI distinguishes pre-portal drafts clearly
CREATE OR REPLACE FUNCTION nomothea_portal.client_draft_list(s text, target_case uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(
    to_jsonb(d) || jsonb_build_object(
      'case_title', c.title,
      'file_ref', c.file_ref,
      'drafted_by_name', m.display_name,
      'has_client_recipient', (coalesce(d.recipient_id, c.recipient_id) IS NOT NULL)
    ) ORDER BY d.created_at DESC
  ), '[]'::jsonb)
  FROM nomothea_portal.client_update_drafts d
  JOIN nomothea_portal.office_cases c
    ON c.scope = d.scope AND c.owner_id = d.owner_id AND c.id = d.case_id
  LEFT JOIN nomothea_portal.memberships m
    ON m.scope = d.scope AND m.user_id = d.drafted_by
  WHERE d.scope = s
    AND (target_case IS NULL OR d.case_id = target_case)
    AND nomothea_portal.can_access_matter(s, d.owner_id, d.case_id);
$function$;

-- 6. Strictly enforce enrolled & authorized client recipient at Lawyer publish time
CREATE OR REPLACE FUNCTION nomothea_portal.client_draft_approve_and_publish(
  s text,
  target_draft uuid,
  p_review_note text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_d nomothea_portal.client_update_drafts%ROWTYPE;
  v_case_title text;
  v_case_recipient uuid;
  v_recipient uuid;
  v_rel_id uuid;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_d FROM nomothea_portal.client_update_drafts WHERE id = target_draft AND scope = s FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Client draft not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_publish_release(s, v_d.owner_id, v_d.case_id) THEN
    RAISE EXCEPTION 'Only supervising lawyers may approve and publish client updates (CPRA)' USING ERRCODE='42501';
  END IF;
  IF v_d.status = 'published' THEN RAISE EXCEPTION 'Draft already published' USING ERRCODE='23505'; END IF;

  SELECT title, recipient_id INTO v_case_title, v_case_recipient
  FROM nomothea_portal.office_cases
  WHERE id = v_d.case_id AND scope = s;

  v_recipient := coalesce(v_d.recipient_id, v_case_recipient);
  IF v_recipient IS NULL THEN
    RAISE EXCEPTION 'Cannot publish to client portal until a client recipient is enrolled on this matter' USING ERRCODE='22023';
  END IF;
  IF NOT nomothea_portal.can_receive(s, v_recipient) THEN
    RAISE EXCEPTION 'Linked client recipient does not have active client portal access' USING ERRCODE='42501';
  END IF;

  INSERT INTO nomothea_portal.releases (
    scope, author_id, recipient_id, kind, matter_label, title, body, release_date, case_id
  )
  VALUES (
    s, v_d.owner_id, v_recipient, v_d.release_kind,
    coalesce(v_case_title, 'Rullan-Borromeo Law Matter'),
    v_d.title, v_d.body, v_d.due_date, v_d.case_id
  )
  RETURNING id INTO v_rel_id;

  UPDATE nomothea_portal.client_update_drafts
  SET
    recipient_id = v_recipient,
    status = 'published',
    reviewed_by = auth.uid(),
    review_note = nullif(btrim(p_review_note), ''),
    published_release_id = v_rel_id,
    updated_at = clock_timestamp()
  WHERE id = v_d.id
  RETURNING * INTO v_d;

  RETURN to_jsonb(v_d) || jsonb_build_object('has_client_recipient', true);
END $function$;

-- 7. Explicit authenticated & service_role EXECUTE grants (PUBLIC & anon revoked)
REVOKE ALL ON FUNCTION nomothea_portal.docket_task_list(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION nomothea_portal.docket_task_list(text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.nomothea_docket_task_list(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nomothea_docket_task_list(text, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION nomothea_portal.paralegal_today(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION nomothea_portal.paralegal_today(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION nomothea_portal.client_draft_create(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION nomothea_portal.client_draft_create(text, jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION nomothea_portal.client_draft_list(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION nomothea_portal.client_draft_list(text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION nomothea_portal.client_draft_approve_and_publish(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION nomothea_portal.client_draft_approve_and_publish(text, uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
