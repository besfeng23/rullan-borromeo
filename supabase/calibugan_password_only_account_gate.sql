BEGIN;
-- Calibugan-only password authentication. Keep the existing gate name for
-- dependent policies; never alter shared Supabase MFA settings or factors.
CREATE OR REPLACE FUNCTION calibugan_portal.mfa() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(auth.jwt()->>'role','')='authenticated'
 AND coalesce(auth.jwt()->>'aal','') IN ('aal1','aal2')
 AND coalesce(auth.jwt()->>'is_anonymous','false')='false'
 AND auth.uid() IS NOT NULL
 AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=auth.uid()
   AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
   AND NOT coalesce(u.is_anonymous,false)
   AND (u.banned_until IS NULL OR u.banned_until<=now()))
$$;
REVOKE ALL ON FUNCTION calibugan_portal.mfa() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.mfa() TO authenticated;
COMMENT ON FUNCTION calibugan_portal.mfa() IS 'Compatibility name for the Calibugan verified-account gate. AAL1 and AAL2 accepted; membership, recipient and scope checks remain mandatory. Shared Auth settings unchanged.';
COMMIT;