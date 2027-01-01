-- Forward-only, additive: read-only assignment board for supervising lawyers.
-- Lists the matters the caller owns in this scope, each matter's staff assignments,
-- and the active internal staff who can be assigned. Mirrors the authorization of
-- nomothea_portal.matter_assign_staff (firm lawyer who owns the matter).
CREATE OR REPLACE FUNCTION nomothea_portal.matter_assignment_board(s text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  u uuid := auth.uid();
BEGIN
  IF NOT coalesce(nomothea_portal.mfa(), false) THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
  END IF;
  IF NOT coalesce(nomothea_portal.is_firm_lawyer(s, u), false) THEN
    RAISE EXCEPTION 'Only supervising lawyers may view matter assignments' USING ERRCODE='42501';
  END IF;

  RETURN jsonb_build_object(
    'scope', s,
    'matters', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id,
        'file_ref', c.file_ref,
        'title', c.title,
        'stage', c.stage,
        'assignments', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id', a.id,
            'user_id', a.user_id,
            'name', coalesce(nullif(btrim(m.display_name), ''), 'Staff member'),
            'assignment_role', a.assignment_role,
            'member_role', m.role,
            'active', a.active AND a.revoked_at IS NULL,
            'assigned_at', a.created_at,
            'revoked_at', a.revoked_at
          ) ORDER BY (a.active AND a.revoked_at IS NULL) DESC, m.display_name, a.user_id)
          FROM nomothea_portal.matter_assignments a
          LEFT JOIN nomothea_portal.memberships m ON m.scope = a.scope AND m.user_id = a.user_id
          WHERE a.scope = c.scope AND a.owner_id = c.owner_id AND a.case_id = c.id
        ), '[]'::jsonb)
      ) ORDER BY c.updated_at DESC, c.file_ref)
      FROM (
        SELECT id, scope, owner_id, file_ref, title, stage, updated_at
        FROM nomothea_portal.office_cases
        WHERE scope = s AND owner_id = u
        ORDER BY updated_at DESC
        LIMIT 200
      ) c
    ), '[]'::jsonb),
    'staff', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', m.user_id,
        'name', coalesce(nullif(btrim(m.display_name), ''), 'Staff member'),
        'role', m.role
      ) ORDER BY m.display_name, m.user_id)
      FROM nomothea_portal.memberships m
      WHERE m.scope = s
        AND m.active
        AND m.role IN ('associate', 'paralegal', 'coordinator')
    ), '[]'::jsonb)
  );
END
$function$;

CREATE OR REPLACE FUNCTION public.nomothea_matter_assignment_board(s text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT nomothea_portal.matter_assignment_board(s);
$function$;

REVOKE ALL ON FUNCTION nomothea_portal.matter_assignment_board(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.nomothea_matter_assignment_board(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION nomothea_portal.matter_assignment_board(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.nomothea_matter_assignment_board(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
