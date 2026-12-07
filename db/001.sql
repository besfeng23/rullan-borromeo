BEGIN;
CREATE SCHEMA legal_platform;
SET LOCAL search_path TO legal_platform, pg_catalog;
CREATE TABLE schema_version(version integer PRIMARY KEY);
INSERT INTO schema_version VALUES(1);
CREATE TABLE provider_revisions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, profile jsonb NOT NULL, actor text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE provider_current(singleton boolean PRIMARY KEY CHECK(singleton), revision bigint NOT NULL REFERENCES provider_revisions);
WITH r AS (INSERT INTO provider_revisions(profile,actor) VALUES('{"displayName":"Vtech Firmware"}','installation') RETURNING id) INSERT INTO provider_current SELECT true,id FROM r;
CREATE TABLE firms(id uuid PRIMARY KEY, slug text UNIQUE NOT NULL, name text NOT NULL, status text NOT NULL CHECK(status IN ('draft','active','suspended')), modules jsonb NOT NULL DEFAULT '{"google":false}', created_at timestamptz DEFAULT now());
CREATE TABLE site_versions(firm uuid NOT NULL REFERENCES firms, id uuid NOT NULL, design jsonb NOT NULL, approved_by text, approved_at timestamptz, source text, created_at timestamptz DEFAULT now(), PRIMARY KEY(firm,id));
CREATE TABLE published(firm uuid PRIMARY KEY REFERENCES firms, revision uuid NOT NULL, FOREIGN KEY(firm,revision) REFERENCES site_versions(firm,id));
CREATE TABLE domains(host text PRIMARY KEY, firm uuid NOT NULL REFERENCES firms, surface text CHECK(surface IN ('website','workspace')) NOT NULL, challenge text NOT NULL, verified_at timestamptz);
CREATE TABLE memberships(firm uuid REFERENCES firms, actor text NOT NULL, email text NOT NULL, roles text[] NOT NULL, active boolean DEFAULT true NOT NULL, PRIMARY KEY(firm,actor));
CREATE TABLE invitations(firm uuid NOT NULL REFERENCES firms, digest text PRIMARY KEY, email text NOT NULL, roles text[] NOT NULL, expires timestamptz NOT NULL, claimed_at timestamptz, revoked boolean NOT NULL DEFAULT false);
CREATE TABLE inquiries(firm uuid NOT NULL REFERENCES firms,id uuid NOT NULL, request_id uuid NOT NULL, name text NOT NULL,email text NOT NULL,other_party text NOT NULL,summary text NOT NULL,notice text NOT NULL,created_at timestamptz DEFAULT now(),PRIMARY KEY(firm,id),UNIQUE(firm,request_id));
CREATE TABLE decisions(firm uuid NOT NULL,inquiry uuid NOT NULL,id uuid NOT NULL,stage text NOT NULL CHECK(stage IN ('conflict','engagement')),clearance uuid,outcome text NOT NULL,rationale text NOT NULL,actor text NOT NULL,created_at timestamptz DEFAULT now(),PRIMARY KEY(firm,id),FOREIGN KEY(firm,inquiry) REFERENCES inquiries(firm,id),FOREIGN KEY(firm,clearance) REFERENCES decisions(firm,id));
CREATE TABLE matters(firm uuid NOT NULL,id uuid NOT NULL,inquiry uuid NOT NULL,title text NOT NULL,lawyer text NOT NULL,created_at timestamptz DEFAULT now(),PRIMARY KEY(firm,id),UNIQUE(firm,inquiry),FOREIGN KEY(firm,inquiry) REFERENCES inquiries(firm,id),FOREIGN KEY(firm,lawyer) REFERENCES memberships(firm,actor));
CREATE TABLE assignments(firm uuid NOT NULL,matter uuid NOT NULL,actor text NOT NULL,PRIMARY KEY(firm,matter,actor),FOREIGN KEY(firm,matter) REFERENCES matters,FOREIGN KEY(firm,actor) REFERENCES memberships);
CREATE TABLE work_items(firm uuid NOT NULL,matter uuid NOT NULL,id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('task','deadline','callback','folder','note','contact')),label text NOT NULL,source text NOT NULL,due date,responsible text NOT NULL,status text NOT NULL,actor text NOT NULL,created_at timestamptz DEFAULT now(),PRIMARY KEY(firm,matter,id),FOREIGN KEY(firm,matter) REFERENCES matters,FOREIGN KEY(firm,responsible) REFERENCES memberships);
CREATE TABLE releases(firm uuid NOT NULL,matter uuid NOT NULL,id uuid NOT NULL,audience text CHECK(audience IN ('client','finance')),recipient text NOT NULL,body text NOT NULL,revoked boolean DEFAULT false,created_at timestamptz DEFAULT now(),PRIMARY KEY(firm,id),FOREIGN KEY(firm,matter) REFERENCES matters);
CREATE TABLE audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,firm uuid REFERENCES firms,actor text NOT NULL,action text NOT NULL,resource text NOT NULL,created_at timestamptz DEFAULT now());
CREATE TABLE limits(bucket text PRIMARY KEY,hits integer NOT NULL,expires timestamptz NOT NULL);
CREATE TABLE google_connections(firm uuid NOT NULL,actor text NOT NULL,identifier uuid NOT NULL,google_id text NOT NULL,email text NOT NULL,secret text NOT NULL,PRIMARY KEY(firm,actor),FOREIGN KEY(firm,actor) REFERENCES memberships);
CREATE TABLE oauth_states(digest text PRIMARY KEY,firm uuid NOT NULL,actor text NOT NULL,verifier text NOT NULL,expires timestamptz NOT NULL,FOREIGN KEY(firm,actor) REFERENCES memberships);
CREATE TABLE matter_files(firm uuid NOT NULL,matter uuid NOT NULL,id uuid NOT NULL,drive_id text NOT NULL UNIQUE,drive_space text,connection uuid NOT NULL,owner_actor text NOT NULL,name text NOT NULL,mime text NOT NULL,checked timestamptz NOT NULL,PRIMARY KEY(firm,matter,id),FOREIGN KEY(firm,matter) REFERENCES matters);
CREATE TABLE drive_operations(firm uuid NOT NULL,matter uuid NOT NULL,request_id uuid NOT NULL,actor text NOT NULL,identifier uuid NOT NULL,drive_id text,kind text NOT NULL,name text NOT NULL,parent_id text NOT NULL,PRIMARY KEY(firm,matter,request_id),FOREIGN KEY(firm,matter) REFERENCES matters);
CREATE INDEX intake_queue ON inquiries(firm,created_at DESC);
CREATE INDEX decision_history ON decisions(firm,inquiry,created_at DESC);
CREATE INDEX assigned_work ON work_items(firm,responsible,due);
CREATE INDEX audit_by_firm ON audit(firm,id DESC);
REVOKE ALL ON SCHEMA legal_platform FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA legal_platform FROM PUBLIC;
CREATE ROLE legal_platform_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA legal_platform TO legal_platform_runtime;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA legal_platform TO legal_platform_runtime;
GRANT SELECT ON schema_version TO legal_platform_runtime;
GRANT SELECT,INSERT,UPDATE ON provider_current,firms,domains,published,site_versions,memberships,invitations,work_items,releases,limits,google_connections,matter_files,drive_operations TO legal_platform_runtime;
GRANT SELECT,INSERT ON provider_revisions,inquiries,decisions,matters,audit TO legal_platform_runtime;
GRANT SELECT,INSERT,DELETE ON assignments,oauth_states TO legal_platform_runtime;
GRANT DELETE ON google_connections,limits TO legal_platform_runtime;
CREATE FUNCTION scoped(target uuid) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT target::text = nullif(current_setting('lp.firm',true),'') $$;
CREATE FUNCTION plane() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('lp.plane',true) $$;
CREATE FUNCTION principal() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('lp.actor',true) $$;
DO $block$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['firms','domains','site_versions','published','memberships','invitations','inquiries','decisions','matters','assignments','work_items','releases','audit','google_connections','oauth_states','matter_files','drive_operations','provider_revisions','provider_current'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',rel);
 END LOOP;
 FOREACH rel IN ARRAY ARRAY['domains','site_versions','published'] LOOP
  EXECUTE format('CREATE POLICY config_policy ON %I USING (plane()=''provider'' OR (plane()=''office'' AND scoped(firm))) WITH CHECK (plane()=''provider'' OR (plane()=''office'' AND scoped(firm)))',rel);
 END LOOP;
 FOREACH rel IN ARRAY ARRAY['memberships','decisions','matters','assignments','work_items','releases','google_connections','oauth_states','matter_files','drive_operations'] LOOP
  EXECUTE format('CREATE POLICY office_policy ON %I USING (plane()=''office'' AND scoped(firm)) WITH CHECK (plane()=''office'' AND scoped(firm))',rel);
 END LOOP;
END $block$;
CREATE POLICY firm_policy ON firms USING(plane()='provider' OR scoped(id)) WITH CHECK(plane()='provider');
CREATE POLICY invites_policy ON invitations USING((plane()='office' AND scoped(firm)) OR plane()='provider') WITH CHECK((plane()='office' AND scoped(firm)) OR plane()='provider');
CREATE POLICY inquiry_office ON inquiries FOR SELECT USING(plane()='office' AND scoped(firm));
CREATE POLICY inquiry_insert ON inquiries FOR INSERT WITH CHECK(plane()='intake' AND scoped(firm));
CREATE POLICY audit_read ON audit FOR SELECT USING((plane()='office' AND scoped(firm)) OR (plane()='provider' AND action LIKE 'provider.%'));
CREATE POLICY audit_add ON audit FOR INSERT WITH CHECK(actor=principal() AND ((plane()='provider' AND action LIKE 'provider.%') OR (scoped(firm) AND plane() IN ('office','intake'))));
CREATE POLICY branding_read ON provider_revisions FOR SELECT USING(true);
CREATE POLICY branding_insert ON provider_revisions FOR INSERT WITH CHECK(plane()='provider');
CREATE POLICY current_read ON provider_current FOR SELECT USING(true);
CREATE POLICY current_update ON provider_current FOR UPDATE USING(plane()='provider');
-- Narrow public projection. The caller cannot select a draft, supply a firm ID, or read private tables.
CREATE FUNCTION routing(domain_name text) RETURNS TABLE(firm uuid,surface text,status text,name text,slug text,design jsonb,provider jsonb) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 SELECT f.id,d.surface,f.status,f.name,f.slug,v.design,b.profile FROM domains d JOIN firms f ON f.id=d.firm
 LEFT JOIN published p ON p.firm=f.id LEFT JOIN site_versions v ON v.firm=p.firm AND v.id=p.revision AND v.approved_at IS NOT NULL
 CROSS JOIN provider_current c JOIN provider_revisions b ON b.id=c.revision WHERE d.host=domain_name AND d.verified_at IS NOT NULL AND f.status='active'
$$;
REVOKE ALL ON FUNCTION routing(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION routing(text) TO legal_platform_runtime;
-- No direct browser table access; only a dedicated backend login granted the runtime role.

CREATE FUNCTION has_role(wanted text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM memberships m WHERE scoped(m.firm) AND m.actor=principal() AND m.active AND m.roles && wanted)
$$;
CREATE FUNCTION assigned(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM assignments a JOIN memberships m USING(firm,actor) WHERE scoped(a.firm) AND a.actor=principal() AND a.matter=target AND m.active)
$$;
REVOKE ALL ON FUNCTION has_role(text[]),assigned(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION has_role(text[]),assigned(uuid) TO legal_platform_runtime;
CREATE POLICY only_scoped_matters ON matters AS RESTRICTIVE FOR SELECT USING(assigned(id));
CREATE POLICY only_scoped_work ON work_items AS RESTRICTIVE USING(assigned(matter) AND (kind<>'note' OR has_role(ARRAY['lawyer','associate'])));
CREATE POLICY only_scoped_files ON matter_files AS RESTRICTIVE USING(assigned(matter) AND owner_actor=principal());
CREATE POLICY only_scoped_operations ON drive_operations AS RESTRICTIVE USING(assigned(matter) AND actor=principal());
CREATE POLICY only_own_credentials ON google_connections AS RESTRICTIVE USING(actor=principal());
CREATE POLICY only_own_state ON oauth_states AS RESTRICTIVE USING(actor=principal());
CREATE POLICY lawyer_decisions ON decisions AS RESTRICTIVE FOR INSERT WITH CHECK(has_role(ARRAY['lawyer']));
CREATE POLICY intake_team ON inquiries AS RESTRICTIVE FOR SELECT USING(has_role(ARRAY['lawyer','coordinator']));

CREATE FUNCTION converted_inquiry(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 SELECT has_role(ARRAY['lawyer','coordinator']) AND EXISTS(SELECT 1 FROM matters m WHERE scoped(m.firm) AND m.inquiry=target)
$$;
REVOKE ALL ON FUNCTION converted_inquiry(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION converted_inquiry(uuid) TO legal_platform_runtime;
CREATE FUNCTION permitted_drive_emails(target uuid) RETURNS TABLE(email text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 SELECT c.email FROM assignments a JOIN memberships m USING(firm,actor) JOIN google_connections c USING(firm,actor) WHERE plane()='office' AND assigned(target) AND scoped(a.firm) AND a.matter=target AND m.active
$$;
REVOKE ALL ON FUNCTION permitted_drive_emails(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION permitted_drive_emails(uuid) TO legal_platform_runtime;
CREATE FUNCTION receive_inquiry(host_name text, req uuid, person text, contact text, adverse text, message text, notice_version text, limiter text, receipt uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
DECLARE binding record; previous inquiries%ROWTYPE; cnt integer;
BEGIN
 SELECT * INTO binding FROM routing(host_name) WHERE surface='website';
 IF binding.firm IS NULL OR binding.design IS NULL OR binding.design->>'noticeVersion' IS DISTINCT FROM notice_version OR plane() IS DISTINCT FROM 'intake' OR scoped(binding.firm) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Website unavailable' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(binding.firm::text),hashtext(req::text));
 SELECT * INTO previous FROM inquiries WHERE firm=binding.firm AND request_id=req;
 IF FOUND THEN
  IF (previous.name,previous.email,previous.other_party,previous.summary,previous.notice) IS DISTINCT FROM (person,contact,adverse,message,notice_version) THEN RAISE EXCEPTION 'Request mismatch' USING ERRCODE='23505'; END IF;
  RETURN previous.id;
 END IF;
 INSERT INTO limits(bucket,hits,expires) VALUES(limiter,1,now()+interval '1 hour')
 ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN limits.expires<=now() THEN 1 ELSE limits.hits+1 END,expires=CASE WHEN limits.expires<=now() THEN now()+interval '1 hour' ELSE limits.expires END RETURNING hits INTO cnt;
 IF cnt>12 THEN RAISE EXCEPTION 'Request limit' USING ERRCODE='P0429'; END IF;
 INSERT INTO inquiries VALUES(binding.firm,receipt,req,person,contact,adverse,message,notice_version,now());
 INSERT INTO audit(firm,actor,action,resource) VALUES(binding.firm,'public','intake.received',receipt::text);
 RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION receive_inquiry(text,uuid,text,text,text,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION receive_inquiry(text,uuid,text,text,text,text,text,text,uuid) TO legal_platform_runtime;
COMMIT;
