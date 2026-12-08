BEGIN;
CREATE SCHEMA calibugan_portal;
REVOKE ALL ON SCHEMA calibugan_portal FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA calibugan_portal TO authenticated;

CREATE TABLE calibugan_portal.memberships (
  scope text NOT NULL CHECK (scope IN ('review','live')),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('review_operator','attorney','client')),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (scope,user_id),
  CHECK ((scope='review' AND role IN ('review_operator','client')) OR (scope='live' AND role IN ('attorney','client')))
);
CREATE TABLE calibugan_portal.releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review','live')),
  author_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('update','milestone','fee','document')),
  matter_label text NOT NULL CHECK (length(matter_label) BETWEEN 1 AND 140),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
  release_date date,
  fee_centavos bigint CHECK (fee_centavos > 0 AND fee_centavos <= 99999999999),
  document_text text CHECK (length(document_text) BETWEEN 1 AND 100000),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  FOREIGN KEY (scope,author_id) REFERENCES calibugan_portal.memberships(scope,user_id),
  FOREIGN KEY (scope,recipient_id) REFERENCES calibugan_portal.memberships(scope,user_id),
  CHECK ((kind='milestone')=(release_date IS NOT NULL)),
  CHECK ((kind='fee')=(fee_centavos IS NOT NULL)),
  CHECK ((kind='document')=(document_text IS NOT NULL))
);
CREATE INDEX calibugan_portal_recipient_idx ON calibugan_portal.releases(scope,recipient_id,approved_at DESC) WHERE revoked_at IS NULL;
CREATE INDEX calibugan_portal_author_idx ON calibugan_portal.releases(scope,author_id,approved_at DESC);
CREATE TABLE calibugan_portal.audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  release_id uuid NOT NULL REFERENCES calibugan_portal.releases(id),
  actor_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('release.approved','release.revoked')),
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE calibugan_portal.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA calibugan_portal FROM PUBLIC, anon, authenticated;
GRANT SELECT ON calibugan_portal.memberships TO authenticated;
GRANT SELECT ON calibugan_portal.releases TO authenticated;
GRANT INSERT(scope,author_id,recipient_id,kind,matter_label,title,body,release_date,fee_centavos,document_text), UPDATE(revoked_at) ON calibugan_portal.releases TO authenticated;

CREATE FUNCTION calibugan_portal.mfa() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND coalesce(auth.jwt()->>'aal','')='aal2'
$$;
CREATE FUNCTION calibugan_portal.can_author(s text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.mfa() AND EXISTS (
 SELECT 1 FROM calibugan_portal.memberships m
 WHERE m.user_id=auth.uid() AND m.active AND m.scope=s
 AND ((s='review' AND m.role='review_operator') OR (s='live' AND m.role='attorney')))
$$;
CREATE FUNCTION calibugan_portal.can_receive(s text, target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.mfa()
 AND (target=auth.uid() OR calibugan_portal.can_author(s))
 AND EXISTS (SELECT 1 FROM calibugan_portal.memberships m
 WHERE m.user_id=target AND m.scope=s AND m.active
 AND (m.role='client' OR (m.scope='review' AND m.role='review_operator')))
$$;
CREATE FUNCTION calibugan_portal.recipients(s text)
RETURNS TABLE(user_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT m.user_id,m.display_name FROM calibugan_portal.memberships m
 WHERE calibugan_portal.can_author(s) AND m.active AND m.scope=s
 AND (m.role='client' OR (s='review' AND m.role='review_operator'))
 ORDER BY m.display_name LIMIT 200
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA calibugan_portal FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.mfa(), calibugan_portal.can_author(text), calibugan_portal.can_receive(text,uuid), calibugan_portal.recipients(text) TO authenticated;
CREATE POLICY membership_self ON calibugan_portal.memberships FOR SELECT TO authenticated
 USING (calibugan_portal.mfa() AND user_id=auth.uid() AND active);
CREATE POLICY release_read ON calibugan_portal.releases FOR SELECT TO authenticated
 USING (calibugan_portal.mfa() AND (
 (recipient_id=auth.uid() AND revoked_at IS NULL AND calibugan_portal.can_receive(scope,auth.uid()))
 OR (author_id=auth.uid() AND calibugan_portal.can_author(scope))));
CREATE POLICY release_create ON calibugan_portal.releases FOR INSERT TO authenticated
 WITH CHECK (author_id=auth.uid() AND revoked_at IS NULL
 AND calibugan_portal.can_author(scope) AND calibugan_portal.can_receive(scope,recipient_id));
CREATE POLICY release_revoke ON calibugan_portal.releases FOR UPDATE TO authenticated
 USING (author_id=auth.uid() AND revoked_at IS NULL AND calibugan_portal.can_author(scope))
 WITH CHECK (author_id=auth.uid() AND revoked_at IS NOT NULL AND calibugan_portal.can_author(scope));

CREATE FUNCTION calibugan_portal.log_release() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 BEGIN
 IF TG_OP='INSERT' THEN
   INSERT INTO calibugan_portal.audit_events(release_id,actor_id,event) VALUES(NEW.id,NEW.author_id,'release.approved');
 ELSIF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
   INSERT INTO calibugan_portal.audit_events(release_id,actor_id,event) VALUES(NEW.id,NEW.author_id,'release.revoked');
 END IF;
 RETURN NEW;
 END $$;
REVOKE ALL ON FUNCTION calibugan_portal.log_release() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER calibugan_portal_audit AFTER INSERT OR UPDATE OF revoked_at ON calibugan_portal.releases FOR EACH ROW EXECUTE FUNCTION calibugan_portal.log_release();

CREATE FUNCTION public.calibugan_portal_access() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('scope',scope,'role',role,'name',display_name)),'[]'::jsonb)
 FROM calibugan_portal.memberships WHERE user_id=auth.uid() AND active
$$;
CREATE FUNCTION public.calibugan_portal_client(s text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'matterLabel',matter_label,'title',title,'body',body,
 'date',release_date,'created_at',approved_at,'rows',CASE WHEN kind='fee' THEN jsonb_build_array(jsonb_build_object('category',title,'centavos',fee_centavos,'state','approved')) ELSE '[]'::jsonb END) ORDER BY approved_at DESC),'[]'::jsonb)
 FROM calibugan_portal.releases WHERE scope=s AND recipient_id=auth.uid() AND revoked_at IS NULL AND calibugan_portal.can_receive(s,auth.uid())
$$;
CREATE FUNCTION public.calibugan_portal_author(s text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT jsonb_build_object(
 'recipients',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.display_name)) FROM calibugan_portal.recipients(s) r),'[]'::jsonb),
 'releases',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'matterLabel',r.matter_label,'title',r.title,'body',r.body,'recipient',r.recipient_id,'approved_at',r.approved_at,'revoked_at',r.revoked_at) ORDER BY r.approved_at DESC)
 FROM calibugan_portal.releases r WHERE r.scope=s AND r.author_id=auth.uid() AND calibugan_portal.can_author(s)),'[]'::jsonb))
$$;
CREATE FUNCTION public.calibugan_portal_publish(s text, target uuid, k text, matter text, heading text, message text,
 d date DEFAULT NULL, amount bigint DEFAULT NULL, doc text DEFAULT NULL, confirmed boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 DECLARE result uuid;
 BEGIN
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.can_receive(s,target) THEN
 RAISE EXCEPTION 'Explicit attorney approval and authorized recipient required' USING ERRCODE='42501';
 END IF;
 INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,release_date,fee_centavos,document_text)
 VALUES(s,auth.uid(),target,k,matter,heading,message,d,amount,doc) RETURNING id INTO result;
 RETURN result;
 END $$;
CREATE FUNCTION public.calibugan_portal_revoke(s text, release uuid, confirmed boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 BEGIN
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Approval required' USING ERRCODE='42501'; END IF;
 UPDATE calibugan_portal.releases SET revoked_at=clock_timestamp()
 WHERE id=release AND scope=s AND author_id=auth.uid() AND revoked_at IS NULL;
 RETURN FOUND;
 END $$;
CREATE FUNCTION public.calibugan_portal_document(s text, release uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT jsonb_build_object('name',title||'.txt','mime','text/plain','text',document_text)
 FROM calibugan_portal.releases WHERE id=release AND scope=s AND recipient_id=auth.uid() AND revoked_at IS NULL AND kind='document' AND calibugan_portal.can_receive(s,auth.uid())
$$;
REVOKE ALL ON FUNCTION public.calibugan_portal_access(),public.calibugan_portal_client(text),public.calibugan_portal_author(text),public.calibugan_portal_publish(text,uuid,text,text,text,text,date,bigint,text,boolean),public.calibugan_portal_revoke(text,uuid,boolean),public.calibugan_portal_document(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_access(),public.calibugan_portal_client(text),public.calibugan_portal_author(text),public.calibugan_portal_publish(text,uuid,text,text,text,text,date,bigint,text,boolean),public.calibugan_portal_revoke(text,uuid,boolean),public.calibugan_portal_document(text,uuid) TO authenticated;

COMMIT;
