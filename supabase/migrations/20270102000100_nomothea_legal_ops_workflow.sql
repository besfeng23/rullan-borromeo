-- ============================================================================
-- Nomothea Legal Operations Workflow (Additive, Forward-Only, Idempotent)
-- Target: Supabase project upvrrdllwmcrpugwwibi, schema nomothea_portal
--
-- Implements:
--   1. First-class 'secretary' role with strict separation from legal authority
--   2. Inquiry intake lifecycle, administrative notes vs privileged legal notes,
--      missing-info tracking, urgency, duplicate detection, and lawyer handoff
--   3. Email-first client communication ledger with duplicate-send idempotency
--   4. Lawyer-controlled consultation availability & booking coordination
--   5. Lawyer review queue, engagement decisions, and authorized matter creation
--      linked bi-directionally to originating inquiries (duplicate-proof)
--   6. Daily order CHECK constraint & status-transition repair for MJ execution
--   7. Unified chronological timeline spanning inquiry -> matter -> client portal
--   8. Full RLS enablement, locked search_path, MFA + role-enforced RPCs
-- ============================================================================

-- 1. First-class 'secretary' role on memberships (preserves all existing roles)
ALTER TABLE nomothea_portal.memberships
  DROP CONSTRAINT IF EXISTS memberships_role_check;
ALTER TABLE nomothea_portal.memberships
  ADD CONSTRAINT memberships_role_check
  CHECK (role IN (
    'review_operator', 'managing_partner', 'admin', 'attorney',
    'associate', 'paralegal', 'secretary', 'coordinator', 'client'
  ));

ALTER TABLE nomothea_portal.memberships
  DROP CONSTRAINT IF EXISTS memberships_check;
ALTER TABLE nomothea_portal.memberships
  ADD CONSTRAINT memberships_check
  CHECK (
    (scope = 'review' AND role IN ('review_operator', 'secretary', 'client'))
    OR (scope = 'live' AND role IN (
      'managing_partner', 'admin', 'attorney', 'associate',
      'paralegal', 'secretary', 'coordinator', 'client'
    ))
  );

-- 2. Role & authority helpers (zero privilege escalation; secretary != lawyer)
CREATE OR REPLACE FUNCTION nomothea_portal.is_secretary(s text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.mfa() AND EXISTS (
    SELECT 1 FROM nomothea_portal.memberships m
    WHERE m.user_id = auth.uid() AND m.active AND m.scope = s
      AND m.role = 'secretary'
  );
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.can_manage_intake(s text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.can_author(s) OR nomothea_portal.is_secretary(s);
$function$;

-- Immutable audit delete blocker (idempotent)
CREATE OR REPLACE FUNCTION nomothea_portal.block_audit_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION 'Audit records cannot be deleted' USING ERRCODE = '42501';
END;
$function$;

-- 3. Additive workflow columns on public_inquiries & bi-directional matter link
ALTER TABLE nomothea_portal.public_inquiries
  ADD COLUMN IF NOT EXISTS workflow_status text NOT NULL DEFAULT 'new',
  ADD COLUMN IF NOT EXISTS assigned_secretary_id uuid,
  ADD COLUMN IF NOT EXISTS urgency text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS duplicate_of_inquiry_id uuid REFERENCES nomothea_portal.public_inquiries(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS duplicate_warning text,
  ADD COLUMN IF NOT EXISTS missing_info_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS next_follow_up_at timestamptz,
  ADD COLUMN IF NOT EXISTS intake_summary text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS forwarded_by uuid,
  ADD COLUMN IF NOT EXISTS forwarded_at timestamptz,
  ADD COLUMN IF NOT EXISTS handoff_summary text,
  ADD COLUMN IF NOT EXISTS lawyer_decision text,
  ADD COLUMN IF NOT EXISTS lawyer_decided_by uuid,
  ADD COLUMN IF NOT EXISTS lawyer_decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS lawyer_decision_note text,
  ADD COLUMN IF NOT EXISTS matter_authorized_by uuid,
  ADD COLUMN IF NOT EXISTS matter_authorized_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_uat_test boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'public_inquiries_workflow_status_chk'
      AND conrelid = 'nomothea_portal.public_inquiries'::regclass
  ) THEN
    ALTER TABLE nomothea_portal.public_inquiries
      ADD CONSTRAINT public_inquiries_workflow_status_chk
      CHECK (workflow_status IN (
        'new', 'awaiting_review', 'awaiting_client_info', 'follow_up_required',
        'consultation_pending', 'ready_for_lawyer_review', 'forwarded_to_lawyer',
        'under_lawyer_review', 'returned_to_secretary', 'accepted', 'declined',
        'matter_created', 'closed'
      ));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'public_inquiries_urgency_chk'
      AND conrelid = 'nomothea_portal.public_inquiries'::regclass
  ) THEN
    ALTER TABLE nomothea_portal.public_inquiries
      ADD CONSTRAINT public_inquiries_urgency_chk
      CHECK (urgency IN ('low', 'normal', 'high', 'urgent'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'public_inquiries_lawyer_decision_chk'
      AND conrelid = 'nomothea_portal.public_inquiries'::regclass
  ) THEN
    ALTER TABLE nomothea_portal.public_inquiries
      ADD CONSTRAINT public_inquiries_lawyer_decision_chk
      CHECK (lawyer_decision IS NULL OR lawyer_decision IN ('accepted', 'declined', 'returned_for_info'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'public_inquiries_missing_info_array_chk'
      AND conrelid = 'nomothea_portal.public_inquiries'::regclass
  ) THEN
    ALTER TABLE nomothea_portal.public_inquiries
      ADD CONSTRAINT public_inquiries_missing_info_array_chk
      CHECK (jsonb_typeof(missing_info_items) = 'array');
  END IF;
END $$;

-- Backfill existing rows cleanly without mutating resolved timestamps or states
UPDATE nomothea_portal.public_inquiries
SET workflow_status = CASE
  WHEN state = 'imported' THEN 'matter_created'
  WHEN state = 'dismissed' THEN 'closed'
  ELSE workflow_status
END
WHERE (state = 'imported' AND workflow_status = 'new')
   OR (state = 'dismissed' AND workflow_status = 'new');

-- Bi-directional unique inquiry link on office_cases (prevents duplicate matter creation)
ALTER TABLE nomothea_portal.office_cases
  ADD COLUMN IF NOT EXISTS origin_inquiry_id uuid REFERENCES nomothea_portal.public_inquiries(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_office_cases_origin_inquiry_unique
  ON nomothea_portal.office_cases (origin_inquiry_id)
  WHERE origin_inquiry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_public_inquiries_scope_workflow
  ON nomothea_portal.public_inquiries (scope, workflow_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_public_inquiries_duplicate_of
  ON nomothea_portal.public_inquiries (duplicate_of_inquiry_id)
  WHERE duplicate_of_inquiry_id IS NOT NULL;

-- 4. Inquiry Notes (strictly separates administrative vs privileged_legal notes)
CREATE TABLE IF NOT EXISTS nomothea_portal.inquiry_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  inquiry_id uuid NOT NULL REFERENCES nomothea_portal.public_inquiries(id) ON DELETE CASCADE,
  author_id uuid NOT NULL,
  note_type text NOT NULL CHECK (note_type IN ('administrative', 'call_log', 'follow_up', 'privileged_legal')),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 8000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE nomothea_portal.inquiry_notes ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_inquiry_notes_inquiry ON nomothea_portal.inquiry_notes (inquiry_id, created_at DESC);

-- 5. Email-First Inquiry & Matter Communications Ledger
CREATE TABLE IF NOT EXISTS nomothea_portal.inquiry_communications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  inquiry_id uuid NOT NULL REFERENCES nomothea_portal.public_inquiries(id) ON DELETE CASCADE,
  case_id uuid REFERENCES nomothea_portal.office_cases(id) ON DELETE SET NULL,
  direction text NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'phone', 'in_person', 'portal')),
  comm_type text NOT NULL DEFAULT 'general' CHECK (comm_type IN (
    'acknowledgment', 'missing_info_request', 'receipt_confirmation',
    'follow_up', 'consultation_proposal', 'appointment_confirmation',
    'reschedule', 'general', 'client_reply'
  )),
  sender_identity text NOT NULL CHECK (char_length(btrim(sender_identity)) BETWEEN 1 AND 254),
  actor_id uuid NOT NULL,
  recipient_email text NOT NULL CHECK (char_length(btrim(recipient_email)) BETWEEN 3 AND 254),
  recipient_name text NOT NULL DEFAULT '',
  subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 240),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 20000),
  delivery_status text NOT NULL DEFAULT 'recorded_manual' CHECK (delivery_status IN (
    'draft', 'queued', 'sent', 'failed', 'recorded_manual'
  )),
  provider_name text,
  provider_message_id text,
  delivery_error text,
  idempotency_key text NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 8 AND 160),
  is_uat_test boolean NOT NULL DEFAULT false,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT inquiry_comms_idempotency_unique UNIQUE (inquiry_id, idempotency_key)
);
ALTER TABLE nomothea_portal.inquiry_communications ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_inquiry_comms_inquiry ON nomothea_portal.inquiry_communications (inquiry_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inquiry_comms_case ON nomothea_portal.inquiry_communications (case_id, created_at DESC) WHERE case_id IS NOT NULL;

-- 6. Lawyer-Controlled Consultation Availability & Bookings
CREATE TABLE IF NOT EXISTS nomothea_portal.consultation_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  lawyer_id uuid NOT NULL,
  slot_start_at timestamptz NOT NULL,
  slot_end_at timestamptz NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Manila',
  mode text NOT NULL DEFAULT 'video' CHECK (mode IN ('in_person', 'video', 'phone')),
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'booked', 'blocked')),
  notes text NOT NULL DEFAULT '',
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (slot_end_at > slot_start_at)
);
ALTER TABLE nomothea_portal.consultation_availability ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_consult_avail_scope_start ON nomothea_portal.consultation_availability (scope, status, slot_start_at);

CREATE TABLE IF NOT EXISTS nomothea_portal.consultation_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  inquiry_id uuid NOT NULL REFERENCES nomothea_portal.public_inquiries(id) ON DELETE CASCADE,
  availability_id uuid REFERENCES nomothea_portal.consultation_availability(id) ON DELETE SET NULL,
  lawyer_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'rescheduled', 'cancelled', 'completed')),
  proposed_start_at timestamptz NOT NULL,
  proposed_end_at timestamptz NOT NULL,
  mode text NOT NULL DEFAULT 'video' CHECK (mode IN ('in_person', 'video', 'phone')),
  location_or_link text NOT NULL DEFAULT '',
  admin_notes text NOT NULL DEFAULT '',
  reminder_status text NOT NULL DEFAULT 'pending' CHECK (reminder_status IN ('pending', 'sent', 'not_applicable')),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (proposed_end_at > proposed_start_at)
);
ALTER TABLE nomothea_portal.consultation_bookings ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_consult_bookings_inquiry ON nomothea_portal.consultation_bookings (inquiry_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_consult_bookings_avail ON nomothea_portal.consultation_bookings (availability_id) WHERE availability_id IS NOT NULL;

-- 7. Immutable Inquiry Lifecycle Audit Events
CREATE TABLE IF NOT EXISTS nomothea_portal.inquiry_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  inquiry_id uuid NOT NULL REFERENCES nomothea_portal.public_inquiries(id) ON DELETE CASCADE,
  case_id uuid REFERENCES nomothea_portal.office_cases(id) ON DELETE SET NULL,
  actor_id uuid,
  event_type text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 80),
  summary text NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 2000),
  visibility text NOT NULL DEFAULT 'internal' CHECK (visibility IN ('internal', 'lawyer_only', 'client_visible')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE nomothea_portal.inquiry_events ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_inquiry_events_inquiry ON nomothea_portal.inquiry_events (inquiry_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inquiry_events_case ON nomothea_portal.inquiry_events (case_id, created_at DESC) WHERE case_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_inquiry_events_no_delete ON nomothea_portal.inquiry_events;
CREATE TRIGGER trg_inquiry_events_no_delete
  BEFORE DELETE ON nomothea_portal.inquiry_events
  FOR EACH ROW EXECUTE FUNCTION nomothea_portal.block_audit_delete();

-- Automatically audit every public inquiry submission without breaking store_public_inquiry
CREATE OR REPLACE FUNCTION nomothea_portal.audit_public_inquiry_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO nomothea_portal.inquiry_events (
    scope, inquiry_id, actor_id, event_type, summary, visibility, metadata
  ) VALUES (
    NEW.scope,
    NEW.id,
    NULL,
    'inquiry.submitted',
    'Public inquiry ' || 'QI-' || upper(left(replace(NEW.id::text, '-', ''), 12)) || ' submitted (' || coalesce(NEW.payload->>'category', 'General') || ').',
    'internal',
    jsonb_build_object(
      'reference', 'QI-' || upper(left(replace(NEW.id::text, '-', ''), 12)),
      'category', coalesce(NEW.payload->>'category', ''),
      'intake_practice', NEW.intake_practice
    )
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_public_inquiries_audit_insert ON nomothea_portal.public_inquiries;
CREATE TRIGGER trg_public_inquiries_audit_insert
  AFTER INSERT ON nomothea_portal.public_inquiries
  FOR EACH ROW EXECUTE FUNCTION nomothea_portal.audit_public_inquiry_insert();

-- 8. Fix Daily Order Assignee & Update CHECK Bug (discovered during Phase 0 audit)
ALTER TABLE nomothea_portal.daily_order_assignees
  DROP CONSTRAINT IF EXISTS daily_order_assignees_assignee_status_check;
ALTER TABLE nomothea_portal.daily_order_assignees
  ADD CONSTRAINT daily_order_assignees_assignee_status_check
  CHECK (assignee_status IN (
    'pending', 'acknowledged', 'in_progress', 'awaiting_clarification',
    'submitted_for_review', 'returned_for_correction', 'completed', 'cancelled'
  ));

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

  IF v_new_status IN ('cancelled', 'returned_for_correction') AND NOT v_is_lawyer THEN
    RAISE EXCEPTION 'Only supervising lawyers may return or cancel a daily order' USING ERRCODE = '42501';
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
      acknowledged_at = CASE
        WHEN v_new_status IN ('acknowledged', 'in_progress', 'submitted_for_review', 'completed')
        THEN coalesce(acknowledged_at, clock_timestamp())
        ELSE acknowledged_at
      END,
      updated_at = clock_timestamp()
    WHERE order_id = v_order_id
      AND (user_id = auth.uid() OR v_new_status IN ('returned_for_correction', 'completed', 'cancelled'));
  END IF;

  v_update_type := CASE v_new_status
    WHEN 'acknowledged' THEN 'acknowledged'
    WHEN 'in_progress' THEN 'progress'
    WHEN 'awaiting_clarification' THEN 'clarification_requested'
    WHEN 'submitted_for_review' THEN 'submitted_for_review'
    WHEN 'returned_for_correction' THEN 'returned_for_correction'
    WHEN 'completed' THEN 'completed'
    WHEN 'cancelled' THEN 'cancelled'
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

-- 9. Update public.nomothea_portal_access() with secretary & intake capabilities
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
    'can_manage_intake', ((scope = 'review' AND role IN ('review_operator', 'secretary')) OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney', 'secretary'))),
    'can_decide_inquiries', ((scope = 'review' AND role = 'review_operator') OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney'))),
    'can_manage_availability', ((scope = 'review' AND role = 'review_operator') OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney'))),
    'can_create_matters', ((scope = 'review' AND role = 'review_operator') OR (scope = 'live' AND role IN ('managing_partner', 'admin', 'attorney'))),
    'is_secretary', (role = 'secretary'),
    'is_client_only', (role = 'client')
  )
 ) ORDER BY scope), '[]'::jsonb)
 FROM nomothea_portal.memberships WHERE user_id = auth.uid() AND active;
$function$;

-- 10. Secretary & Lawyer Intake Workflow RPCs

CREATE OR REPLACE FUNCTION nomothea_portal.intake_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_status text := nullif(btrim(coalesce(filters->>'workflow_status', '')), '');
  v_urgency text := nullif(btrim(coalesce(filters->>'urgency', '')), '');
  v_search text := nullif(btrim(coalesce(filters->>'search', '')), '');
BEGIN
  IF NOT nomothea_portal.can_manage_intake(s) THEN
    RAISE EXCEPTION 'Intake access denied' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'scope', s,
    'is_lawyer', nomothea_portal.can_author(s),
    'is_secretary', nomothea_portal.is_secretary(s),
    'counts', (
      SELECT jsonb_build_object(
        'total', count(*),
        'new', count(*) FILTER (WHERE workflow_status = 'new'),
        'awaiting_review', count(*) FILTER (WHERE workflow_status = 'awaiting_review'),
        'awaiting_client_info', count(*) FILTER (WHERE workflow_status = 'awaiting_client_info'),
        'follow_up_required', count(*) FILTER (WHERE workflow_status = 'follow_up_required'),
        'consultation_pending', count(*) FILTER (WHERE workflow_status = 'consultation_pending'),
        'ready_for_lawyer_review', count(*) FILTER (WHERE workflow_status = 'ready_for_lawyer_review'),
        'forwarded_to_lawyer', count(*) FILTER (WHERE workflow_status IN ('forwarded_to_lawyer', 'under_lawyer_review')),
        'returned_to_secretary', count(*) FILTER (WHERE workflow_status = 'returned_to_secretary'),
        'accepted', count(*) FILTER (WHERE workflow_status = 'accepted'),
        'matter_created', count(*) FILTER (WHERE workflow_status = 'matter_created'),
        'closed', count(*) FILTER (WHERE workflow_status IN ('declined', 'closed'))
      )
      FROM nomothea_portal.public_inquiries
      WHERE scope = s
    ),
    'items', coalesce((
      SELECT jsonb_agg(item ORDER BY created_at DESC)
      FROM (
        SELECT
          q.created_at,
          jsonb_build_object(
            'id', q.id,
            'reference', 'QI-' || upper(left(replace(q.id::text, '-', ''), 12)),
            'scope', q.scope,
            'state', q.state,
            'workflow_status', q.workflow_status,
            'urgency', q.urgency,
            'payload', q.payload,
            'case_id', q.case_id,
            'assigned_secretary_id', q.assigned_secretary_id,
            'assigned_secretary_name', ms.display_name,
            'duplicate_of_inquiry_id', q.duplicate_of_inquiry_id,
            'duplicate_warning', q.duplicate_warning,
            'possible_duplicate_count', (
              SELECT count(*)::int FROM nomothea_portal.public_inquiries d
              WHERE d.scope = q.scope AND d.id <> q.id
                AND lower(coalesce(d.payload->>'email', '')) = lower(coalesce(q.payload->>'email', ''))
                AND coalesce(q.payload->>'email', '') <> ''
            ),
            'missing_info_items', q.missing_info_items,
            'next_follow_up_at', q.next_follow_up_at,
            'intake_summary', q.intake_summary,
            'forwarded_by', q.forwarded_by,
            'forwarded_at', q.forwarded_at,
            'handoff_summary', q.handoff_summary,
            'lawyer_decision', q.lawyer_decision,
            'lawyer_decided_by', q.lawyer_decided_by,
            'lawyer_decided_at', q.lawyer_decided_at,
            'lawyer_decision_note', q.lawyer_decision_note,
            'matter_authorized_by', q.matter_authorized_by,
            'matter_authorized_at', q.matter_authorized_at,
            'is_uat_test', q.is_uat_test,
            'comms_count', (SELECT count(*)::int FROM nomothea_portal.inquiry_communications c WHERE c.inquiry_id = q.id),
            'consultations_count', (SELECT count(*)::int FROM nomothea_portal.consultation_bookings b WHERE b.inquiry_id = q.id),
            'created_at', q.created_at,
            'updated_at', q.updated_at
          ) AS item
        FROM nomothea_portal.public_inquiries q
        LEFT JOIN nomothea_portal.memberships ms
          ON ms.scope = q.scope AND ms.user_id = q.assigned_secretary_id
        WHERE q.scope = s
          AND (v_status IS NULL OR q.workflow_status = v_status)
          AND (v_urgency IS NULL OR q.urgency = v_urgency)
          AND (
            v_search IS NULL
            OR ('QI-' || upper(left(replace(q.id::text, '-', ''), 12))) ILIKE '%' || v_search || '%'
            OR coalesce(q.payload->>'name', '') ILIKE '%' || v_search || '%'
            OR coalesce(q.payload->>'email', '') ILIKE '%' || v_search || '%'
            OR coalesce(q.payload->>'category', '') ILIKE '%' || v_search || '%'
            OR coalesce(q.payload->>'summary', '') ILIKE '%' || v_search || '%'
          )
        ORDER BY q.created_at DESC
        LIMIT 150
      ) sub
    ), '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.intake_detail(s text, target_inquiry uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_q nomothea_portal.public_inquiries%ROWTYPE;
  v_is_lawyer boolean := nomothea_portal.can_author(s);
BEGIN
  IF NOT nomothea_portal.can_manage_intake(s) THEN
    RAISE EXCEPTION 'Intake access denied' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_q FROM nomothea_portal.public_inquiries
  WHERE id = target_inquiry AND scope = s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inquiry not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'inquiry', jsonb_build_object(
      'id', v_q.id,
      'reference', 'QI-' || upper(left(replace(v_q.id::text, '-', ''), 12)),
      'scope', v_q.scope,
      'state', v_q.state,
      'workflow_status', v_q.workflow_status,
      'urgency', v_q.urgency,
      'payload', v_q.payload,
      'case_id', v_q.case_id,
      'assigned_secretary_id', v_q.assigned_secretary_id,
      'duplicate_of_inquiry_id', v_q.duplicate_of_inquiry_id,
      'duplicate_warning', v_q.duplicate_warning,
      'missing_info_items', v_q.missing_info_items,
      'next_follow_up_at', v_q.next_follow_up_at,
      'intake_summary', v_q.intake_summary,
      'forwarded_by', v_q.forwarded_by,
      'forwarded_at', v_q.forwarded_at,
      'handoff_summary', v_q.handoff_summary,
      'lawyer_decision', v_q.lawyer_decision,
      'lawyer_decided_by', v_q.lawyer_decided_by,
      'lawyer_decided_at', v_q.lawyer_decided_at,
      'lawyer_decision_note', v_q.lawyer_decision_note,
      'matter_authorized_by', v_q.matter_authorized_by,
      'matter_authorized_at', v_q.matter_authorized_at,
      'is_uat_test', v_q.is_uat_test,
      'created_at', v_q.created_at,
      'updated_at', v_q.updated_at
    ),
    'possible_duplicates', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', d.id,
        'reference', 'QI-' || upper(left(replace(d.id::text, '-', ''), 12)),
        'name', d.payload->>'name',
        'email', d.payload->>'email',
        'category', d.payload->>'category',
        'workflow_status', d.workflow_status,
        'created_at', d.created_at
      ) ORDER BY d.created_at DESC)
      FROM nomothea_portal.public_inquiries d
      WHERE d.scope = s AND d.id <> v_q.id
        AND (
          (coalesce(v_q.payload->>'email', '') <> '' AND lower(coalesce(d.payload->>'email', '')) = lower(v_q.payload->>'email'))
          OR (coalesce(v_q.payload->>'name', '') <> '' AND lower(coalesce(d.payload->>'name', '')) = lower(v_q.payload->>'name'))
        )
    ), '[]'::jsonb),
    'notes', coalesce((
      SELECT jsonb_agg(
        to_jsonb(n) || jsonb_build_object('author_name', m.display_name, 'author_role', m.role)
        ORDER BY n.created_at DESC
      )
      FROM nomothea_portal.inquiry_notes n
      LEFT JOIN nomothea_portal.memberships m ON m.scope = n.scope AND m.user_id = n.author_id
      WHERE n.inquiry_id = v_q.id
        AND (v_is_lawyer OR n.note_type <> 'privileged_legal')
    ), '[]'::jsonb),
    'communications', coalesce((
      SELECT jsonb_agg(
        to_jsonb(c) || jsonb_build_object('actor_name', m.display_name, 'actor_role', m.role)
        ORDER BY c.created_at DESC
      )
      FROM nomothea_portal.inquiry_communications c
      LEFT JOIN nomothea_portal.memberships m ON m.scope = c.scope AND m.user_id = c.actor_id
      WHERE c.inquiry_id = v_q.id
    ), '[]'::jsonb),
    'consultations', coalesce((
      SELECT jsonb_agg(
        to_jsonb(b) || jsonb_build_object('lawyer_name', ml.display_name, 'created_by_name', mc.display_name)
        ORDER BY b.proposed_start_at DESC
      )
      FROM nomothea_portal.consultation_bookings b
      LEFT JOIN nomothea_portal.memberships ml ON ml.scope = b.scope AND ml.user_id = b.lawyer_id
      LEFT JOIN nomothea_portal.memberships mc ON mc.scope = b.scope AND mc.user_id = b.created_by
      WHERE b.inquiry_id = v_q.id
    ), '[]'::jsonb),
    'events', coalesce((
      SELECT jsonb_agg(
        to_jsonb(ev) || jsonb_build_object('actor_name', m.display_name, 'actor_role', m.role)
        ORDER BY ev.created_at DESC, ev.id DESC
      )
      FROM nomothea_portal.inquiry_events ev
      LEFT JOIN nomothea_portal.memberships m ON m.scope = ev.scope AND m.user_id = ev.actor_id
      WHERE ev.inquiry_id = v_q.id
        AND (v_is_lawyer OR ev.visibility <> 'lawyer_only')
    ), '[]'::jsonb),
    'linked_matter', CASE WHEN v_q.case_id IS NOT NULL AND v_is_lawyer THEN (
      SELECT jsonb_build_object('id', c.id, 'file_ref', c.file_ref, 'title', c.title, 'stage', c.stage)
      FROM nomothea_portal.office_cases c WHERE c.id = v_q.case_id
    ) ELSE NULL END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.intake_update_admin(s text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_id uuid := (b->>'inquiry_id')::uuid;
  v_q nomothea_portal.public_inquiries%ROWTYPE;
  v_next_status text := nullif(btrim(coalesce(b->>'workflow_status', '')), '');
  v_urgency text := nullif(btrim(coalesce(b->>'urgency', '')), '');
  v_allowed_admin_statuses text[] := ARRAY[
    'new', 'awaiting_review', 'awaiting_client_info',
    'follow_up_required', 'consultation_pending',
    'ready_for_lawyer_review', 'closed'
  ];
BEGIN
  IF NOT nomothea_portal.can_manage_intake(s) THEN
    RAISE EXCEPTION 'Intake access denied' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_q FROM nomothea_portal.public_inquiries
  WHERE id = v_id AND scope = s FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inquiry not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_q.workflow_status IN ('matter_created', 'declined') THEN
    RAISE EXCEPTION 'Inquiry is already resolved and cannot be modified administratively' USING ERRCODE = '23505';
  END IF;

  IF v_next_status IS NOT NULL THEN
    IF NOT (v_next_status = ANY (v_allowed_admin_statuses)) THEN
      RAISE EXCEPTION 'Status requires lawyer authority or handoff action' USING ERRCODE = '42501';
    END IF;
    IF v_next_status = 'closed' AND NOT nomothea_portal.can_author(s) AND v_q.workflow_status IN ('forwarded_to_lawyer', 'under_lawyer_review', 'accepted') THEN
      RAISE EXCEPTION 'Secretary cannot close an inquiry under lawyer review or acceptance' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_urgency IS NOT NULL AND v_urgency NOT IN ('low', 'normal', 'high', 'urgent') THEN
    RAISE EXCEPTION 'Invalid urgency value' USING ERRCODE = '22023';
  END IF;

  UPDATE nomothea_portal.public_inquiries
  SET
    workflow_status = coalesce(v_next_status, workflow_status),
    state = CASE WHEN coalesce(v_next_status, workflow_status) = 'closed' THEN 'dismissed' ELSE state END,
    resolved_at = CASE WHEN coalesce(v_next_status, workflow_status) = 'closed' THEN coalesce(resolved_at, clock_timestamp()) ELSE resolved_at END,
    urgency = coalesce(v_urgency, urgency),
    assigned_secretary_id = CASE
      WHEN b ? 'claim_self' AND (b->>'claim_self')::boolean = true THEN auth.uid()
      WHEN b ? 'assigned_secretary_id' THEN nullif(b->>'assigned_secretary_id', '')::uuid
      ELSE assigned_secretary_id
    END,
    duplicate_of_inquiry_id = CASE
      WHEN b ? 'duplicate_of_inquiry_id' THEN nullif(b->>'duplicate_of_inquiry_id', '')::uuid
      ELSE duplicate_of_inquiry_id
    END,
    duplicate_warning = CASE
      WHEN b ? 'duplicate_warning' THEN nullif(btrim(coalesce(b->>'duplicate_warning', '')), '')
      ELSE duplicate_warning
    END,
    missing_info_items = CASE
      WHEN b ? 'missing_info_items' AND jsonb_typeof(b->'missing_info_items') = 'array' THEN b->'missing_info_items'
      ELSE missing_info_items
    END,
    next_follow_up_at = CASE
      WHEN b ? 'next_follow_up_at' THEN nullif(b->>'next_follow_up_at', '')::timestamptz
      ELSE next_follow_up_at
    END,
    intake_summary = CASE
      WHEN b ? 'intake_summary' THEN left(coalesce(b->>'intake_summary', ''), 4000)
      ELSE intake_summary
    END,
    is_uat_test = CASE
      WHEN b ? 'is_uat_test' THEN coalesce((b->>'is_uat_test')::boolean, is_uat_test)
      ELSE is_uat_test
    END,
    updated_at = clock_timestamp()
  WHERE id = v_id
  RETURNING * INTO v_q;

  INSERT INTO nomothea_portal.inquiry_events (
    scope, inquiry_id, actor_id, event_type, summary, visibility, metadata
  ) VALUES (
    s, v_id, auth.uid(), 'inquiry.admin_updated',
    coalesce(nullif(btrim(coalesce(b->>'audit_summary', '')), ''), 'Administrative intake updated (' || v_q.workflow_status || ', urgency: ' || v_q.urgency || ').'),
    'internal',
    jsonb_build_object('workflow_status', v_q.workflow_status, 'urgency', v_q.urgency)
  );

  RETURN to_jsonb(v_q);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.intake_note_add(s text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_inquiry_id uuid := (b->>'inquiry_id')::uuid;
  v_note_type text := coalesce(nullif(btrim(coalesce(b->>'note_type', '')), ''), 'administrative');
  v_body text := btrim(coalesce(b->>'body', ''));
  v_row nomothea_portal.inquiry_notes%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.can_manage_intake(s) THEN
    RAISE EXCEPTION 'Intake access denied' USING ERRCODE = '42501';
  END IF;
  IF v_note_type NOT IN ('administrative', 'call_log', 'follow_up', 'privileged_legal') THEN
    RAISE EXCEPTION 'Invalid note type' USING ERRCODE = '22023';
  END IF;
  IF v_note_type = 'privileged_legal' AND NOT nomothea_portal.can_author(s) THEN
    RAISE EXCEPTION 'Only supervising lawyers may record privileged legal notes' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_body) NOT BETWEEN 1 AND 8000 THEN
    RAISE EXCEPTION 'Enter a valid note' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM nomothea_portal.public_inquiries WHERE id = v_inquiry_id AND scope = s) THEN
    RAISE EXCEPTION 'Inquiry not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO nomothea_portal.inquiry_notes (scope, inquiry_id, author_id, note_type, body)
  VALUES (s, v_inquiry_id, auth.uid(), v_note_type, v_body)
  RETURNING * INTO v_row;

  INSERT INTO nomothea_portal.inquiry_events (
    scope, inquiry_id, actor_id, event_type, summary, visibility, metadata
  ) VALUES (
    s, v_inquiry_id, auth.uid(),
    CASE v_note_type
      WHEN 'call_log' THEN 'inquiry.call_recorded'
      WHEN 'privileged_legal' THEN 'inquiry.legal_note_added'
      ELSE 'inquiry.note_added'
    END,
    CASE v_note_type
      WHEN 'call_log' THEN 'Call logged: ' || left(v_body, 140)
      WHEN 'privileged_legal' THEN 'Privileged legal note recorded.'
      ELSE 'Administrative note recorded (' || v_note_type || ').'
    END,
    CASE WHEN v_note_type = 'privileged_legal' THEN 'lawyer_only' ELSE 'internal' END,
    jsonb_build_object('note_id', v_row.id, 'note_type', v_note_type)
  );

  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.intake_comm_record(s text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_inquiry_id uuid := (b->>'inquiry_id')::uuid;
  v_q nomothea_portal.public_inquiries%ROWTYPE;
  v_idem text := btrim(coalesce(b->>'idempotency_key', ''));
  v_existing nomothea_portal.inquiry_communications%ROWTYPE;
  v_row nomothea_portal.inquiry_communications%ROWTYPE;
  v_dir text := coalesce(nullif(btrim(coalesce(b->>'direction', '')), ''), 'outbound');
  v_chan text := coalesce(nullif(btrim(coalesce(b->>'channel', '')), ''), 'email');
  v_type text := coalesce(nullif(btrim(coalesce(b->>'comm_type', '')), ''), 'general');
  v_status text := coalesce(nullif(btrim(coalesce(b->>'delivery_status', '')), ''), 'recorded_manual');
BEGIN
  IF NOT nomothea_portal.can_manage_intake(s) THEN
    RAISE EXCEPTION 'Intake communication access denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_q FROM nomothea_portal.public_inquiries WHERE id = v_inquiry_id AND scope = s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inquiry not found' USING ERRCODE = 'P0002';
  END IF;

  IF char_length(v_idem) NOT BETWEEN 8 AND 160 THEN
    RAISE EXCEPTION 'Valid idempotency_key is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM nomothea_portal.inquiry_communications
  WHERE inquiry_id = v_inquiry_id AND idempotency_key = v_idem;
  IF FOUND THEN
    RETURN to_jsonb(v_existing) || jsonb_build_object('duplicate_replayed', true);
  END IF;

  INSERT INTO nomothea_portal.inquiry_communications (
    scope, inquiry_id, case_id, direction, channel, comm_type,
    sender_identity, actor_id, recipient_email, recipient_name,
    subject, body, delivery_status, provider_name, provider_message_id,
    delivery_error, idempotency_key, is_uat_test, sent_at
  ) VALUES (
    s, v_inquiry_id, v_q.case_id, v_dir, v_chan, v_type,
    btrim(coalesce(b->>'sender_identity', 'Rullan-Borromeo Law Intake')),
    auth.uid(),
    lower(btrim(coalesce(b->>'recipient_email', v_q.payload->>'email', ''))),
    left(coalesce(b->>'recipient_name', v_q.payload->>'name', ''), 160),
    btrim(coalesce(b->>'subject', '')),
    btrim(coalesce(b->>'body', '')),
    v_status,
    nullif(btrim(coalesce(b->>'provider_name', '')), ''),
    nullif(btrim(coalesce(b->>'provider_message_id', '')), ''),
    nullif(btrim(coalesce(b->>'delivery_error', '')), ''),
    v_idem,
    coalesce((b->>'is_uat_test')::boolean, v_q.is_uat_test, false),
    CASE WHEN v_status = 'sent' THEN clock_timestamp() ELSE NULL END
  )
  RETURNING * INTO v_row;

  INSERT INTO nomothea_portal.inquiry_events (
    scope, inquiry_id, case_id, actor_id, event_type, summary, visibility, metadata
  ) VALUES (
    s, v_inquiry_id, v_q.case_id, auth.uid(),
    CASE WHEN v_dir = 'inbound' THEN 'comm.inbound_recorded' ELSE 'comm.outbound_' || v_status END,
    (CASE WHEN v_dir = 'inbound' THEN 'Inbound ' ELSE 'Outbound ' END) || v_chan || ' (' || v_type || '): ' || left(v_row.subject, 140),
    'internal',
    jsonb_build_object(
      'communication_id', v_row.id,
      'direction', v_dir,
      'channel', v_chan,
      'comm_type', v_type,
      'delivery_status', v_status
    )
  );

  RETURN to_jsonb(v_row) || jsonb_build_object('duplicate_replayed', false);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.intake_comm_update_delivery(s text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_comm_id uuid := (b->>'communication_id')::uuid;
  v_status text := btrim(coalesce(b->>'delivery_status', ''));
  v_row nomothea_portal.inquiry_communications%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.can_manage_intake(s) THEN
    RAISE EXCEPTION 'Intake communication access denied' USING ERRCODE = '42501';
  END IF;
  IF v_status NOT IN ('sent', 'failed', 'recorded_manual') THEN
    RAISE EXCEPTION 'Invalid delivery status' USING ERRCODE = '22023';
  END IF;

  UPDATE nomothea_portal.inquiry_communications
  SET
    delivery_status = v_status,
    provider_name = coalesce(nullif(btrim(coalesce(b->>'provider_name', '')), ''), provider_name),
    provider_message_id = coalesce(nullif(btrim(coalesce(b->>'provider_message_id', '')), ''), provider_message_id),
    delivery_error = nullif(btrim(coalesce(b->>'delivery_error', '')), ''),
    sent_at = CASE WHEN v_status = 'sent' THEN clock_timestamp() ELSE sent_at END
  WHERE id = v_comm_id AND scope = s
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Communication not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO nomothea_portal.inquiry_events (
    scope, inquiry_id, case_id, actor_id, event_type, summary, visibility, metadata
  ) VALUES (
    s, v_row.inquiry_id, v_row.case_id, auth.uid(),
    'comm.delivery_' || v_status,
    'Communication delivery updated to ' || v_status || ': ' || left(v_row.subject, 120),
    'internal',
    jsonb_build_object(
      'communication_id', v_row.id,
      'delivery_status', v_status,
      'provider_name', v_row.provider_name
    )
  );

  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.consultation_availability_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_status text := nullif(btrim(coalesce(filters->>'status', '')), '');
BEGIN
  IF NOT nomothea_portal.can_manage_intake(s) THEN
    RAISE EXCEPTION 'Consultation availability access denied' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(
      to_jsonb(a) || jsonb_build_object('lawyer_name', m.display_name)
      ORDER BY a.slot_start_at ASC
    )
    FROM nomothea_portal.consultation_availability a
    LEFT JOIN nomothea_portal.memberships m ON m.scope = a.scope AND m.user_id = a.lawyer_id
    WHERE a.scope = s
      AND (v_status IS NULL OR a.status = v_status)
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.consultation_availability_manage(s text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_action text := coalesce(nullif(btrim(coalesce(b->>'action', '')), ''), 'create');
  v_row nomothea_portal.consultation_availability%ROWTYPE;
BEGIN
  -- Strictly LAWYER ONLY: secretary cannot define or alter lawyer availability
  IF NOT nomothea_portal.can_author(s) THEN
    RAISE EXCEPTION 'Only supervising lawyers may manage consultation availability' USING ERRCODE = '42501';
  END IF;

  IF v_action = 'create' THEN
    INSERT INTO nomothea_portal.consultation_availability (
      scope, lawyer_id, slot_start_at, slot_end_at, timezone, mode, status, notes, created_by
    ) VALUES (
      s,
      auth.uid(),
      (b->>'slot_start_at')::timestamptz,
      (b->>'slot_end_at')::timestamptz,
      coalesce(nullif(btrim(coalesce(b->>'timezone', '')), ''), 'Asia/Manila'),
      coalesce(nullif(btrim(coalesce(b->>'mode', '')), ''), 'video'),
      'available',
      left(coalesce(b->>'notes', ''), 500),
      auth.uid()
    )
    RETURNING * INTO v_row;
    RETURN to_jsonb(v_row);
  ELSIF v_action IN ('block', 'unblock') THEN
    UPDATE nomothea_portal.consultation_availability
    SET status = CASE WHEN v_action = 'block' THEN 'blocked' ELSE 'available' END,
        updated_at = clock_timestamp()
    WHERE id = (b->>'availability_id')::uuid AND scope = s
      AND (lawyer_id = auth.uid() OR nomothea_portal.is_managing_partner(s))
    RETURNING * INTO v_row;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Availability slot not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN to_jsonb(v_row);
  ELSIF v_action = 'delete' THEN
    DELETE FROM nomothea_portal.consultation_availability
    WHERE id = (b->>'availability_id')::uuid AND scope = s
      AND status <> 'booked'
      AND (lawyer_id = auth.uid() OR nomothea_portal.is_managing_partner(s))
    RETURNING * INTO v_row;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Availability slot cannot be deleted or is already booked' USING ERRCODE = '40001';
    END IF;
    RETURN jsonb_build_object('deleted', true, 'id', v_row.id);
  END IF;

  RAISE EXCEPTION 'Unknown availability action' USING ERRCODE = '22023';
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.consultation_booking_action(s text, op text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_inquiry_id uuid;
  v_avail_id uuid;
  v_avail nomothea_portal.consultation_availability%ROWTYPE;
  v_booking nomothea_portal.consultation_bookings%ROWTYPE;
  v_lawyer_id uuid;
  v_start timestamptz;
  v_end timestamptz;
  v_mode text;
BEGIN
  IF NOT nomothea_portal.can_manage_intake(s) THEN
    RAISE EXCEPTION 'Consultation scheduling access denied' USING ERRCODE = '42501';
  END IF;

  IF op = 'propose' THEN
    v_inquiry_id := (b->>'inquiry_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM nomothea_portal.public_inquiries WHERE id = v_inquiry_id AND scope = s) THEN
      RAISE EXCEPTION 'Inquiry not found' USING ERRCODE = 'P0002';
    END IF;

    v_avail_id := nullif(b->>'availability_id', '')::uuid;
    IF v_avail_id IS NOT NULL THEN
      SELECT * INTO v_avail FROM nomothea_portal.consultation_availability
      WHERE id = v_avail_id AND scope = s FOR UPDATE;
      IF NOT FOUND OR v_avail.status <> 'available' THEN
        RAISE EXCEPTION 'Selected consultation slot is no longer available' USING ERRCODE = '40001';
      END IF;
      v_lawyer_id := v_avail.lawyer_id;
      v_start := v_avail.slot_start_at;
      v_end := v_avail.slot_end_at;
      v_mode := coalesce(nullif(btrim(coalesce(b->>'mode', '')), ''), v_avail.mode);
    ELSE
      v_lawyer_id := coalesce(
        nullif(b->>'lawyer_id', '')::uuid,
        (SELECT owner_id FROM nomothea_portal.public_inquiries WHERE id = v_inquiry_id)
      );
      v_start := (b->>'proposed_start_at')::timestamptz;
      v_end := (b->>'proposed_end_at')::timestamptz;
      v_mode := coalesce(nullif(btrim(coalesce(b->>'mode', '')), ''), 'video');
    END IF;

    INSERT INTO nomothea_portal.consultation_bookings (
      scope, inquiry_id, availability_id, lawyer_id, status,
      proposed_start_at, proposed_end_at, mode, location_or_link, admin_notes,
      created_by, updated_by
    ) VALUES (
      s, v_inquiry_id, v_avail_id, v_lawyer_id, 'proposed',
      v_start, v_end, v_mode,
      left(coalesce(b->>'location_or_link', ''), 500),
      left(coalesce(b->>'admin_notes', ''), 2000),
      auth.uid(), auth.uid()
    )
    RETURNING * INTO v_booking;

    UPDATE nomothea_portal.public_inquiries
    SET workflow_status = CASE WHEN workflow_status IN ('new', 'awaiting_review', 'awaiting_client_info', 'follow_up_required') THEN 'consultation_pending' ELSE workflow_status END,
        updated_at = clock_timestamp()
    WHERE id = v_inquiry_id;

    INSERT INTO nomothea_portal.inquiry_events (scope, inquiry_id, actor_id, event_type, summary, metadata)
    VALUES (
      s, v_inquiry_id, auth.uid(), 'consultation.proposed',
      'Consultation proposed (' || v_mode || ') for ' || to_char(v_start AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI') || ' Manila.',
      jsonb_build_object('booking_id', v_booking.id, 'availability_id', v_avail_id, 'mode', v_mode)
    );
    RETURN to_jsonb(v_booking);
  END IF;

  SELECT * INTO v_booking FROM nomothea_portal.consultation_bookings
  WHERE id = (b->>'booking_id')::uuid AND scope = s FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consultation booking not found' USING ERRCODE = 'P0002';
  END IF;

  IF op = 'confirm' THEN
    IF v_booking.availability_id IS NOT NULL THEN
      UPDATE nomothea_portal.consultation_availability
      SET status = 'booked', updated_at = clock_timestamp()
      WHERE id = v_booking.availability_id AND status IN ('available', 'booked');
    END IF;
    UPDATE nomothea_portal.consultation_bookings
    SET status = 'confirmed',
        location_or_link = coalesce(nullif(btrim(coalesce(b->>'location_or_link', '')), ''), location_or_link),
        admin_notes = coalesce(nullif(btrim(coalesce(b->>'admin_notes', '')), ''), admin_notes),
        updated_by = auth.uid(),
        updated_at = clock_timestamp()
    WHERE id = v_booking.id
    RETURNING * INTO v_booking;

    INSERT INTO nomothea_portal.inquiry_events (scope, inquiry_id, actor_id, event_type, summary, metadata)
    VALUES (
      s, v_booking.inquiry_id, auth.uid(), 'consultation.confirmed',
      'Consultation confirmed for ' || to_char(v_booking.proposed_start_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI') || ' Manila.',
      jsonb_build_object('booking_id', v_booking.id)
    );
    RETURN to_jsonb(v_booking);

  ELSIF op = 'reschedule' THEN
    IF v_booking.availability_id IS NOT NULL THEN
      UPDATE nomothea_portal.consultation_availability
      SET status = 'available', updated_at = clock_timestamp()
      WHERE id = v_booking.availability_id AND status = 'booked';
    END IF;

    v_avail_id := nullif(b->>'availability_id', '')::uuid;
    IF v_avail_id IS NOT NULL THEN
      SELECT * INTO v_avail FROM nomothea_portal.consultation_availability
      WHERE id = v_avail_id AND scope = s FOR UPDATE;
      IF NOT FOUND OR v_avail.status <> 'available' THEN
        RAISE EXCEPTION 'Replacement consultation slot is unavailable' USING ERRCODE = '40001';
      END IF;
      v_start := v_avail.slot_start_at;
      v_end := v_avail.slot_end_at;
    ELSE
      v_start := (b->>'proposed_start_at')::timestamptz;
      v_end := (b->>'proposed_end_at')::timestamptz;
    END IF;

    UPDATE nomothea_portal.consultation_bookings
    SET status = 'rescheduled',
        availability_id = v_avail_id,
        proposed_start_at = v_start,
        proposed_end_at = v_end,
        admin_notes = coalesce(nullif(btrim(coalesce(b->>'admin_notes', '')), ''), admin_notes),
        updated_by = auth.uid(),
        updated_at = clock_timestamp()
    WHERE id = v_booking.id
    RETURNING * INTO v_booking;

    INSERT INTO nomothea_portal.inquiry_events (scope, inquiry_id, actor_id, event_type, summary, metadata)
    VALUES (
      s, v_booking.inquiry_id, auth.uid(), 'consultation.rescheduled',
      'Consultation rescheduled to ' || to_char(v_start AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI') || ' Manila.',
      jsonb_build_object('booking_id', v_booking.id, 'availability_id', v_avail_id)
    );
    RETURN to_jsonb(v_booking);

  ELSIF op = 'cancel' THEN
    IF v_booking.availability_id IS NOT NULL THEN
      UPDATE nomothea_portal.consultation_availability
      SET status = 'available', updated_at = clock_timestamp()
      WHERE id = v_booking.availability_id AND status = 'booked';
    END IF;

    UPDATE nomothea_portal.consultation_bookings
    SET status = 'cancelled',
        admin_notes = coalesce(nullif(btrim(coalesce(b->>'admin_notes', '')), ''), admin_notes),
        updated_by = auth.uid(),
        updated_at = clock_timestamp()
    WHERE id = v_booking.id
    RETURNING * INTO v_booking;

    INSERT INTO nomothea_portal.inquiry_events (scope, inquiry_id, actor_id, event_type, summary, metadata)
    VALUES (
      s, v_booking.inquiry_id, auth.uid(), 'consultation.cancelled',
      'Consultation cancelled.',
      jsonb_build_object('booking_id', v_booking.id)
    );
    RETURN to_jsonb(v_booking);
  END IF;

  RAISE EXCEPTION 'Unknown consultation action' USING ERRCODE = '22023';
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.intake_forward_to_lawyer(s text, target_inquiry uuid, p_handoff_summary text DEFAULT '')
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_q nomothea_portal.public_inquiries%ROWTYPE;
  v_summary text := btrim(coalesce(p_handoff_summary, ''));
BEGIN
  IF NOT nomothea_portal.can_manage_intake(s) THEN
    RAISE EXCEPTION 'Intake handoff access denied' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_q FROM nomothea_portal.public_inquiries
  WHERE id = target_inquiry AND scope = s FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inquiry not found' USING ERRCODE = 'P0002';
  END IF;

  -- Prevent duplicate handoffs or forwarding already-decided inquiries
  IF v_q.workflow_status IN ('forwarded_to_lawyer', 'under_lawyer_review', 'accepted', 'matter_created', 'declined', 'closed') THEN
    RAISE EXCEPTION 'Inquiry is already forwarded or resolved' USING ERRCODE = '23505';
  END IF;

  IF v_summary = '' THEN
    v_summary := coalesce(nullif(btrim(v_q.intake_summary), ''), 'Prepared for supervising lawyer review.');
  END IF;

  UPDATE nomothea_portal.public_inquiries
  SET
    workflow_status = 'forwarded_to_lawyer',
    forwarded_by = auth.uid(),
    forwarded_at = clock_timestamp(),
    handoff_summary = left(v_summary, 4000),
    updated_at = clock_timestamp()
  WHERE id = target_inquiry
  RETURNING * INTO v_q;

  INSERT INTO nomothea_portal.inquiry_events (
    scope, inquiry_id, actor_id, event_type, summary, visibility, metadata
  ) VALUES (
    s, target_inquiry, auth.uid(), 'inquiry.forwarded_to_lawyer',
    'Forwarded to supervising lawyer for review: ' || left(v_summary, 200),
    'internal',
    jsonb_build_object('forwarded_by', auth.uid(), 'forwarded_at', v_q.forwarded_at)
  );

  RETURN to_jsonb(v_q);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.intake_lawyer_decision(s text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_inquiry_id uuid := (b->>'inquiry_id')::uuid;
  v_action text := btrim(coalesce(b->>'decision', ''));
  v_note text := btrim(coalesce(b->>'note', ''));
  v_q nomothea_portal.public_inquiries%ROWTYPE;
BEGIN
  -- STRICT LEGAL AUTHORITY GATE: ONLY supervising lawyers may decide inquiries
  IF NOT nomothea_portal.can_author(s) THEN
    RAISE EXCEPTION 'Only supervising lawyers may make legal review and engagement decisions' USING ERRCODE = '42501';
  END IF;

  IF v_action NOT IN ('mark_under_review', 'return_to_secretary', 'accept', 'decline') THEN
    RAISE EXCEPTION 'Invalid lawyer decision action' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_q FROM nomothea_portal.public_inquiries
  WHERE id = v_inquiry_id AND scope = s FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inquiry not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_q.workflow_status = 'matter_created' THEN
    RAISE EXCEPTION 'A matter has already been created from this inquiry' USING ERRCODE = '23505';
  END IF;

  IF v_action IN ('return_to_secretary', 'accept', 'decline') AND char_length(v_note) < 3 THEN
    RAISE EXCEPTION 'Record a clear decision note or instruction' USING ERRCODE = '22023';
  END IF;

  IF v_action = 'mark_under_review' THEN
    UPDATE nomothea_portal.public_inquiries
    SET workflow_status = 'under_lawyer_review',
        updated_at = clock_timestamp()
    WHERE id = v_inquiry_id
    RETURNING * INTO v_q;

    INSERT INTO nomothea_portal.inquiry_events (scope, inquiry_id, actor_id, event_type, summary, visibility)
    VALUES (s, v_inquiry_id, auth.uid(), 'inquiry.under_lawyer_review', 'Marked under supervising lawyer review.', 'internal');

  ELSIF v_action = 'return_to_secretary' THEN
    UPDATE nomothea_portal.public_inquiries
    SET workflow_status = 'returned_to_secretary',
        lawyer_decision = 'returned_for_info',
        lawyer_decided_by = auth.uid(),
        lawyer_decided_at = clock_timestamp(),
        lawyer_decision_note = left(v_note, 2000),
        updated_at = clock_timestamp()
    WHERE id = v_inquiry_id
    RETURNING * INTO v_q;

    INSERT INTO nomothea_portal.inquiry_events (scope, inquiry_id, actor_id, event_type, summary, visibility)
    VALUES (s, v_inquiry_id, auth.uid(), 'inquiry.returned_to_secretary', 'Returned to secretary for follow-up: ' || left(v_note, 200), 'internal');

  ELSIF v_action = 'accept' THEN
    UPDATE nomothea_portal.public_inquiries
    SET workflow_status = 'accepted',
        lawyer_decision = 'accepted',
        lawyer_decided_by = auth.uid(),
        lawyer_decided_at = clock_timestamp(),
        lawyer_decision_note = left(v_note, 2000),
        updated_at = clock_timestamp()
    WHERE id = v_inquiry_id
    RETURNING * INTO v_q;

    INSERT INTO nomothea_portal.inquiry_events (scope, inquiry_id, actor_id, event_type, summary, visibility)
    VALUES (s, v_inquiry_id, auth.uid(), 'inquiry.accepted', 'Engagement accepted by supervising lawyer: ' || left(v_note, 200), 'internal');

  ELSIF v_action = 'decline' THEN
    UPDATE nomothea_portal.public_inquiries
    SET workflow_status = 'declined',
        state = 'dismissed',
        resolved_at = clock_timestamp(),
        resolution_payload = jsonb_build_object('decision', 'declined', 'reason', left(v_note, 1000)),
        lawyer_decision = 'declined',
        lawyer_decided_by = auth.uid(),
        lawyer_decided_at = clock_timestamp(),
        lawyer_decision_note = left(v_note, 2000),
        updated_at = clock_timestamp()
    WHERE id = v_inquiry_id
    RETURNING * INTO v_q;

    INSERT INTO nomothea_portal.inquiry_events (scope, inquiry_id, actor_id, event_type, summary, visibility)
    VALUES (s, v_inquiry_id, auth.uid(), 'inquiry.declined', 'Inquiry declined by supervising lawyer: ' || left(v_note, 200), 'internal');
  END IF;

  RETURN to_jsonb(v_q);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.intake_authorize_matter(s text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_inquiry_id uuid := (b->>'inquiry_id')::uuid;
  v_case_id uuid := coalesce(nullif(b->>'case_id', '')::uuid, gen_random_uuid());
  v_q nomothea_portal.public_inquiries%ROWTYPE;
  v_ref text;
  v_title text;
  v_cat text;
  v_parties text;
  v_summary text;
  v_stage text := coalesce(nullif(btrim(coalesce(b->>'initial_stage', '')), ''), 'engaged');
  v_conflict_note text := coalesce(nullif(btrim(coalesce(b->>'conflict_reason', '')), ''), 'Conflict cleared during lawyer inquiry review.');
  v_engage_note text;
BEGIN
  -- STRICT LEGAL AUTHORITY GATE: ONLY supervising lawyers may authorize matter creation
  IF NOT nomothea_portal.can_author(s) THEN
    RAISE EXCEPTION 'Only supervising lawyers may authorize matter creation' USING ERRCODE = '42501';
  END IF;

  IF v_stage NOT IN ('conflict_cleared', 'engaged') THEN
    RAISE EXCEPTION 'Authorized matter stage must be conflict_cleared or engaged' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_q FROM nomothea_portal.public_inquiries
  WHERE id = v_inquiry_id AND scope = s FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inquiry not found' USING ERRCODE = 'P0002';
  END IF;

  -- Prevent duplicate matter creation
  IF v_q.case_id IS NOT NULL OR v_q.workflow_status = 'matter_created' THEN
    RAISE EXCEPTION 'A matter has already been created from this inquiry' USING ERRCODE = '23505';
  END IF;

  IF v_q.workflow_status <> 'accepted' THEN
    RAISE EXCEPTION 'Accept the engagement before authorizing matter creation' USING ERRCODE = '42501';
  END IF;

  v_ref := btrim(coalesce(
    nullif(btrim(coalesce(b->>'reference', '')), ''),
    'RB-' || upper(left(replace(v_q.id::text, '-', ''), 8))
  ));
  v_title := left(btrim(coalesce(
    nullif(btrim(coalesce(b->>'title', '')), ''),
    coalesce(v_q.payload->>'category', 'Matter') || ' · ' || coalesce(v_q.payload->>'name', 'Client')
  )), 140);
  v_cat := left(btrim(coalesce(nullif(btrim(coalesce(b->>'category', '')), ''), v_q.payload->>'category', 'Other')), 100);
  v_parties := left(btrim(coalesce(nullif(btrim(coalesce(b->>'parties', '')), ''), nullif(btrim(coalesce(v_q.payload->>'parties', '')), ''), v_q.payload->>'name', 'Unlisted')), 1000);
  v_summary := left(btrim(coalesce(
    nullif(btrim(coalesce(b->>'summary', '')), ''),
    'Originating Inquiry: QI-' || upper(left(replace(v_q.id::text, '-', ''), 12))
      || E'\nClient: ' || coalesce(v_q.payload->>'name', '') || ' <' || coalesce(v_q.payload->>'email', '') || '>'
      || CASE WHEN coalesce(v_q.handoff_summary, '') <> '' THEN E'\nSecretary Handoff: ' || v_q.handoff_summary ELSE '' END
      || E'\n\nOriginal Inquiry:\n' || coalesce(v_q.payload->>'summary', '')
  )), 4000);
  v_engage_note := left(coalesce(nullif(btrim(coalesce(b->>'engagement_reason', '')), ''), v_q.lawyer_decision_note, 'Engagement approved by supervising lawyer.'), 2000);

  INSERT INTO nomothea_portal.office_cases (
    id, scope, owner_id, recipient_id, file_ref, title, category, parties, summary,
    stage, conflict_reason, engagement_reason, origin_inquiry_id
  ) VALUES (
    v_case_id, s, auth.uid(), NULL, v_ref, v_title, v_cat, v_parties, v_summary,
    v_stage, v_conflict_note, v_engage_note, v_q.id
  );

  UPDATE nomothea_portal.public_inquiries
  SET
    state = 'imported',
    workflow_status = 'matter_created',
    case_id = v_case_id,
    resolved_at = clock_timestamp(),
    resolution_payload = jsonb_build_object(
      'caseId', v_case_id,
      'reference', v_ref,
      'title', v_title,
      'authorized_by', auth.uid()
    ),
    matter_authorized_by = auth.uid(),
    matter_authorized_at = clock_timestamp(),
    updated_at = clock_timestamp()
  WHERE id = v_q.id;

  -- Link all pre-engagement intake communications & audit events to the newly created matter
  UPDATE nomothea_portal.inquiry_communications
  SET case_id = v_case_id
  WHERE inquiry_id = v_q.id AND case_id IS NULL;

  INSERT INTO nomothea_portal.office_events (scope, owner_id, case_id, event, reason)
  VALUES (
    s, auth.uid(), v_case_id, 'inquiry.matter_authorized',
    'Authorized from inquiry QI-' || upper(left(replace(v_q.id::text, '-', ''), 12)) || '; ' || v_engage_note
  );

  INSERT INTO nomothea_portal.inquiry_events (
    scope, inquiry_id, case_id, actor_id, event_type, summary, visibility, metadata
  ) VALUES (
    s, v_q.id, v_case_id, auth.uid(), 'matter.created',
    'Supervising lawyer authorized matter ' || v_ref || ' (' || v_title || ').',
    'internal',
    jsonb_build_object('case_id', v_case_id, 'file_ref', v_ref, 'stage', v_stage)
  );

  RETURN jsonb_build_object(
    'inquiry_id', v_q.id,
    'case_id', v_case_id,
    'file_ref', v_ref,
    'title', v_title,
    'stage', v_stage,
    'workflow_status', 'matter_created'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.matter_unified_timeline(s text, target_case uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_owner uuid;
  v_origin_inquiry uuid;
  v_is_lawyer boolean := nomothea_portal.can_author(s);
BEGIN
  IF NOT nomothea_portal.mfa() THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE = '42501';
  END IF;
  SELECT owner_id, origin_inquiry_id INTO v_owner, v_origin_inquiry
  FROM nomothea_portal.office_cases
  WHERE id = target_case AND scope = s;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Matter not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_owner, target_case) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(item ORDER BY happened_at DESC)
    FROM (
      -- Originating inquiry lifecycle events
      SELECT
        ev.created_at AS happened_at,
        jsonb_build_object(
          'source', 'inquiry_event',
          'event_type', ev.event_type,
          'summary', ev.summary,
          'actor_name', m.display_name,
          'visibility', ev.visibility,
          'inquiry_id', ev.inquiry_id,
          'case_id', target_case,
          'happened_at', ev.created_at
        ) AS item
      FROM nomothea_portal.inquiry_events ev
      LEFT JOIN nomothea_portal.memberships m ON m.scope = ev.scope AND m.user_id = ev.actor_id
      WHERE (ev.case_id = target_case OR (v_origin_inquiry IS NOT NULL AND ev.inquiry_id = v_origin_inquiry))
        AND (v_is_lawyer OR ev.visibility <> 'lawyer_only')

      UNION ALL

      -- Matter office events
      SELECT
        oe.created_at AS happened_at,
        jsonb_build_object(
          'source', 'office_event',
          'event_type', oe.event,
          'summary', coalesce(nullif(oe.reason, ''), oe.event),
          'actor_name', m.display_name,
          'visibility', 'internal',
          'case_id', oe.case_id,
          'happened_at', oe.created_at
        ) AS item
      FROM nomothea_portal.office_events oe
      LEFT JOIN nomothea_portal.memberships m ON m.scope = oe.scope AND m.user_id = oe.owner_id
      WHERE oe.scope = s AND oe.case_id = target_case

      UNION ALL

      -- Inquiry & matter email/call communications
      SELECT
        c.created_at AS happened_at,
        jsonb_build_object(
          'source', 'communication',
          'event_type', 'comm.' || c.direction || '.' || c.comm_type,
          'summary', c.subject || ' [' || c.delivery_status || ']',
          'actor_name', m.display_name,
          'visibility', 'internal',
          'inquiry_id', c.inquiry_id,
          'case_id', target_case,
          'happened_at', c.created_at
        ) AS item
      FROM nomothea_portal.inquiry_communications c
      LEFT JOIN nomothea_portal.memberships m ON m.scope = c.scope AND m.user_id = c.actor_id
      WHERE c.scope = s AND (c.case_id = target_case OR (v_origin_inquiry IS NOT NULL AND c.inquiry_id = v_origin_inquiry))

      UNION ALL

      -- Daily order execution updates
      SELECT
        du.created_at AS happened_at,
        jsonb_build_object(
          'source', 'daily_order',
          'event_type', 'order.' || du.update_type,
          'summary', o.title || ': ' || du.note,
          'actor_name', m.display_name,
          'visibility', 'internal',
          'case_id', o.case_id,
          'happened_at', du.created_at
        ) AS item
      FROM nomothea_portal.daily_order_updates du
      JOIN nomothea_portal.daily_orders o ON o.id = du.order_id
      LEFT JOIN nomothea_portal.memberships m ON m.scope = o.scope AND m.user_id = du.actor_id
      WHERE o.scope = s AND o.case_id = target_case

      UNION ALL

      -- Approved client releases
      SELECT
        r.approved_at AS happened_at,
        jsonb_build_object(
          'source', 'client_release',
          'event_type', 'release.' || r.kind,
          'summary', r.title,
          'actor_name', m.display_name,
          'visibility', 'client_visible',
          'case_id', r.case_id,
          'happened_at', r.approved_at
        ) AS item
      FROM nomothea_portal.releases r
      LEFT JOIN nomothea_portal.memberships m ON m.scope = r.scope AND m.user_id = r.author_id
      WHERE r.scope = s AND r.case_id = target_case
    ) combined
  ), '[]'::jsonb);
END;
$function$;

-- 11. Public PostgREST RPC Wrappers (SECURITY INVOKER delegating to nomothea_portal.*)
CREATE OR REPLACE FUNCTION public.nomothea_intake_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.intake_list(s, filters); $$;

CREATE OR REPLACE FUNCTION public.nomothea_intake_detail(s text, target_inquiry uuid)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.intake_detail(s, target_inquiry); $$;

CREATE OR REPLACE FUNCTION public.nomothea_intake_update_admin(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.intake_update_admin(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_intake_note_add(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.intake_note_add(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_intake_comm_record(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.intake_comm_record(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_intake_comm_update_delivery(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.intake_comm_update_delivery(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_consultation_availability_list(s text, filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.consultation_availability_list(s, filters); $$;

CREATE OR REPLACE FUNCTION public.nomothea_consultation_availability_manage(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.consultation_availability_manage(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_consultation_booking_action(s text, op text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.consultation_booking_action(s, op, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_intake_forward_to_lawyer(s text, target_inquiry uuid, p_handoff_summary text DEFAULT '')
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.intake_forward_to_lawyer(s, target_inquiry, p_handoff_summary); $$;

CREATE OR REPLACE FUNCTION public.nomothea_intake_lawyer_decision(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.intake_lawyer_decision(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_intake_authorize_matter(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.intake_authorize_matter(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_matter_unified_timeline(s text, target_case uuid)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.matter_unified_timeline(s, target_case); $$;

-- 12. Strict EXECUTE grants (revoke from PUBLIC & anon; grant only to authenticated & service_role)
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'nomothea_portal.is_secretary(text)',
    'nomothea_portal.can_manage_intake(text)',
    'nomothea_portal.intake_list(text, jsonb)',
    'nomothea_portal.intake_detail(text, uuid)',
    'nomothea_portal.intake_update_admin(text, jsonb)',
    'nomothea_portal.intake_note_add(text, jsonb)',
    'nomothea_portal.intake_comm_record(text, jsonb)',
    'nomothea_portal.intake_comm_update_delivery(text, jsonb)',
    'nomothea_portal.consultation_availability_list(text, jsonb)',
    'nomothea_portal.consultation_availability_manage(text, jsonb)',
    'nomothea_portal.consultation_booking_action(text, text, jsonb)',
    'nomothea_portal.intake_forward_to_lawyer(text, uuid, text)',
    'nomothea_portal.intake_lawyer_decision(text, jsonb)',
    'nomothea_portal.intake_authorize_matter(text, jsonb)',
    'nomothea_portal.matter_unified_timeline(text, uuid)',
    'public.nomothea_intake_list(text, jsonb)',
    'public.nomothea_intake_detail(text, uuid)',
    'public.nomothea_intake_update_admin(text, jsonb)',
    'public.nomothea_intake_note_add(text, jsonb)',
    'public.nomothea_intake_comm_record(text, jsonb)',
    'public.nomothea_intake_comm_update_delivery(text, jsonb)',
    'public.nomothea_consultation_availability_list(text, jsonb)',
    'public.nomothea_consultation_availability_manage(text, jsonb)',
    'public.nomothea_consultation_booking_action(text, text, jsonb)',
    'public.nomothea_intake_forward_to_lawyer(text, uuid, text)',
    'public.nomothea_intake_lawyer_decision(text, jsonb)',
    'public.nomothea_intake_authorize_matter(text, jsonb)',
    'public.nomothea_matter_unified_timeline(text, uuid)'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon, authenticated, service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated, service_role';
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
