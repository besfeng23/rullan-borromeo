BEGIN;

-- Calibugan-only mandatory authenticator gate. No account, membership, Auth
-- factor, secret, session, or business record is created, removed, or rewritten.
-- Existing AAL1 sessions lose private access immediately; verified-account
-- bootstrap remains available so each user can complete their own enrollment.
CREATE OR REPLACE FUNCTION calibugan_portal.verified_account() RETURNS boolean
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
REVOKE ALL ON FUNCTION calibugan_portal.verified_account() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.verified_account() TO authenticated;
COMMENT ON FUNCTION calibugan_portal.verified_account() IS
 'Own verified identity only, available at AAL1 for authenticator and bounded onboarding bootstrap. Does not authorize business data.';

CREATE OR REPLACE FUNCTION calibugan_portal.mfa() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.verified_account()
 AND coalesce(auth.jwt()->>'aal','')='aal2'
 AND EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=auth.uid()
   AND f.factor_type='totp' AND f.status='verified')
$$;
REVOKE ALL ON FUNCTION calibugan_portal.mfa() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.mfa() TO authenticated;
COMMENT ON FUNCTION calibugan_portal.mfa() IS
 'Calibugan private-data gate: verified account, provider-verified AAL2 session, and a current verified TOTP authenticator belonging to that account. Role, recipient, ownership and scope checks remain mandatory.';

-- Expose only the caller's own approval boolean before AAL2. Membership rows,
-- names, roles, scopes and client_access remain behind membership_self RLS.
CREATE OR REPLACE FUNCTION calibugan_portal.is_member() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.verified_account()
 AND EXISTS(SELECT 1 FROM calibugan_portal.memberships m WHERE m.user_id=auth.uid() AND m.active)
$$;
REVOKE ALL ON FUNCTION calibugan_portal.is_member() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.is_member() TO authenticated;

-- Invitation acceptance may create only the pre-approved recipient membership
-- and binding. Its response is scope/state only; every subsequent data read or
-- write still requires mfa(). Existing roles and disabled memberships survive.
CREATE OR REPLACE FUNCTION calibugan_portal.invitation_accept(v text,display text,consent boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); address text; i calibugan_portal.client_invitations%ROWTYPE; m calibugan_portal.memberships%ROWTYPE;
BEGIN
 IF consent IS DISTINCT FROM true OR NOT calibugan_portal.verified_account() OR v IS NULL OR v !~ '^[a-f0-9]{64}$'
  OR display IS NULL OR length(btrim(display)) NOT BETWEEN 1 AND 120 OR display ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'Verified identity and consent required' USING ERRCODE='42501'; END IF;
 SELECT lower(email) INTO address FROM auth.users WHERE id=u;
 SELECT * INTO i FROM calibugan_portal.client_invitations WHERE verifier=v AND email=address;
 IF NOT FOUND OR NOT calibugan_portal.invitation_valid(i.id) THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM calibugan_portal.office_cases WHERE id=i.case_id AND scope=i.scope AND owner_id=i.issuer_id
  AND recipient_id IS NULL AND stage IN ('conflict_cleared','engaged') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matter assignment changed' USING ERRCODE='40001'; END IF;
 -- Match creation's matter-then-invitation lock order, then recheck after both
 -- locks. Concurrent cancellation or assignment cannot slip through acceptance.
 SELECT * INTO i FROM calibugan_portal.client_invitations WHERE verifier=v AND email=address FOR UPDATE;
 IF NOT FOUND OR NOT calibugan_portal.invitation_valid(i.id) THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,active,client_access)
  VALUES(i.scope,u,'client',btrim(display),true,false) ON CONFLICT(scope,user_id) DO NOTHING;
 SELECT * INTO m FROM calibugan_portal.memberships WHERE scope=i.scope AND user_id=u FOR UPDATE;
 -- This one-use recipient bootstrap does not read business data. Reproduce
 -- only the own-member recipient-role check: can_receive also requires AAL2
 -- and cannot be used before the newly invited account enrolls an authenticator.
 IF NOT FOUND OR NOT m.active OR NOT (
  m.role='client' OR (m.scope='review' AND m.role='review_operator')
  OR (m.scope='live' AND m.role='attorney' AND m.client_access)
 ) THEN
  RAISE EXCEPTION 'Existing access cannot be replaced by an invitation' USING ERRCODE='42501'; END IF;
 UPDATE calibugan_portal.office_cases SET recipient_id=u,updated_at=clock_timestamp() WHERE id=i.case_id;
 UPDATE calibugan_portal.client_invitations SET accepted_at=clock_timestamp(),accepted_by=u,consent_version='client-portal-v1' WHERE id=i.id;
 INSERT INTO calibugan_portal.client_invitation_events(invitation_id,actor_id,event) VALUES(i.id,u,'accepted');
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason)
  VALUES(i.scope,i.issuer_id,i.case_id,'case.recipient_bound','Client accepted the verified, matter-specific invitation.');
 RETURN jsonb_build_object('scope',i.scope,'state','accepted');
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.finish_begin(k text,v text,invitation text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE i calibugan_portal.client_invitations%ROWTYPE; address text;
BEGIN
 IF NOT calibugan_portal.verified_account() OR k IS NULL OR k NOT IN ('invitation','recovery') OR v IS NULL OR v !~ '^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'Fresh email verification required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(auth.jwt()->'amr')='array' THEN auth.jwt()->'amr' ELSE '[]'::jsonb END)a
  WHERE ((k='recovery' AND a->>'method'='recovery') OR (k='invitation' AND a->>'method' IN ('otp','magiclink','email/signup','invite')))
   AND CASE WHEN a->>'timestamp' ~ '^[0-9]{1,12}$' THEN (a->>'timestamp')::numeric BETWEEN extract(epoch FROM clock_timestamp())-900 AND extract(epoch FROM clock_timestamp())+60 ELSE false END) THEN
  RAISE EXCEPTION 'Fresh email verification required' USING ERRCODE='42501'; END IF;
 IF k='recovery' THEN
  IF NOT calibugan_portal.is_member() THEN RAISE EXCEPTION 'Approved account required' USING ERRCODE='42501'; END IF;
 ELSE
  SELECT lower(email) INTO address FROM auth.users WHERE id=auth.uid();
  SELECT * INTO i FROM calibugan_portal.client_invitations WHERE verifier=invitation AND email=address;
  IF NOT FOUND OR NOT calibugan_portal.invitation_valid(i.id) THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 IF (SELECT count(*) FROM calibugan_portal.onboarding_finishes WHERE user_id=auth.uid() AND created_at>clock_timestamp()-interval '15 minutes')>=5 THEN
  RAISE EXCEPTION 'Please wait before restarting verification' USING ERRCODE='P0001'; END IF;
 INSERT INTO calibugan_portal.onboarding_finishes(verifier,user_id,kind,invitation_id) VALUES(v,auth.uid(),k,i.id);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.finish_claim(v text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE f calibugan_portal.onboarding_finishes%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.verified_account() THEN RAISE EXCEPTION 'Verified identity required' USING ERRCODE='42501'; END IF;
 SELECT * INTO f FROM calibugan_portal.onboarding_finishes WHERE verifier=v AND user_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR f.used_at IS NOT NULL OR f.expires_at<=clock_timestamp()
  OR (f.kind='recovery' AND NOT calibugan_portal.is_member())
  OR (f.kind='invitation' AND NOT calibugan_portal.invitation_valid(f.invitation_id)) THEN
  RAISE EXCEPTION 'Verification expired or already used' USING ERRCODE='42501'; END IF;
 UPDATE calibugan_portal.onboarding_finishes SET used_at=clock_timestamp() WHERE verifier=v;
 RETURN true;
END $$;

-- Fresh email proof, exact identity/invitation binding, expiry, quotas and
-- one-use finish verifiers are retained above. No business-data RPC is exempted.
REVOKE ALL ON FUNCTION calibugan_portal.invitation_accept(text,text,boolean),
 calibugan_portal.finish_begin(text,text,text),calibugan_portal.finish_claim(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.invitation_accept(text,text,boolean),
 calibugan_portal.finish_begin(text,text,text),calibugan_portal.finish_claim(text) TO authenticated;

COMMIT;
