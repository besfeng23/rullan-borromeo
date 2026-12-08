BEGIN;
CREATE FUNCTION calibugan_portal.is_member() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM calibugan_portal.memberships WHERE user_id=auth.uid() AND active)
$$;
REVOKE ALL ON FUNCTION calibugan_portal.is_member() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.is_member() TO authenticated;
CREATE FUNCTION public.calibugan_portal_enrolled() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.is_member()
$$;
REVOKE ALL ON FUNCTION public.calibugan_portal_enrolled() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_enrolled() TO authenticated;
COMMIT;