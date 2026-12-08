BEGIN;

-- Additive feature rollback: keep capability metadata and all records intact.
-- Existing clients/review operators keep their pre-feature recipient access.
CREATE OR REPLACE FUNCTION calibugan_portal.can_receive(s text, target uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.mfa()
 AND (target=auth.uid() OR calibugan_portal.can_author(s))
 AND EXISTS (
  SELECT 1 FROM calibugan_portal.memberships m
  WHERE m.user_id=target AND m.scope=s AND m.active
  AND (m.role='client' OR (m.scope='review' AND m.role='review_operator'))
 )
$$;

CREATE OR REPLACE FUNCTION calibugan_portal.recipients(s text)
RETURNS TABLE(user_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT m.user_id,m.display_name FROM calibugan_portal.memberships m
 WHERE calibugan_portal.can_author(s) AND m.active AND m.scope=s
 AND (m.role='client' OR (m.scope='review' AND m.role='review_operator'))
 ORDER BY m.display_name LIMIT 200
$$;

CREATE OR REPLACE FUNCTION public.calibugan_portal_access()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'scope',scope,'role',role,'name',display_name,'client_access',false
 ) ORDER BY scope),'[]'::jsonb)
 FROM calibugan_portal.memberships WHERE user_id=auth.uid() AND active
$$;

REVOKE ALL ON FUNCTION calibugan_portal.can_receive(text,uuid),
 calibugan_portal.recipients(text),public.calibugan_portal_access()
 FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.can_receive(text,uuid),
 calibugan_portal.recipients(text),public.calibugan_portal_access()
 TO authenticated;

COMMIT;
