BEGIN;

-- Recipient enrollment only. This migration creates no identities or memberships.
CREATE TABLE calibugan_portal.client_invitations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope text NOT NULL CHECK(scope IN ('review','live')),
 issuer_id uuid NOT NULL,
 case_id uuid NOT NULL,
 email text NOT NULL CHECK(email=lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
 verifier text NOT NULL UNIQUE CHECK(verifier ~ '^[a-f0-9]{64}$'),
 request_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '7 days'),
 revoked_at timestamptz,
 accepted_at timestamptz,
 accepted_by uuid REFERENCES auth.users(id),
 consent_version text,
 last_email_at timestamptz,
 email_requests integer NOT NULL DEFAULT 0,
 UNIQUE(scope,issuer_id,request_id),
 FOREIGN KEY(scope,issuer_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id),
 CHECK((accepted_at IS NULL)=(accepted_by IS NULL)),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '7 days 1 minute')
);
CREATE UNIQUE INDEX client_invitation_pending_case ON calibugan_portal.client_invitations(scope,issuer_id,case_id)
 WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE TABLE calibugan_portal.client_invitation_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 invitation_id uuid NOT NULL REFERENCES calibugan_portal.client_invitations(id),
 actor_id uuid NOT NULL,
 event text NOT NULL CHECK(event IN ('created','accepted','revoked','expired')),
 happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE calibugan_portal.onboarding_finishes (
 verifier text PRIMARY KEY CHECK(verifier ~ '^[a-f0-9]{64}$'),
 user_id uuid NOT NULL REFERENCES auth.users(id),
 kind text NOT NULL CHECK(kind IN ('invitation','recovery')),
 invitation_id uuid REFERENCES calibugan_portal.client_invitations(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '10 minutes'),
 used_at timestamptz,
 CHECK((kind='invitation')=(invitation_id IS NOT NULL))
);
ALTER TABLE calibugan_portal.client_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.client_invitation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.onboarding_finishes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.client_invitations,calibugan_portal.client_invitation_events,
 calibugan_portal.onboarding_finishes FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.invitation_valid(target uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT EXISTS(
  SELECT 1 FROM calibugan_portal.client_invitations i
  JOIN calibugan_portal.memberships m ON m.scope=i.scope AND m.user_id=i.issuer_id
  JOIN auth.users u ON u.id=i.issuer_id
  JOIN calibugan_portal.office_cases c ON c.scope=i.scope AND c.owner_id=i.issuer_id AND c.id=i.case_id
  WHERE i.id=target AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>clock_timestamp()
   AND m.active AND ((i.scope='live' AND m.role='attorney') OR (i.scope='review' AND m.role='review_operator'))
   AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL AND NOT coalesce(u.is_anonymous,false)
   AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
   AND c.recipient_id IS NULL AND c.stage IN ('conflict_cleared','engaged')
 )
$$;
REVOKE ALL ON FUNCTION calibugan_portal.invitation_valid(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.invitation_create(s text,matter uuid,address text,v text,request uuid,confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); i calibugan_portal.client_invitations%ROWTYPE; c calibugan_portal.office_cases%ROWTYPE;
BEGIN
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) THEN
  RAISE EXCEPTION 'Attorney approval required' USING ERRCODE='42501'; END IF;
 IF address IS NULL OR address<>lower(btrim(address)) OR address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  OR length(address)>254 OR v IS NULL OR v !~ '^[a-f0-9]{64}$' OR request IS NULL THEN
  RAISE EXCEPTION 'Invalid invitation' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=matter AND scope=s AND owner_id=u FOR UPDATE;
 IF NOT FOUND OR c.recipient_id IS NOT NULL OR c.stage NOT IN ('conflict_cleared','engaged') THEN
  RAISE EXCEPTION 'Clear conflicts before inviting a recipient to an unassigned matter' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM calibugan_portal.client_invitations WHERE scope=s AND issuer_id=u AND request_id=request;
 IF FOUND THEN
  IF i.case_id<>matter OR i.email<>address OR i.verifier<>v OR NOT calibugan_portal.invitation_valid(i.id) THEN
   RAISE EXCEPTION 'Invitation request already used' USING ERRCODE='23505'; END IF;
 ELSE
  FOR i IN SELECT * FROM calibugan_portal.client_invitations WHERE scope=s AND issuer_id=u AND case_id=matter
    AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at<=clock_timestamp() FOR UPDATE LOOP
   UPDATE calibugan_portal.client_invitations SET revoked_at=clock_timestamp() WHERE id=i.id;
   INSERT INTO calibugan_portal.client_invitation_events(invitation_id,actor_id,event) VALUES(i.id,u,'expired');
  END LOOP;
  INSERT INTO calibugan_portal.client_invitations(scope,issuer_id,case_id,email,verifier,request_id)
   VALUES(s,u,matter,address,v,request) RETURNING * INTO i;
  INSERT INTO calibugan_portal.client_invitation_events(invitation_id,actor_id,event) VALUES(i.id,u,'created');
 END IF;
 RETURN jsonb_build_object('id',i.id,'email',i.email,'scope',i.scope,'expiresAt',i.expires_at,'state','pending');
END $$;

CREATE FUNCTION calibugan_portal.invitation_list(s text,matter uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) OR NOT EXISTS(SELECT 1 FROM calibugan_portal.office_cases WHERE id=matter AND scope=s AND owner_id=auth.uid()) THEN
  RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email,'expiresAt',expires_at,
  'createdAt',created_at,'acceptedAt',accepted_at,'state',CASE WHEN accepted_at IS NOT NULL THEN 'accepted'
  WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN expires_at<=clock_timestamp() THEN 'expired'
  WHEN NOT calibugan_portal.invitation_valid(id) THEN 'unavailable' ELSE 'pending' END) ORDER BY created_at DESC),'[]'::jsonb)
  FROM (SELECT * FROM calibugan_portal.client_invitations WHERE scope=s AND issuer_id=auth.uid() AND case_id=matter ORDER BY created_at DESC LIMIT 25)i);
END $$;

CREATE FUNCTION calibugan_portal.invitation_revoke(s text,target uuid,confirmed boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Approval required' USING ERRCODE='42501'; END IF;
 UPDATE calibugan_portal.client_invitations SET revoked_at=clock_timestamp()
 WHERE id=target AND scope=s AND issuer_id=auth.uid() AND accepted_at IS NULL AND revoked_at IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO calibugan_portal.client_invitation_events(invitation_id,actor_id,event) VALUES(target,auth.uid(),'revoked');
 RETURN true;
END $$;

-- The sole anonymous endpoint requires a high-entropy verifier and its exact
-- recipient address. It exposes no case title, parties, author or membership data.
CREATE FUNCTION public.calibugan_portal_invitation_check(v text,address text,for_email boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE i calibugan_portal.client_invitations%ROWTYPE;
BEGIN
 IF v IS NULL OR v !~ '^[a-f0-9]{64}$' OR address IS NULL OR length(address)>254 THEN
  RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM calibugan_portal.client_invitations WHERE verifier=v AND email=lower(btrim(address)) FOR UPDATE;
 IF NOT FOUND OR NOT calibugan_portal.invitation_valid(i.id) THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
 IF for_email THEN
  IF i.email_requests>=10 OR i.last_email_at>clock_timestamp()-interval '60 seconds' THEN
   RAISE EXCEPTION 'Please wait before requesting another email' USING ERRCODE='P0001'; END IF;
  UPDATE calibugan_portal.client_invitations SET last_email_at=clock_timestamp(),email_requests=email_requests+1 WHERE id=i.id;
 END IF;
 RETURN jsonb_build_object('scope',i.scope,'expiresAt',i.expires_at);
END $$;

CREATE FUNCTION calibugan_portal.invitation_accept(v text,display text,consent boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); address text; i calibugan_portal.client_invitations%ROWTYPE; m calibugan_portal.memberships%ROWTYPE;
BEGIN
 IF consent IS DISTINCT FROM true OR NOT calibugan_portal.mfa() OR v IS NULL OR v !~ '^[a-f0-9]{64}$'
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
 IF NOT m.active OR NOT calibugan_portal.can_receive(i.scope,u) THEN
  RAISE EXCEPTION 'Existing access cannot be replaced by an invitation' USING ERRCODE='42501'; END IF;
 UPDATE calibugan_portal.office_cases SET recipient_id=u,updated_at=clock_timestamp() WHERE id=i.case_id;
 UPDATE calibugan_portal.client_invitations SET accepted_at=clock_timestamp(),accepted_by=u,consent_version='client-portal-v1' WHERE id=i.id;
 INSERT INTO calibugan_portal.client_invitation_events(invitation_id,actor_id,event) VALUES(i.id,u,'accepted');
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason)
  VALUES(i.scope,i.issuer_id,i.case_id,'case.recipient_bound','Client accepted the verified, matter-specific invitation.');
 RETURN jsonb_build_object('scope',i.scope,'state','accepted');
END $$;

CREATE FUNCTION calibugan_portal.finish_begin(k text,v text,invitation text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE i calibugan_portal.client_invitations%ROWTYPE; address text;
BEGIN
 IF NOT calibugan_portal.mfa() OR k IS NULL OR k NOT IN ('invitation','recovery') OR v IS NULL OR v !~ '^[a-f0-9]{64}$' THEN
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

CREATE FUNCTION calibugan_portal.finish_claim(v text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE f calibugan_portal.onboarding_finishes%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.mfa() THEN RAISE EXCEPTION 'Verified identity required' USING ERRCODE='42501'; END IF;
 SELECT * INTO f FROM calibugan_portal.onboarding_finishes WHERE verifier=v AND user_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR f.used_at IS NOT NULL OR f.expires_at<=clock_timestamp()
  OR (f.kind='recovery' AND NOT calibugan_portal.is_member())
  OR (f.kind='invitation' AND NOT calibugan_portal.invitation_valid(f.invitation_id)) THEN
  RAISE EXCEPTION 'Verification expired or already used' USING ERRCODE='42501'; END IF;
 UPDATE calibugan_portal.onboarding_finishes SET used_at=clock_timestamp() WHERE verifier=v;
 RETURN true;
END $$;

CREATE FUNCTION public.calibugan_portal_invitation_create(s text,matter uuid,address text,v text,request uuid,confirmed boolean) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$ SELECT calibugan_portal.invitation_create(s,matter,address,v,request,confirmed) $$;
CREATE FUNCTION public.calibugan_portal_invitation_list(s text,matter uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$ SELECT calibugan_portal.invitation_list(s,matter) $$;
CREATE FUNCTION public.calibugan_portal_invitation_revoke(s text,target uuid,confirmed boolean) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$ SELECT calibugan_portal.invitation_revoke(s,target,confirmed) $$;
CREATE FUNCTION public.calibugan_portal_invitation_accept(v text,display text,consent boolean) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$ SELECT calibugan_portal.invitation_accept(v,display,consent) $$;
CREATE FUNCTION public.calibugan_portal_finish_begin(k text,v text,invitation text DEFAULT NULL) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$ SELECT calibugan_portal.finish_begin(k,v,invitation) $$;
CREATE FUNCTION public.calibugan_portal_finish_claim(v text) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$ SELECT calibugan_portal.finish_claim(v) $$;

REVOKE ALL ON FUNCTION public.calibugan_portal_invitation_check(text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_invitation_check(text,text,boolean) TO anon,authenticated;
REVOKE ALL ON FUNCTION calibugan_portal.invitation_create(text,uuid,text,text,uuid,boolean),calibugan_portal.invitation_list(text,uuid),
 calibugan_portal.invitation_revoke(text,uuid,boolean),calibugan_portal.invitation_accept(text,text,boolean),calibugan_portal.finish_begin(text,text,text),calibugan_portal.finish_claim(text),
 public.calibugan_portal_invitation_create(text,uuid,text,text,uuid,boolean),public.calibugan_portal_invitation_list(text,uuid),
 public.calibugan_portal_invitation_revoke(text,uuid,boolean),public.calibugan_portal_invitation_accept(text,text,boolean),public.calibugan_portal_finish_begin(text,text,text),public.calibugan_portal_finish_claim(text)
 FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.invitation_create(text,uuid,text,text,uuid,boolean),calibugan_portal.invitation_list(text,uuid),
 calibugan_portal.invitation_revoke(text,uuid,boolean),calibugan_portal.invitation_accept(text,text,boolean),calibugan_portal.finish_begin(text,text,text),calibugan_portal.finish_claim(text),
 public.calibugan_portal_invitation_create(text,uuid,text,text,uuid,boolean),public.calibugan_portal_invitation_list(text,uuid),
 public.calibugan_portal_invitation_revoke(text,uuid,boolean),public.calibugan_portal_invitation_accept(text,text,boolean),public.calibugan_portal_finish_begin(text,text,text),public.calibugan_portal_finish_claim(text)
 TO authenticated;

COMMIT;
