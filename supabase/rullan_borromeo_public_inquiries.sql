BEGIN;

-- The original singleton (including its key and owner) stays in place for open
-- Calibugan forms. A verified Rullan-Borromeo recipient is bound independently.
CREATE TABLE calibugan_portal.rullan_borromeo_inquiry_destination (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  scope text NOT NULL DEFAULT 'live' CHECK (scope = 'live'),
  owner_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT false,
  FOREIGN KEY (scope, owner_id) REFERENCES calibugan_portal.memberships(scope, user_id)
);
ALTER TABLE calibugan_portal.rullan_borromeo_inquiry_destination ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.rullan_borromeo_inquiry_destination
  FROM PUBLIC, anon, authenticated;

-- Existing receipts and their owner assignments belong to the original route.
ALTER TABLE calibugan_portal.public_inquiries
  ADD COLUMN intake_practice text NOT NULL DEFAULT 'calibugan'
  CHECK (intake_practice IN ('calibugan', 'rullan-borromeo'));

CREATE FUNCTION calibugan_portal.inquiry_destination(practice text, server_key text)
RETURNS TABLE(scope text, owner_id uuid)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH routes AS (
    SELECT s.scope, s.owner_id, s.key_hash
    FROM calibugan_portal.public_inquiry_settings s
    WHERE practice = 'calibugan' AND s.singleton AND s.active
    UNION ALL
    SELECT r.scope, r.owner_id, s.key_hash
    FROM calibugan_portal.rullan_borromeo_inquiry_destination r
    JOIN calibugan_portal.public_inquiry_settings s ON s.singleton = r.singleton
    WHERE practice = 'rullan-borromeo' AND r.active AND r.owner_id <> s.owner_id
  )
  SELECT r.scope, r.owner_id
  FROM routes r
  JOIN calibugan_portal.memberships m
    ON m.scope = r.scope AND m.user_id = r.owner_id AND m.active
    AND ((m.scope = 'live' AND m.role = 'attorney')
      OR (m.scope = 'review' AND m.role = 'review_operator'))
  JOIN auth.users u
    ON u.id = m.user_id AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now()) AND NOT u.is_anonymous
  WHERE length(server_key) = 43 AND r.key_hash = encode(sha256(convert_to(server_key, 'UTF8')), 'hex')
$$;
REVOKE ALL ON FUNCTION calibugan_portal.inquiry_destination(text,text)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.calibugan_public_inquiry_ready(server_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT FROM calibugan_portal.inquiry_destination('calibugan', server_key))
$$;
CREATE FUNCTION public.rullan_borromeo_public_inquiry_ready(server_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT FROM calibugan_portal.inquiry_destination('rullan-borromeo', server_key))
$$;

CREATE FUNCTION calibugan_portal.store_public_inquiry(practice text,server_key text,request_id uuid,payload jsonb,network_hash text,contact_hash text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE owner uuid; target_scope text; existing calibugan_portal.public_inquiries%ROWTYPE; received_at timestamptz:=clock_timestamp();
BEGIN
 PERFORM 1 FROM calibugan_portal.public_inquiry_settings WHERE singleton FOR SHARE;
 IF practice = 'rullan-borromeo' THEN
  PERFORM 1 FROM calibugan_portal.rullan_borromeo_inquiry_destination WHERE singleton FOR SHARE;
 END IF;
 SELECT d.scope, d.owner_id INTO target_scope, owner
 FROM calibugan_portal.inquiry_destination(practice, server_key) d;
 IF NOT FOUND THEN RAISE EXCEPTION 'Submission unavailable' USING ERRCODE='42501'; END IF;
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
  IF existing.intake_practice IS DISTINCT FROM practice
     OR existing.scope IS DISTINCT FROM target_scope
     OR existing.owner_id IS DISTINCT FROM owner
     OR existing.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('received',true,'reference','QI-'||upper(left(replace(request_id::text,'-',''),12)));
 END IF;
 DELETE FROM calibugan_portal.public_inquiry_rate_events e WHERE e.created_at<received_at-interval '48 hours';
 IF (SELECT count(*) FROM calibugan_portal.public_inquiry_rate_events e WHERE e.created_at>received_at-interval '24 hours')>=100 OR
    (SELECT count(*) FROM calibugan_portal.public_inquiry_rate_events e WHERE e.network_hash=store_public_inquiry.network_hash AND e.created_at>received_at-interval '1 hour')>=3 OR
    (SELECT count(*) FROM calibugan_portal.public_inquiry_rate_events e WHERE e.network_hash=store_public_inquiry.network_hash AND e.created_at>received_at-interval '24 hours')>=10 OR
    (SELECT count(*) FROM calibugan_portal.public_inquiry_rate_events e WHERE e.contact_hash=store_public_inquiry.contact_hash AND e.created_at>received_at-interval '24 hours')>=2 OR
    (SELECT count(*) FROM calibugan_portal.public_inquiries q WHERE q.state='pending')>=2000
 THEN RAISE EXCEPTION 'Submission limit' USING ERRCODE='PIR01'; END IF;
 INSERT INTO calibugan_portal.public_inquiries(id,scope,owner_id,payload,created_at,intake_practice)
 VALUES(request_id,target_scope,owner,payload,received_at,practice);
 INSERT INTO calibugan_portal.public_inquiry_rate_events(request_id,network_hash,contact_hash,created_at)
 VALUES(request_id,network_hash,contact_hash,received_at);
 RETURN jsonb_build_object('received',true,'reference','QI-'||upper(left(replace(request_id::text,'-',''),12)));
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.store_public_inquiry(text,text,uuid,jsonb,text,text)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.calibugan_public_inquiry_submit(
  server_key text, request_id uuid, payload jsonb, network_hash text, contact_hash text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT calibugan_portal.store_public_inquiry('calibugan',server_key,request_id,payload,network_hash,contact_hash)
$$;
CREATE FUNCTION public.rullan_borromeo_public_inquiry_submit(
  server_key text, request_id uuid, payload jsonb, network_hash text, contact_hash text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT calibugan_portal.store_public_inquiry('rullan-borromeo',server_key,request_id,payload,network_hash,contact_hash)
$$;
REVOKE ALL ON FUNCTION public.rullan_borromeo_public_inquiry_ready(text),
  public.rullan_borromeo_public_inquiry_submit(text,uuid,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rullan_borromeo_public_inquiry_ready(text),
  public.rullan_borromeo_public_inquiry_submit(text,uuid,jsonb,text,text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.calibugan_portal_inquiries(s text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Intake access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'enabled',EXISTS(SELECT 1 FROM calibugan_portal.public_inquiry_settings st WHERE st.scope=s AND st.owner_id=auth.uid())
     OR EXISTS(SELECT 1 FROM calibugan_portal.rullan_borromeo_inquiry_destination r WHERE r.scope=s AND r.owner_id=auth.uid() AND r.active)
     OR EXISTS(SELECT 1 FROM calibugan_portal.public_inquiries q WHERE q.scope=s AND q.owner_id=auth.uid()),
  'items',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at) FROM (
    SELECT id,payload,created_at,'QI-'||upper(left(replace(id::text,'-',''),12)) AS reference
    FROM calibugan_portal.public_inquiries WHERE scope=s AND owner_id=auth.uid() AND state='pending' ORDER BY created_at LIMIT 100) q),'[]'::jsonb),
  'count',(SELECT count(*) FROM calibugan_portal.public_inquiries WHERE scope=s AND owner_id=auth.uid() AND state='pending'));
END $$;
COMMIT;
