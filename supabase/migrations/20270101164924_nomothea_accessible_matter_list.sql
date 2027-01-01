-- Forward-only, additive: list every matter the current session can access,
-- including assigned matters that do not yet have orders or other work items.
CREATE OR REPLACE FUNCTION nomothea_portal.matter_list_accessible(s text)
 RETURNS TABLE (id uuid, file_ref text, title text, stage text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
BEGIN
  IF NOT coalesce(nomothea_portal.mfa(), false) THEN
    RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM nomothea_portal.memberships m
    WHERE m.user_id = auth.uid()
      AND m.active
      AND m.scope = s
      AND m.role IN ('review_operator', 'managing_partner', 'admin', 'attorney', 'associate', 'paralegal', 'coordinator')
  ) THEN
    RAISE EXCEPTION 'Staff access is required for practice operations.' USING ERRCODE='42501';
  END IF;

  RETURN QUERY
    SELECT c.id, c.file_ref, c.title, c.stage
    FROM nomothea_portal.office_cases c
    WHERE c.scope = s
      AND nomothea_portal.can_access_matter(s, c.owner_id, c.id)
    ORDER BY c.file_ref, c.id;
END
$function$;

CREATE OR REPLACE FUNCTION public.nomothea_matter_list_accessible(s text)
 RETURNS TABLE (id uuid, file_ref text, title text, stage text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT a.id, a.file_ref, a.title, a.stage
  FROM nomothea_portal.matter_list_accessible(s) a;
$function$;

REVOKE ALL ON FUNCTION nomothea_portal.matter_list_accessible(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.nomothea_matter_list_accessible(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION nomothea_portal.matter_list_accessible(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.nomothea_matter_list_accessible(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
