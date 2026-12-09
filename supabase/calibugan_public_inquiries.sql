BEGIN;
-- Dedicated intake capability: no service-role credential and no anonymous table access.
CREATE TABLE calibugan_portal.public_inquiry_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 scope text NOT NULL DEFAULT 'live' CHECK(scope IN ('review','live')), owner_id uuid NOT NULL,
 key_hash text NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 active boolean NOT NULL DEFAULT false,
 FOREIGN KEY(scope,owner_id) REFERENCES calibugan_portal.memberships(scope,user_id)
);
CREATE TABLE calibugan_portal.public_inquiries (
 id uuid PRIMARY KEY, scope text NOT NULL CHECK(scope IN ('review','live')), owner_id uuid NOT NULL,
 payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','imported','dismissed')),
 case_id uuid UNIQUE REFERENCES calibugan_portal.office_cases(id), resolution_payload jsonb, resolved_at timestamptz,
 CHECK((state='pending')=(resolved_at IS NULL)),
 CHECK((state='imported')=(case_id IS NOT NULL)),
 FOREIGN KEY(scope,owner_id) REFERENCES calibugan_portal.memberships(scope,user_id)
);
CREATE TABLE calibugan_portal.public_inquiry_rate_events (
 request_id uuid PRIMARY KEY REFERENCES calibugan_portal.public_inquiries(id) ON DELETE CASCADE,
 network_hash text NOT NULL CHECK(network_hash ~ '^[a-f0-9]{64}$'),
 contact_hash text NOT NULL CHECK(contact_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX public_inquiries_owner ON calibugan_portal.public_inquiries(scope,owner_id,state,created_at DESC);
CREATE INDEX public_inquiry_rates_time ON calibugan_portal.public_inquiry_rate_events(created_at);
ALTER TABLE calibugan_portal.public_inquiry_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.public_inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.public_inquiry_rate_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.public_inquiry_settings,calibugan_portal.public_inquiries,calibugan_portal.public_inquiry_rate_events FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.calibugan_public_inquiry_ready(server_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT length(server_key)=43 AND EXISTS (
 SELECT 1 FROM calibugan_portal.public_inquiry_settings s
 JOIN calibugan_portal.memberships m ON m.scope=s.scope AND m.user_id=s.owner_id AND m.active
  AND ((m.scope='live' AND m.role='attorney') OR (m.scope='review' AND m.role='review_operator'))
 JOIN auth.users u ON u.id=m.user_id AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
  AND (u.banned_until IS NULL OR u.banned_until<=now()) AND NOT u.is_anonymous
 WHERE s.singleton AND s.active AND s.key_hash=encode(sha256(convert_to(server_key,'UTF8')),'hex'))
$$;
CREATE FUNCTION public.calibugan_public_inquiry_submit(server_key text,request_id uuid,payload jsonb,network_hash text,contact_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE owner uuid; target_scope text; existing calibugan_portal.public_inquiries%ROWTYPE; received_at timestamptz:=clock_timestamp();
BEGIN
 PERFORM 1 FROM calibugan_portal.public_inquiry_settings WHERE singleton FOR SHARE;
 IF public.calibugan_public_inquiry_ready(server_key) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Submission unavailable' USING ERRCODE='42501'; END IF;
 IF request_id IS NULL OR jsonb_typeof(payload) IS DISTINCT FROM 'object' OR
  EXISTS(SELECT 1 FROM jsonb_object_keys(payload) k WHERE k NOT IN ('name','email','phone','category','parties','summary','consent')) OR
  payload->'consent' IS DISTINCT FROM 'true'::jsonb OR
  coalesce(length(payload->>'name'),0) NOT BETWEEN 1 AND 120 OR
  coalesce(length(payload->>'email'),0) NOT BETWEEN 3 AND 254 OR payload->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR
  payload->>'email' IS DISTINCT FROM lower(btrim(payload->>'email')) OR
  coalesce(length(payload->>'phone'),999) NOT BETWEEN 0 AND 40 OR
  coalesce(length(payload->>'parties'),999) NOT BETWEEN 0 AND 350 OR
  coalesce(length(payload->>'summary'),0) NOT BETWEEN 10 AND 600 OR
  NOT coalesce(payload->>'category' IN ('Family','Property','Estate','Business','Civil matter','Criminal matter','Other'),false) OR
  network_hash IS NULL OR network_hash !~ '^[a-f0-9]{64}$' OR contact_hash IS NULL OR contact_hash !~ '^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'Invalid submission' USING ERRCODE='22023'; END IF;
 -- Serialize exact retries and the network/contact/global admission limits together.
 PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-public-inquiry-admission',0));
 SELECT * INTO existing FROM calibugan_portal.public_inquiries q WHERE q.id=request_id;
 IF FOUND THEN
  IF existing.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('received',true,'reference','QI-'||upper(left(replace(request_id::text,'-',''),12)));
 END IF;
 DELETE FROM calibugan_portal.public_inquiry_rate_events e WHERE e.created_at<received_at-interval '48 hours';
 IF (SELECT count(*) FROM calibugan_portal.public_inquiry_rate_events e WHERE e.created_at>received_at-interval '24 hours')>=100 OR
    (SELECT count(*) FROM calibugan_portal.public_inquiry_rate_events e WHERE e.network_hash=calibugan_public_inquiry_submit.network_hash AND e.created_at>received_at-interval '1 hour')>=3 OR
    (SELECT count(*) FROM calibugan_portal.public_inquiry_rate_events e WHERE e.network_hash=calibugan_public_inquiry_submit.network_hash AND e.created_at>received_at-interval '24 hours')>=10 OR
    (SELECT count(*) FROM calibugan_portal.public_inquiry_rate_events e WHERE e.contact_hash=calibugan_public_inquiry_submit.contact_hash AND e.created_at>received_at-interval '24 hours')>=2 OR
    (SELECT count(*) FROM calibugan_portal.public_inquiries q WHERE q.state='pending')>=2000
 THEN RAISE EXCEPTION 'Submission limit' USING ERRCODE='PIR01'; END IF;
 SELECT s.owner_id,s.scope INTO owner,target_scope FROM calibugan_portal.public_inquiry_settings s WHERE s.singleton;
 INSERT INTO calibugan_portal.public_inquiries(id,scope,owner_id,payload,created_at) VALUES(request_id,target_scope,owner,payload,received_at);
 INSERT INTO calibugan_portal.public_inquiry_rate_events(request_id,network_hash,contact_hash,created_at)
 VALUES(request_id,network_hash,contact_hash,received_at);
 RETURN jsonb_build_object('received',true,'reference','QI-'||upper(left(replace(request_id::text,'-',''),12)));
END $$;
CREATE FUNCTION public.calibugan_portal_inquiries(s text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Intake access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'enabled',EXISTS(SELECT 1 FROM calibugan_portal.public_inquiry_settings st WHERE st.scope=s AND st.owner_id=auth.uid()) OR EXISTS(SELECT 1 FROM calibugan_portal.public_inquiries q WHERE q.scope=s AND q.owner_id=auth.uid()),
  'items',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at) FROM (
    SELECT id,payload,created_at,'QI-'||upper(left(replace(id::text,'-',''),12)) AS reference
    FROM calibugan_portal.public_inquiries WHERE scope=s AND owner_id=auth.uid() AND state='pending' ORDER BY created_at LIMIT 100) q),'[]'::jsonb),
  'count',(SELECT count(*) FROM calibugan_portal.public_inquiries WHERE scope=s AND owner_id=auth.uid() AND state='pending'));
END $$;
CREATE FUNCTION public.calibugan_portal_inquiry_action(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q calibugan_portal.public_inquiries%ROWTYPE; result jsonb; fields jsonb;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Intake access denied' USING ERRCODE='42501'; END IF;
 IF op IS NULL OR op NOT IN ('inquiry.import','inquiry.dismiss') OR jsonb_typeof(b) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid intake action' USING ERRCODE='22023'; END IF;
 SELECT * INTO q FROM calibugan_portal.public_inquiries WHERE id=(b->>'id')::uuid AND scope=s AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Inquiry unavailable' USING ERRCODE='42501'; END IF;
 IF q.state<>'pending' THEN
  IF q.resolution_payload IS DISTINCT FROM b OR (q.state='imported') IS DISTINCT FROM (op='inquiry.import') THEN RAISE EXCEPTION 'Inquiry already reviewed' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('id',q.id,'caseId',q.case_id,'state',q.state);
 END IF;
 IF op='inquiry.import' THEN
  fields=jsonb_build_object('id',(b->>'caseId')::uuid,'recipient',null,'reference',b->>'reference','title',b->>'title','category',b->>'category','parties',b->>'parties','summary',b->>'summary');
  result:=calibugan_portal.office_change(s,'case.create',fields);
  UPDATE calibugan_portal.public_inquiries SET state='imported',case_id=(result->>'id')::uuid,resolution_payload=b,resolved_at=clock_timestamp() WHERE id=q.id;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason)
    VALUES(s,auth.uid(),(result->>'id')::uuid,'inquiry.imported','Website inquiry '||'QI-'||upper(left(replace(q.id::text,'-',''),12))||'; contact information remains unverified.');
 ELSE
  IF coalesce(length(btrim(b->>'reason')),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Record a reason' USING ERRCODE='22023'; END IF;
  UPDATE calibugan_portal.public_inquiries SET state='dismissed',resolution_payload=b,resolved_at=clock_timestamp() WHERE id=q.id;
 END IF;
 RETURN jsonb_build_object('id',q.id,'caseId',result->>'id','state',CASE WHEN op='inquiry.import' THEN 'imported' ELSE 'dismissed' END);
END $$;
REVOKE ALL ON FUNCTION public.calibugan_public_inquiry_ready(text),public.calibugan_public_inquiry_submit(text,uuid,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.calibugan_public_inquiry_ready(text),public.calibugan_public_inquiry_submit(text,uuid,jsonb,text,text) TO anon,authenticated;
REVOKE ALL ON FUNCTION public.calibugan_portal_inquiries(text),public.calibugan_portal_inquiry_action(text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_inquiries(text),public.calibugan_portal_inquiry_action(text,text,jsonb) TO authenticated;
COMMIT;
