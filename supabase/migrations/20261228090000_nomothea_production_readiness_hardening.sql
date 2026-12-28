-- Forward-only, idempotent Nomothea production readiness hardening migration (PostgreSQL 17).
-- Remediates:
--   RB-001: Aligns column defaults and CHECK constraints on public_inquiries and discovery_plan_sections.
--   RB-008: Revokes default PUBLIC/anon EXECUTE privileges on all nomothea_portal schema functions.
--   RB-005: Adds durable, idempotent deadline reminder scheduling and immutable audit tables.

BEGIN;

-- ============================================================================
-- 1. RB-001: public_inquiries.intake_practice default & CHECK alignment
-- ============================================================================
DO $$
DECLARE
  c record;
BEGIN
  IF to_regclass('nomothea_portal.public_inquiries') IS NOT NULL THEN
    -- Normalize any legacy practice values before tightening the CHECK constraint.
    UPDATE nomothea_portal.public_inquiries
    SET intake_practice = 'rullan-borromeo'
    WHERE intake_practice IN ('calibugan', 'rullan_borromeo');

    FOR c IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'nomothea_portal.public_inquiries'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%intake_practice%'
    LOOP
      EXECUTE format('ALTER TABLE nomothea_portal.public_inquiries DROP CONSTRAINT %I', c.conname);
    END LOOP;

    ALTER TABLE nomothea_portal.public_inquiries
      ALTER COLUMN intake_practice SET DEFAULT 'rullan-borromeo';

    ALTER TABLE nomothea_portal.public_inquiries
      ADD CONSTRAINT public_inquiries_intake_practice_check
      CHECK (intake_practice = 'rullan-borromeo');
  END IF;
END
$$;

-- ============================================================================
-- 2. RB-001: discovery_plan_sections.plan_key default & CHECK alignment
-- ============================================================================
DO $$
DECLARE
  c record;
BEGIN
  IF to_regclass('nomothea_portal.discovery_plan_sections') IS NOT NULL THEN
    FOR c IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'nomothea_portal.discovery_plan_sections'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%plan_key%'
    LOOP
      EXECUTE format('ALTER TABLE nomothea_portal.discovery_plan_sections DROP CONSTRAINT %I', c.conname);
    END LOOP;

    UPDATE nomothea_portal.discovery_plan_sections
    SET plan_key = 'nomothea-rullan-borromeo-v1'
    WHERE plan_key = 'calibugan-v3.0-20261210';

    ALTER TABLE nomothea_portal.discovery_plan_sections
      ALTER COLUMN plan_key SET DEFAULT 'nomothea-rullan-borromeo-v1';

    ALTER TABLE nomothea_portal.discovery_plan_sections
      ADD CONSTRAINT discovery_plan_sections_plan_key_check
      CHECK (plan_key = 'nomothea-rullan-borromeo-v1');
  END IF;
END
$$;

-- ============================================================================
-- 3. RB-008: Least-privilege function execution hardening on nomothea_portal
-- ============================================================================
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA nomothea_portal FROM PUBLIC, anon;
-- PostgreSQL built-in default grants EXECUTE on new functions to PUBLIC globally;
-- revoking globally ensures newly created functions are fail-closed until explicitly granted.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA nomothea_portal
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. RB-005: Durable deadline reminder scheduling & immutable audit trail
-- ============================================================================
CREATE TABLE IF NOT EXISTS nomothea_portal.deadline_reminder_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  deadline_id uuid NOT NULL,
  case_id uuid,
  owner_id uuid NOT NULL,
  reminder_kind text NOT NULL CHECK (reminder_kind IN ('due_7d', 'due_3d', 'due_1d', 'due_today', 'overdue')),
  due_date date NOT NULL,
  scheduled_for_manila date NOT NULL,
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 160),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dispatched', 'retrying', 'dead_letter', 'cancelled')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0 AND attempt_count <= 10),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_error_code text,
  correlation_id text NOT NULL CHECK (length(correlation_id) BETWEEN 8 AND 120),
  subject_label text NOT NULL CHECK (length(subject_label) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  dispatched_at timestamptz
);

CREATE INDEX IF NOT EXISTS deadline_reminder_jobs_queue_idx
  ON nomothea_portal.deadline_reminder_jobs(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS deadline_reminder_jobs_owner_idx
  ON nomothea_portal.deadline_reminder_jobs(scope, owner_id, scheduled_for_manila DESC);

CREATE TABLE IF NOT EXISTS nomothea_portal.deadline_reminder_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES nomothea_portal.deadline_reminder_jobs(id) ON DELETE RESTRICT,
  event text NOT NULL CHECK (event IN ('job.queued', 'job.dispatched', 'job.retry_scheduled', 'job.dead_lettered', 'job.cancelled')),
  correlation_id text NOT NULL CHECK (length(correlation_id) BETWEEN 8 AND 120),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS deadline_reminder_events_job_idx
  ON nomothea_portal.deadline_reminder_events(job_id, id DESC);

ALTER TABLE nomothea_portal.deadline_reminder_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE nomothea_portal.deadline_reminder_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON nomothea_portal.deadline_reminder_jobs, nomothea_portal.deadline_reminder_events
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE nomothea_portal.deadline_reminder_events_id_seq
  FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'nomothea_portal' AND p.proname = 'block_audit_delete'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'deadline_reminder_events_no_delete'
      AND tgrelid = 'nomothea_portal.deadline_reminder_events'::regclass
  ) THEN
    CREATE TRIGGER deadline_reminder_events_no_delete
      BEFORE DELETE OR UPDATE ON nomothea_portal.deadline_reminder_events
      FOR EACH ROW EXECUTE FUNCTION nomothea_portal.block_audit_delete();
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION nomothea_portal.list_deadline_reminders(s text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, nomothea_portal, pg_temp
AS $$
DECLARE
  u uuid := auth.uid();
BEGIN
  IF s NOT IN ('review', 'live') OR NOT nomothea_portal.can_author(s) THEN
    RAISE EXCEPTION 'Office access denied' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', j.id,
      'deadlineId', j.deadline_id,
      'caseId', j.case_id,
      'reminderKind', j.reminder_kind,
      'dueDate', j.due_date,
      'scheduledForManila', j.scheduled_for_manila,
      'status', j.status,
      'attemptCount', j.attempt_count,
      'subjectLabel', j.subject_label,
      'dispatchedAt', j.dispatched_at,
      'updatedAt', j.updated_at
    ) ORDER BY j.due_date ASC, j.created_at DESC)
    FROM nomothea_portal.deadline_reminder_jobs j
    WHERE j.scope = s AND j.owner_id = u
    LIMIT 200
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION nomothea_portal.list_deadline_reminders(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION nomothea_portal.list_deadline_reminders(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.nomothea_deadline_reminders(s text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT nomothea_portal.list_deadline_reminders(s)
$$;

REVOKE ALL ON FUNCTION public.nomothea_deadline_reminders(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nomothea_deadline_reminders(text) TO authenticated;

COMMIT;
