
-- Rullan-Borromeo Law: Extend roles and add matter-scoped assignments
-- Strictly additive. Preserves existing can_author(s), mfa(), releases, and all existing rows.

ALTER TABLE calibugan_portal.memberships
  DROP CONSTRAINT IF EXISTS memberships_role_check;

ALTER TABLE calibugan_portal.memberships
  ADD CONSTRAINT memberships_role_check
  CHECK (role = ANY (ARRAY[
    'review_operator'::text,
    'attorney'::text,
    'associate'::text,
    'paralegal'::text,
    'coordinator'::text,
    'admin'::text,
    'client'::text
  ]));

CREATE TABLE IF NOT EXISTS calibugan_portal.matter_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  user_id uuid NOT NULL,
  assignment_role text NOT NULL CHECK (assignment_role IN ('lawyer', 'associate', 'paralegal', 'coordinator')),
  can_approve_deadlines boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  assigned_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  UNIQUE (scope, case_id, user_id),
  FOREIGN KEY (scope, owner_id, case_id) REFERENCES calibugan_portal.office_cases(scope, owner_id, id),
  FOREIGN KEY (scope, user_id) REFERENCES calibugan_portal.memberships(scope, user_id),
  FOREIGN KEY (scope, assigned_by) REFERENCES calibugan_portal.memberships(scope, user_id),
  CHECK (
    (can_approve_deadlines = false) OR (assignment_role IN ('lawyer', 'associate'))
  )
);

CREATE INDEX IF NOT EXISTS idx_matter_assignments_user
  ON calibugan_portal.matter_assignments (scope, user_id, active);

CREATE INDEX IF NOT EXISTS idx_matter_assignments_case
  ON calibugan_portal.matter_assignments (scope, owner_id, case_id, active);

ALTER TABLE calibugan_portal.matter_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.matter_assignments FROM PUBLIC, anon, authenticated;

-- Helper: true ONLY for the authorized firm lawyer (attorney in live, review_operator in review) with MFA
CREATE OR REPLACE FUNCTION calibugan_portal.is_firm_lawyer(s text, target_owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
  SELECT calibugan_portal.can_author(s) AND auth.uid() = target_owner;
$$;

-- Helper: true if caller is firm lawyer OR actively assigned internal staff (NOT client) with MFA
CREATE OR REPLACE FUNCTION calibugan_portal.can_access_matter(s text, target_owner uuid, target_case uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
  SELECT calibugan_portal.mfa() AND (
    calibugan_portal.is_firm_lawyer(s, target_owner)
    OR EXISTS (
      SELECT 1
      FROM calibugan_portal.matter_assignments ma
      JOIN calibugan_portal.memberships m
        ON m.scope = ma.scope AND m.user_id = ma.user_id AND m.active
      WHERE ma.scope = s
        AND ma.owner_id = target_owner
        AND ma.case_id = target_case
        AND ma.user_id = auth.uid()
        AND ma.active
        AND ma.revoked_at IS NULL
        AND m.role IN ('attorney', 'review_operator', 'associate', 'paralegal', 'coordinator')
    )
  );
$$;

-- Helper: true ONLY for authorized lawyer with deadline-approval authority (NEVER paralegal, coordinator, admin, or client)
CREATE OR REPLACE FUNCTION calibugan_portal.can_approve_deadline(s text, target_owner uuid, target_case uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
  SELECT calibugan_portal.mfa() AND (
    calibugan_portal.is_firm_lawyer(s, target_owner)
    OR EXISTS (
      SELECT 1
      FROM calibugan_portal.matter_assignments ma
      JOIN calibugan_portal.memberships m
        ON m.scope = ma.scope AND m.user_id = ma.user_id AND m.active
      WHERE ma.scope = s
        AND ma.owner_id = target_owner
        AND ma.case_id = target_case
        AND ma.user_id = auth.uid()
        AND ma.active
        AND ma.revoked_at IS NULL
        AND ma.can_approve_deadlines = true
        AND m.role IN ('attorney', 'review_operator', 'associate')
    )
  );
$$;

-- Lawyer-only RPC to assign/revoke staff on a matter
CREATE OR REPLACE FUNCTION calibugan_portal.matter_assign_staff(
  s text,
  target_case uuid,
  target_user uuid,
  p_role text,
  p_can_approve_deadlines boolean DEFAULT false,
  p_active boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  member_role text;
  aid uuid;
BEGIN
  IF NOT calibugan_portal.is_firm_lawyer(s, u) THEN
    RAISE EXCEPTION 'Only an authorized lawyer can manage matter assignments' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM calibugan_portal.office_cases WHERE id = target_case AND scope = s AND owner_id = u) THEN
    RAISE EXCEPTION 'Matter unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT role INTO member_role FROM calibugan_portal.memberships WHERE scope = s AND user_id = target_user AND active;
  IF member_role IS NULL OR member_role = 'client' THEN
    RAISE EXCEPTION 'Target user must be an active internal member' USING ERRCODE = '22023';
  END IF;
  IF p_can_approve_deadlines AND (p_role NOT IN ('lawyer', 'associate') OR member_role NOT IN ('attorney', 'review_operator', 'associate')) THEN
    RAISE EXCEPTION 'Deadline approval authority cannot be granted to this role' USING ERRCODE = '42501';
  END IF;

  INSERT INTO calibugan_portal.matter_assignments(scope, owner_id, case_id, user_id, assignment_role, can_approve_deadlines, active, assigned_by, revoked_at)
  VALUES (s, u, target_case, target_user, p_role, p_can_approve_deadlines, p_active, u, CASE WHEN p_active THEN NULL ELSE clock_timestamp() END)
  ON CONFLICT (scope, case_id, user_id) DO UPDATE SET
    assignment_role = EXCLUDED.assignment_role,
    can_approve_deadlines = EXCLUDED.can_approve_deadlines,
    active = EXCLUDED.active,
    revoked_at = CASE WHEN EXCLUDED.active THEN NULL ELSE clock_timestamp() END,
    updated_at = clock_timestamp()
  RETURNING id INTO aid;

  INSERT INTO calibugan_portal.office_events(scope, owner_id, case_id, event, reason)
  VALUES (s, u, target_case, CASE WHEN p_active THEN 'assignment.updated' ELSE 'assignment.revoked' END, p_role);

  RETURN jsonb_build_object('id', aid, 'case_id', target_case, 'user_id', target_user, 'role', p_role, 'active', p_active, 'can_approve_deadlines', p_can_approve_deadlines);
END;
$$;

REVOKE ALL ON FUNCTION calibugan_portal.is_firm_lawyer(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION calibugan_portal.can_access_matter(text, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION calibugan_portal.can_approve_deadline(text, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION calibugan_portal.matter_assign_staff(text, uuid, uuid, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.matter_assign_staff(text, uuid, uuid, text, boolean, boolean) TO authenticated;
