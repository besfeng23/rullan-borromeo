-- After required_authenticator. This patch can run before the document rollout.
-- Leave provider-managed tables, existing factors and other sessions untouched.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
BEGIN
 IF to_regprocedure('calibugan_portal.verified_account()') IS NULL OR
    to_regclass('auth.sessions') IS NULL THEN
   RAISE EXCEPTION 'Current Auth sessions and the mandatory MFA baseline are required';
 END IF;
END $$;

-- Internal predicate only. Never expose arbitrary account/session probes via RPC.
CREATE OR REPLACE FUNCTION calibugan_portal.current_session_for(actor uuid, sid uuid, assurance text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS (
   SELECT 1 FROM auth.sessions s
   WHERE s.id=sid AND s.user_id=actor AND s.aal::text=assurance
     AND (s.not_after IS NULL OR s.not_after>statement_timestamp())
     AND (assurance='aal1' OR (assurance='aal2' AND EXISTS (
       SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=actor AND f.id=s.factor_id
         AND f.factor_type='totp' AND f.status='verified'
     )))
 )
$$;
REVOKE ALL ON FUNCTION calibugan_portal.current_session_for(uuid,uuid,text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION calibugan_portal.verified_account() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(auth.jwt()->>'role','')='authenticated'
 AND coalesce(auth.jwt()->>'aal','') IN ('aal1','aal2')
 AND coalesce(auth.jwt()->>'is_anonymous','false')='false'
 AND auth.uid() IS NOT NULL
 AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=auth.uid()
   AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
   AND NOT coalesce(u.is_anonymous,false)
   AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()))
 AND calibugan_portal.current_session_for(auth.uid(),
   CASE WHEN (auth.jwt()->>'session_id') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        THEN (auth.jwt()->>'session_id')::uuid END,auth.jwt()->>'aal')
$$;
REVOKE ALL ON FUNCTION calibugan_portal.verified_account() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.verified_account() TO authenticated;
COMMENT ON FUNCTION calibugan_portal.verified_account() IS
 'Only the active account-bound Auth session may bootstrap enrollment. AAL2 also requires the factor used by that session to remain verified.';
COMMIT;
