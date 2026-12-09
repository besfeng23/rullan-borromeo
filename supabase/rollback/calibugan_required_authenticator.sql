BEGIN;

-- Emergency rollback of the mandatory private-data gate only. This weakens the
-- Calibugan database requirement to its prior verified AAL1/AAL2 policy and
-- requires explicit scoped release authority. Coordinate the server policy.
-- Keep the new verified-account bootstrap and safer own-membership check.
-- Never remove authenticators, memberships, users, sessions or business data.
CREATE OR REPLACE FUNCTION calibugan_portal.mfa() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.verified_account()
$$;
REVOKE ALL ON FUNCTION calibugan_portal.mfa() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.mfa() TO authenticated;
COMMENT ON FUNCTION calibugan_portal.mfa() IS
 'Emergency rollback: Calibugan verified-account gate accepts AAL1 and AAL2. Existing authenticator factors are retained. Role, recipient, ownership and scope checks remain mandatory.';

COMMIT;
