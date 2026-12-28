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

CREATE FUNCTION calibugan_portal.is_member() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM calibugan_portal.memberships WHERE user_id=auth.uid() AND active)
$$;
REVOKE ALL ON FUNCTION calibugan_portal.is_member() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.is_member() TO authenticated;
CREATE FUNCTION public.calibugan_portal_enrolled() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.is_member()
$$;
REVOKE ALL ON FUNCTION public.calibugan_portal_enrolled() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_enrolled() TO authenticated;

CREATE TABLE calibugan_portal.office_cases (
 id uuid PRIMARY KEY, scope text NOT NULL CHECK(scope IN ('review','live')), owner_id uuid NOT NULL, recipient_id uuid NOT NULL,
 file_ref text NOT NULL CHECK(length(file_ref) BETWEEN 1 AND 40), title text NOT NULL CHECK(length(title) BETWEEN 1 AND 140),
 category text NOT NULL CHECK(length(category) BETWEEN 1 AND 100), parties text NOT NULL CHECK(length(parties) BETWEEN 1 AND 1000),
 summary text NOT NULL CHECK(length(summary) BETWEEN 1 AND 4000),
 stage text NOT NULL DEFAULT 'pending_conflict' CHECK(stage IN ('pending_conflict','conflict_cleared','declined','engaged','closed')),
 conflict_reason text, engagement_reason text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(scope,owner_id,file_ref), UNIQUE(scope,owner_id,id),
 FOREIGN KEY(scope,owner_id) REFERENCES calibugan_portal.memberships(scope,user_id),
 FOREIGN KEY(scope,recipient_id) REFERENCES calibugan_portal.memberships(scope,user_id)
);
CREATE TABLE calibugan_portal.office_work (
 id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('task','deadline','hearing','appointment')),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 200),
 due date, source text NOT NULL CHECK(length(source) BETWEEN 1 AND 1000),
 state text NOT NULL CHECK(state IN ('open','proposed','confirmed','done')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(scope,owner_id,id), FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id),
 CHECK(kind='task' OR due IS NOT NULL)
);
CREATE TABLE calibugan_portal.office_entries (
 id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('note','draft','fee','expense')),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
 body text NOT NULL CHECK(length(body) BETWEEN 1 AND 10000),
 amount bigint CHECK(amount BETWEEN 1 AND 99999999999), created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id),
 CHECK((kind IN ('fee','expense'))=(amount IS NOT NULL))
);
CREATE TABLE calibugan_portal.office_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL,
 case_id uuid NOT NULL, event text NOT NULL, reason text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE INDEX office_cases_owner ON calibugan_portal.office_cases(scope,owner_id,updated_at DESC);
CREATE INDEX office_work_owner ON calibugan_portal.office_work(scope,owner_id,due,state);
CREATE INDEX office_entries_case ON calibugan_portal.office_entries(scope,owner_id,case_id,created_at DESC);
CREATE INDEX office_events_case ON calibugan_portal.office_events(scope,owner_id,case_id,created_at DESC);
ALTER TABLE calibugan_portal.office_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.office_work ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.office_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.office_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.office_cases,calibugan_portal.office_work,calibugan_portal.office_entries,calibugan_portal.office_events FROM PUBLIC,anon,authenticated;
ALTER TABLE calibugan_portal.releases ADD COLUMN case_id uuid, ADD COLUMN work_id uuid, ADD COLUMN request_id uuid;
ALTER TABLE calibugan_portal.releases ADD FOREIGN KEY(scope,author_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id);
ALTER TABLE calibugan_portal.releases ADD FOREIGN KEY(scope,author_id,work_id) REFERENCES calibugan_portal.office_work(scope,owner_id,id);
CREATE UNIQUE INDEX release_request_unique ON calibugan_portal.releases(scope,author_id,request_id) WHERE request_id IS NOT NULL;
-- The approval gate cannot be bypassed by calling INSERT or UPDATE directly.
REVOKE INSERT(scope,author_id,recipient_id,kind,matter_label,title,body,release_date,fee_centavos,document_text),UPDATE(revoked_at) ON calibugan_portal.releases FROM authenticated;

CREATE FUNCTION calibugan_portal.office_data(s text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); result jsonb;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object(
 'cases',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.updated_at DESC) FROM (SELECT id,recipient_id,file_ref,title,category,parties,summary,stage,conflict_reason,engagement_reason,created_at,updated_at FROM calibugan_portal.office_cases WHERE scope=s AND owner_id=u ORDER BY updated_at DESC LIMIT 200)c),'[]'::jsonb),
 'work',coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.due NULLS LAST,w.created_at DESC) FROM (SELECT id,case_id,kind,label,due,source,state,created_at,updated_at FROM calibugan_portal.office_work WHERE scope=s AND owner_id=u ORDER BY due NULLS LAST,created_at DESC LIMIT 1000)w),'[]'::jsonb),
 'entries',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC) FROM (SELECT id,case_id,kind,title,body,amount,created_at FROM calibugan_portal.office_entries WHERE scope=s AND owner_id=u ORDER BY created_at DESC LIMIT 500)e),'[]'::jsonb),
 'recipients',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.display_name)) FROM calibugan_portal.recipients(s) r),'[]'::jsonb),
 'case_count',(SELECT count(*) FROM calibugan_portal.office_cases WHERE scope=s AND owner_id=u),
 'work_count',(SELECT count(*) FROM calibugan_portal.office_work WHERE scope=s AND owner_id=u),
 'entry_count',(SELECT count(*) FROM calibugan_portal.office_entries WHERE scope=s AND owner_id=u)) INTO result;
 RETURN result;
END $$;
CREATE FUNCTION calibugan_portal.office_change(s text, op text, b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); c calibugan_portal.office_cases%ROWTYPE; w calibugan_portal.office_work%ROWTYPE;
 rid uuid; cid uuid; target uuid; k text; next_stage text; why text; new_due date; amt bigint;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(b) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid input' USING ERRCODE='22023'; END IF;
 IF op='case.create' THEN
  rid:=(b->>'id')::uuid; target:=(b->>'recipient')::uuid;
  IF NOT calibugan_portal.can_receive(s,target) THEN RAISE EXCEPTION 'Recipient not authorized' USING ERRCODE='42501'; END IF;
  INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary)
   VALUES(rid,s,u,target,btrim(b->>'reference'),btrim(b->>'title'),btrim(b->>'category'),btrim(b->>'parties'),btrim(b->>'summary'))
   ON CONFLICT(id) DO NOTHING;
  IF NOT FOUND THEN
   IF NOT EXISTS(SELECT 1 FROM calibugan_portal.office_cases x WHERE x.id=rid AND x.scope=s AND x.owner_id=u AND x.recipient_id=target AND x.file_ref=btrim(b->>'reference') AND x.title=btrim(b->>'title') AND x.category=btrim(b->>'category') AND x.parties=btrim(b->>'parties') AND x.summary=btrim(b->>'summary')) THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,u,rid,'intake.created');
  RETURN jsonb_build_object('id',rid);
 END IF;
 cid:=(b->>'caseId')::uuid;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 IF op='case.transition' THEN
  IF b->>'expected' IS DISTINCT FROM c.stage THEN RAISE EXCEPTION 'Case changed; refresh records' USING ERRCODE='40001'; END IF;
  next_stage:=b->>'stage'; why:=btrim(b->>'reason');
  IF why IS NULL OR length(why) NOT BETWEEN 1 AND 2000 OR NOT coalesce(
   (c.stage='pending_conflict' AND next_stage IN ('conflict_cleared','declined')) OR
   (c.stage='conflict_cleared' AND next_stage IN ('engaged','declined')) OR
   (c.stage='engaged' AND next_stage='closed'),false)
  THEN RAISE EXCEPTION 'Separate conflict and engagement decisions required' USING ERRCODE='22023'; END IF;
  UPDATE calibugan_portal.office_cases SET stage=next_stage,
   conflict_reason=CASE WHEN c.stage='pending_conflict' THEN why ELSE conflict_reason END,
   engagement_reason=CASE WHEN c.stage='conflict_cleared' THEN why ELSE engagement_reason END,updated_at=clock_timestamp() WHERE id=cid;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason) VALUES(s,u,cid,'case.'||next_stage,why);
  RETURN jsonb_build_object('id',cid,'stage',next_stage);
 END IF;
 IF c.stage<>'engaged' THEN RAISE EXCEPTION 'Engagement approval required' USING ERRCODE='42501'; END IF;
 IF op='work.create' THEN
  rid:=(b->>'id')::uuid; k:=b->>'kind'; new_due:=nullif(b->>'due','')::date;
  INSERT INTO calibugan_portal.office_work(id,scope,owner_id,case_id,kind,label,due,source,state)
   VALUES(rid,s,u,cid,k,btrim(b->>'label'),new_due,btrim(b->>'source'),CASE WHEN k='task' THEN 'open' ELSE 'proposed' END)
   ON CONFLICT(id) DO NOTHING;
  IF NOT FOUND THEN
   IF NOT EXISTS(SELECT 1 FROM calibugan_portal.office_work x WHERE x.id=rid AND x.scope=s AND x.owner_id=u AND x.case_id=cid AND x.kind=k AND x.label=btrim(b->>'label') AND x.due IS NOT DISTINCT FROM new_due AND x.source=btrim(b->>'source')) THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,u,cid,'work.created');
  RETURN jsonb_build_object('id',rid);
 END IF;
 IF op='entry.add' THEN
  rid:=(b->>'id')::uuid; k:=b->>'kind'; amt:=(b->>'amount')::bigint;
  INSERT INTO calibugan_portal.office_entries(id,scope,owner_id,case_id,kind,title,body,amount)
   VALUES(rid,s,u,cid,k,btrim(b->>'title'),btrim(b->>'body'),amt) ON CONFLICT(id) DO NOTHING;
  IF NOT FOUND THEN
   IF NOT EXISTS(SELECT 1 FROM calibugan_portal.office_entries x WHERE x.id=rid AND x.scope=s AND x.owner_id=u AND x.case_id=cid AND x.kind=k AND x.title=btrim(b->>'title') AND x.body=btrim(b->>'body') AND x.amount IS NOT DISTINCT FROM amt) THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,u,cid,'entry.'||k);
  RETURN jsonb_build_object('id',rid);
 END IF;
 IF op IN ('work.transition','work.revise') THEN
  rid:=(b->>'id')::uuid;
  SELECT * INTO w FROM calibugan_portal.office_work WHERE id=rid AND scope=s AND owner_id=u AND case_id=cid FOR UPDATE;
  IF NOT FOUND OR b->>'expected' IS DISTINCT FROM w.state THEN RAISE EXCEPTION 'Work changed; refresh records' USING ERRCODE='40001'; END IF;
  IF op='work.revise' THEN
   why:=btrim(b->>'source'); new_due:=(b->>'due')::date;
   IF w.kind='task' OR w.state NOT IN ('proposed','confirmed') OR new_due IS NULL OR why IS NULL OR length(why) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Enter revised date and source' USING ERRCODE='22023'; END IF;
   UPDATE calibugan_portal.office_work SET due=new_due,source=why,state='proposed',updated_at=clock_timestamp() WHERE id=rid;
   UPDATE calibugan_portal.releases SET revoked_at=clock_timestamp() WHERE scope=s AND author_id=u AND work_id=rid AND revoked_at IS NULL;
   next_stage:='proposed';
  ELSE
   next_stage:=b->>'state'; why:=btrim(b->>'reason');
   IF why IS NULL OR length(why) NOT BETWEEN 1 AND 2000 OR NOT coalesce((w.state='proposed' AND next_stage='confirmed') OR (w.state IN ('open','confirmed') AND next_stage='done'),false) THEN RAISE EXCEPTION 'Confirm the date separately before completing it' USING ERRCODE='22023'; END IF;
   UPDATE calibugan_portal.office_work SET state=next_stage,updated_at=clock_timestamp() WHERE id=rid;
  END IF;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason) VALUES(s,u,cid,'work.'||next_stage,why);
  RETURN jsonb_build_object('id',rid,'state',next_stage);
 END IF;
 RAISE EXCEPTION 'Unknown office action' USING ERRCODE='22023';
END $$;

-- Private, checked mutation helpers; public wrappers stay invoker-only.
CREATE FUNCTION calibugan_portal.publish_checked(s text,target uuid,k text,matter text,heading text,message text,d date,amount bigint,doc text,confirmed boolean,cid uuid,wid uuid,request uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); c calibugan_portal.office_cases%ROWTYPE; w calibugan_portal.office_work%ROWTYPE; old calibugan_portal.releases%ROWTYPE; result uuid;
BEGIN
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.can_receive(s,target) THEN RAISE EXCEPTION 'Explicit approval and authorized recipient required' USING ERRCODE='42501'; END IF;
 IF cid IS NOT NULL THEN
  SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
  IF NOT FOUND OR c.stage<>'engaged' OR c.recipient_id<>target THEN RAISE EXCEPTION 'Engaged matter and matching recipient required' USING ERRCODE='42501'; END IF;
  matter:=c.title;
 ELSIF s<>'review' THEN RAISE EXCEPTION 'A recorded engaged matter is required' USING ERRCODE='42501';
 END IF;
 IF k='milestone' AND cid IS NOT NULL THEN
  SELECT * INTO w FROM calibugan_portal.office_work WHERE id=wid AND scope=s AND owner_id=u AND case_id=cid FOR UPDATE;
  IF NOT FOUND OR w.state<>'confirmed' OR w.kind='task' OR w.due IS NULL THEN RAISE EXCEPTION 'Only confirmed docket dates may be released' USING ERRCODE='42501'; END IF;
  d:=w.due;
 ELSIF wid IS NOT NULL THEN RAISE EXCEPTION 'Invalid docket reference' USING ERRCODE='22023';
 END IF;
 IF request IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(s||u::text||request::text,0));
  SELECT * INTO old FROM calibugan_portal.releases WHERE scope=s AND author_id=u AND request_id=request;
  IF FOUND THEN
   IF (old.recipient_id,old.kind,old.matter_label,old.title,old.body,old.release_date,old.fee_centavos,old.document_text,old.case_id,old.work_id) IS DISTINCT FROM (target,k,matter,heading,message,d,amount,doc,cid,wid) THEN RAISE EXCEPTION 'Release request already used' USING ERRCODE='23505'; END IF;
   RETURN old.id;
  END IF;
 END IF;
 INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,release_date,fee_centavos,document_text,case_id,work_id,request_id)
 VALUES(s,u,target,k,matter,heading,message,d,amount,doc,cid,wid,request) RETURNING id INTO result;
 RETURN result;
END $$;
CREATE FUNCTION calibugan_portal.revoke_checked(s text,release uuid,confirmed boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Approval required' USING ERRCODE='42501'; END IF;
 UPDATE calibugan_portal.releases SET revoked_at=clock_timestamp() WHERE id=release AND scope=s AND author_id=auth.uid() AND revoked_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.office_data(text),calibugan_portal.office_change(text,text,jsonb),calibugan_portal.publish_checked(text,uuid,text,text,text,text,date,bigint,text,boolean,uuid,uuid,uuid),calibugan_portal.revoke_checked(text,uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.office_data(text),calibugan_portal.office_change(text,text,jsonb),calibugan_portal.publish_checked(text,uuid,text,text,text,text,date,bigint,text,boolean,uuid,uuid,uuid),calibugan_portal.revoke_checked(text,uuid,boolean) TO authenticated;
CREATE FUNCTION public.calibugan_portal_office(s text) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.office_data(s) $$;
CREATE FUNCTION public.calibugan_portal_office_action(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.office_change(s,op,b) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_publish(s text,target uuid,k text,matter text,heading text,message text,d date DEFAULT NULL,amount bigint DEFAULT NULL,doc text DEFAULT NULL,confirmed boolean DEFAULT false) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.publish_checked(s,target,k,matter,heading,message,d,amount,doc,confirmed,NULL,NULL,NULL) $$;
CREATE FUNCTION public.calibugan_portal_publish_case(s text,target uuid,k text,heading text,message text,case_id uuid,work_id uuid DEFAULT NULL,amount bigint DEFAULT NULL,doc text DEFAULT NULL,confirmed boolean DEFAULT false,request_id uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.publish_checked(s,target,k,'',heading,message,NULL,amount,doc,confirmed,case_id,work_id,request_id) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_revoke(s text,release uuid,confirmed boolean) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.revoke_checked(s,release,confirmed) $$;
REVOKE ALL ON FUNCTION public.calibugan_portal_office(text),public.calibugan_portal_office_action(text,text,jsonb),public.calibugan_portal_publish_case(text,uuid,text,text,text,uuid,uuid,bigint,text,boolean,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_office(text),public.calibugan_portal_office_action(text,text,jsonb),public.calibugan_portal_publish_case(text,uuid,text,text,text,uuid,uuid,bigint,text,boolean,uuid) TO authenticated;

ALTER TABLE calibugan_portal.office_cases ALTER COLUMN recipient_id DROP NOT NULL;
CREATE OR REPLACE FUNCTION calibugan_portal.office_change(s text, op text, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $function$
DECLARE u uuid:=auth.uid(); c calibugan_portal.office_cases%ROWTYPE; w calibugan_portal.office_work%ROWTYPE;
 rid uuid; cid uuid; target uuid; k text; next_stage text; why text; new_due date; amt bigint;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(b) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid input' USING ERRCODE='22023'; END IF;
 IF op='case.create' THEN
  rid:=(b->>'id')::uuid; target:=(b->>'recipient')::uuid;
  IF target IS NOT NULL AND NOT calibugan_portal.can_receive(s,target) THEN RAISE EXCEPTION 'Recipient not authorized' USING ERRCODE='42501'; END IF;
  INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary)
   VALUES(rid,s,u,target,btrim(b->>'reference'),btrim(b->>'title'),btrim(b->>'category'),btrim(b->>'parties'),btrim(b->>'summary'))
   ON CONFLICT(id) DO NOTHING;
  IF NOT FOUND THEN
   IF NOT EXISTS(SELECT 1 FROM calibugan_portal.office_cases x WHERE x.id=rid AND x.scope=s AND x.owner_id=u AND x.recipient_id IS NOT DISTINCT FROM target AND x.file_ref=btrim(b->>'reference') AND x.title=btrim(b->>'title') AND x.category=btrim(b->>'category') AND x.parties=btrim(b->>'parties') AND x.summary=btrim(b->>'summary')) THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,u,rid,'intake.created');
  RETURN jsonb_build_object('id',rid);
 END IF;
 cid:=(b->>'caseId')::uuid;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 IF op='case.recipient' THEN
  target:=(b->>'recipient')::uuid; why:=btrim(b->>'reason');
  IF c.recipient_id IS NOT NULL OR c.stage NOT IN ('conflict_cleared','engaged') OR target IS NULL OR NOT calibugan_portal.can_receive(s,target) OR why IS NULL OR length(why) NOT BETWEEN 1 AND 2000 THEN
   RAISE EXCEPTION 'An authorized recipient can be bound after conflict review; existing bindings are not overwritten' USING ERRCODE='42501';
  END IF;
  UPDATE calibugan_portal.office_cases SET recipient_id=target,updated_at=clock_timestamp() WHERE id=cid;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason) VALUES(s,u,cid,'case.recipient_bound',why);
  RETURN jsonb_build_object('id',cid,'recipient',target);
 END IF;
 IF op='case.transition' THEN
  IF b->>'expected' IS DISTINCT FROM c.stage THEN RAISE EXCEPTION 'Case changed; refresh records' USING ERRCODE='40001'; END IF;
  next_stage:=b->>'stage'; why:=btrim(b->>'reason');
  IF why IS NULL OR length(why) NOT BETWEEN 1 AND 2000 OR NOT coalesce(
   (c.stage='pending_conflict' AND next_stage IN ('conflict_cleared','declined')) OR
   (c.stage='conflict_cleared' AND next_stage IN ('engaged','declined')) OR
   (c.stage='engaged' AND next_stage='closed'),false)
  THEN RAISE EXCEPTION 'Separate conflict and engagement decisions required' USING ERRCODE='22023'; END IF;
  UPDATE calibugan_portal.office_cases SET stage=next_stage,
   conflict_reason=CASE WHEN c.stage='pending_conflict' THEN why ELSE conflict_reason END,
   engagement_reason=CASE WHEN c.stage='conflict_cleared' THEN why ELSE engagement_reason END,updated_at=clock_timestamp() WHERE id=cid;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason) VALUES(s,u,cid,'case.'||next_stage,why);
  RETURN jsonb_build_object('id',cid,'stage',next_stage);
 END IF;
 IF c.stage<>'engaged' THEN RAISE EXCEPTION 'Engagement approval required' USING ERRCODE='42501'; END IF;
 IF op='work.create' THEN
  rid:=(b->>'id')::uuid; k:=b->>'kind'; new_due:=nullif(b->>'due','')::date;
  INSERT INTO calibugan_portal.office_work(id,scope,owner_id,case_id,kind,label,due,source,state)
   VALUES(rid,s,u,cid,k,btrim(b->>'label'),new_due,btrim(b->>'source'),CASE WHEN k='task' THEN 'open' ELSE 'proposed' END)
   ON CONFLICT(id) DO NOTHING;
  IF NOT FOUND THEN
   IF NOT EXISTS(SELECT 1 FROM calibugan_portal.office_work x WHERE x.id=rid AND x.scope=s AND x.owner_id=u AND x.case_id=cid AND x.kind=k AND x.label=btrim(b->>'label') AND x.due IS NOT DISTINCT FROM new_due AND x.source=btrim(b->>'source')) THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,u,cid,'work.created');
  RETURN jsonb_build_object('id',rid);
 END IF;
 IF op='entry.add' THEN
  rid:=(b->>'id')::uuid; k:=b->>'kind'; amt:=(b->>'amount')::bigint;
  INSERT INTO calibugan_portal.office_entries(id,scope,owner_id,case_id,kind,title,body,amount)
   VALUES(rid,s,u,cid,k,btrim(b->>'title'),btrim(b->>'body'),amt) ON CONFLICT(id) DO NOTHING;
  IF NOT FOUND THEN
   IF NOT EXISTS(SELECT 1 FROM calibugan_portal.office_entries x WHERE x.id=rid AND x.scope=s AND x.owner_id=u AND x.case_id=cid AND x.kind=k AND x.title=btrim(b->>'title') AND x.body=btrim(b->>'body') AND x.amount IS NOT DISTINCT FROM amt) THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,u,cid,'entry.'||k);
  RETURN jsonb_build_object('id',rid);
 END IF;
 IF op IN ('work.transition','work.revise') THEN
  rid:=(b->>'id')::uuid;
  SELECT * INTO w FROM calibugan_portal.office_work WHERE id=rid AND scope=s AND owner_id=u AND case_id=cid FOR UPDATE;
  IF NOT FOUND OR b->>'expected' IS DISTINCT FROM w.state THEN RAISE EXCEPTION 'Work changed; refresh records' USING ERRCODE='40001'; END IF;
  IF op='work.revise' THEN
   why:=btrim(b->>'source'); new_due:=(b->>'due')::date;
   IF w.kind='task' OR w.state NOT IN ('proposed','confirmed') OR new_due IS NULL OR why IS NULL OR length(why) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Enter revised date and source' USING ERRCODE='22023'; END IF;
   UPDATE calibugan_portal.office_work SET due=new_due,source=why,state='proposed',updated_at=clock_timestamp() WHERE id=rid;
   UPDATE calibugan_portal.releases SET revoked_at=clock_timestamp() WHERE scope=s AND author_id=u AND work_id=rid AND revoked_at IS NULL;
   next_stage:='proposed';
  ELSE
   next_stage:=b->>'state'; why:=btrim(b->>'reason');
   IF why IS NULL OR length(why) NOT BETWEEN 1 AND 2000 OR NOT coalesce((w.state='proposed' AND next_stage='confirmed') OR (w.state IN ('open','confirmed') AND next_stage='done'),false) THEN RAISE EXCEPTION 'Confirm the date separately before completing it' USING ERRCODE='22023'; END IF;
   UPDATE calibugan_portal.office_work SET state=next_stage,updated_at=clock_timestamp() WHERE id=rid;
  END IF;
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason) VALUES(s,u,cid,'work.'||next_stage,why);
  RETURN jsonb_build_object('id',rid,'state',next_stage);
 END IF;
 RAISE EXCEPTION 'Unknown office action' USING ERRCODE='22023';
END $function$;
CREATE OR REPLACE FUNCTION calibugan_portal.publish_checked(s text, target uuid, k text, matter text, heading text, message text, d date, amount bigint, doc text, confirmed boolean, cid uuid, wid uuid, request uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $function$
DECLARE u uuid:=auth.uid(); c calibugan_portal.office_cases%ROWTYPE; w calibugan_portal.office_work%ROWTYPE; old calibugan_portal.releases%ROWTYPE; result uuid;
BEGIN
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.can_receive(s,target) THEN RAISE EXCEPTION 'Explicit approval and authorized recipient required' USING ERRCODE='42501'; END IF;
 IF cid IS NOT NULL THEN
  SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
  IF NOT FOUND OR c.stage<>'engaged' OR c.recipient_id IS DISTINCT FROM target THEN RAISE EXCEPTION 'Engaged matter and matching recipient required' USING ERRCODE='42501'; END IF;
  matter:=c.title;
 ELSIF s<>'review' THEN RAISE EXCEPTION 'A recorded engaged matter is required' USING ERRCODE='42501';
 END IF;
 IF k='milestone' AND cid IS NOT NULL THEN
  SELECT * INTO w FROM calibugan_portal.office_work WHERE id=wid AND scope=s AND owner_id=u AND case_id=cid FOR UPDATE;
  IF NOT FOUND OR w.state<>'confirmed' OR w.kind='task' OR w.due IS NULL THEN RAISE EXCEPTION 'Only confirmed docket dates may be released' USING ERRCODE='42501'; END IF;
  d:=w.due;
 ELSIF wid IS NOT NULL THEN RAISE EXCEPTION 'Invalid docket reference' USING ERRCODE='22023';
 END IF;
 IF request IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(s||u::text||request::text,0));
  SELECT * INTO old FROM calibugan_portal.releases WHERE scope=s AND author_id=u AND request_id=request;
  IF FOUND THEN
   IF (old.recipient_id,old.kind,old.matter_label,old.title,old.body,old.release_date,old.fee_centavos,old.document_text,old.case_id,old.work_id) IS DISTINCT FROM (target,k,matter,heading,message,d,amount,doc,cid,wid) THEN RAISE EXCEPTION 'Release request already used' USING ERRCODE='23505'; END IF;
   RETURN old.id;
  END IF;
 END IF;
 INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,release_date,fee_centavos,document_text,case_id,work_id,request_id)
 VALUES(s,u,target,k,matter,heading,message,d,amount,doc,cid,wid,request) RETURNING id INTO result;
 RETURN result;
END $function$;

CREATE TABLE calibugan_portal.office_files (
 id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 160 AND name !~ '[[:cntrl:]/\\]'),
 mime text NOT NULL CHECK(mime IN ('application/pdf','image/png','image/jpeg')),
 content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 2097152),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(scope,owner_id,id), UNIQUE(scope,owner_id,case_id,id),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE TABLE calibugan_portal.office_google_refs (
 id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
 url text NOT NULL CHECK(length(url)<=1600 AND url ~ '^https://(docs\.google\.com/(document|spreadsheets|presentation)/d/[A-Za-z0-9_-]{10,180}/edit|drive\.google\.com/(file/d/[A-Za-z0-9_-]{10,180}/view|drive/folders/[A-Za-z0-9_-]{10,180}))(\?resourcekey=[A-Za-z0-9_-]{1,200})?$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(scope,owner_id,case_id,url),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE INDEX office_files_matter ON calibugan_portal.office_files(scope,owner_id,case_id,created_at DESC);
CREATE INDEX office_google_refs_matter ON calibugan_portal.office_google_refs(scope,owner_id,case_id,created_at DESC);
ALTER TABLE calibugan_portal.office_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.office_google_refs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.office_files,calibugan_portal.office_google_refs FROM PUBLIC,anon,authenticated;
ALTER TABLE calibugan_portal.releases ADD COLUMN file_id uuid;
ALTER TABLE calibugan_portal.releases ADD FOREIGN KEY(scope,author_id,case_id,file_id)
 REFERENCES calibugan_portal.office_files(scope,owner_id,case_id,id);
ALTER TABLE calibugan_portal.releases DROP CONSTRAINT releases_check2;
ALTER TABLE calibugan_portal.releases ADD CONSTRAINT release_document_snapshot CHECK (
 (kind='document' AND num_nonnulls(document_text,file_id)=1) OR
 (kind<>'document' AND document_text IS NULL AND file_id IS NULL));
ALTER TABLE calibugan_portal.releases ADD CONSTRAINT release_file_matter CHECK(file_id IS NULL OR case_id IS NOT NULL);

CREATE FUNCTION calibugan_portal.resources(s text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid();
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'files',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM
 (SELECT id,case_id,name,mime,octet_length(content) AS bytes,created_at FROM calibugan_portal.office_files
 WHERE scope=s AND owner_id=u ORDER BY created_at DESC LIMIT 500)x),'[]'::jsonb),
 'links',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM
 (SELECT id,case_id,title,url,created_at FROM calibugan_portal.office_google_refs
 WHERE scope=s AND owner_id=u ORDER BY created_at DESC LIMIT 500)x),'[]'::jsonb),
 'activity',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM
 (SELECT case_id,event,reason,created_at FROM calibugan_portal.office_events WHERE scope=s AND owner_id=u ORDER BY id DESC LIMIT 500)x),'[]'::jsonb),
 'file_bytes',(SELECT coalesce(sum(octet_length(content)),0) FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u),
 'file_limit',20971520);
END $$;

CREATE FUNCTION calibugan_portal.resource_change(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); cid uuid; rid uuid; c calibugan_portal.office_cases%ROWTYPE;
 f calibugan_portal.office_files%ROWTYPE; g calibugan_portal.office_google_refs%ROWTYPE;
 bytes bytea; nm text; mt text; url_value text; title_value text; used bigint;
BEGIN
 IF NOT calibugan_portal.can_author(s) OR jsonb_typeof(b) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 cid:=(b->>'caseId')::uuid; rid:=(b->>'id')::uuid;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
 IF NOT FOUND OR c.stage<>'engaged' THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
 IF op='file.add' THEN
  nm:=btrim(b->>'name'); mt:=b->>'mime';
  IF coalesce(length(b->>'base64'),0) NOT BETWEEN 4 AND 2796204 OR (b->>'base64') !~ '^[A-Za-z0-9+/]+={0,2}$' THEN RAISE EXCEPTION 'Invalid file data' USING ERRCODE='22023'; END IF;
  bytes:=decode(b->>'base64','base64');
  IF NOT coalesce(octet_length(bytes) BETWEEN 1 AND 2097152 AND
    ((mt='application/pdf' AND lower(nm) LIKE '%.pdf' AND substring(bytes from 1 for 5)=decode('255044462d','hex')) OR
     (mt='image/png' AND lower(nm) LIKE '%.png' AND substring(bytes from 1 for 8)=decode('89504e470d0a1a0a','hex')) OR
     (mt='image/jpeg' AND (lower(nm) LIKE '%.jpg' OR lower(nm) LIKE '%.jpeg') AND substring(bytes from 1 for 3)=decode('ffd8ff','hex'))),false)
  THEN RAISE EXCEPTION 'Only PDF, PNG and JPEG documents up to 2 MiB are accepted' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-file-quota:'||s||u::text,0));
  SELECT * INTO f FROM calibugan_portal.office_files WHERE id=rid;
  IF FOUND THEN
   IF (f.scope,f.owner_id,f.case_id,f.name,f.mime,f.content) IS DISTINCT FROM (s,u,cid,nm,mt,bytes) THEN RAISE EXCEPTION 'Upload request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  SELECT coalesce(sum(octet_length(content)),0) INTO used FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u;
  IF used+octet_length(bytes)>20971520 THEN RAISE EXCEPTION 'File quota reached' USING ERRCODE='22023'; END IF;
  INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content) VALUES(rid,s,u,cid,nm,mt,bytes);
 ELSIF op='google.add' THEN
  url_value:=b->>'url'; title_value:=btrim(b->>'title');
  SELECT * INTO g FROM calibugan_portal.office_google_refs WHERE id=rid;
  IF FOUND THEN
   IF (g.scope,g.owner_id,g.case_id,g.title,g.url) IS DISTINCT FROM (s,u,cid,title_value,url_value) THEN RAISE EXCEPTION 'Reference request already used' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
  INSERT INTO calibugan_portal.office_google_refs(id,scope,owner_id,case_id,title,url) VALUES(rid,s,u,cid,title_value,url_value);
 ELSIF op='google.remove' THEN
  DELETE FROM calibugan_portal.office_google_refs WHERE id=rid AND scope=s AND owner_id=u AND case_id=cid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reference unavailable' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Unknown resource action' USING ERRCODE='22023'; END IF;
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,u,cid,op);
 RETURN jsonb_build_object('id',rid);
END $$;
CREATE FUNCTION calibugan_portal.file_read(s text, target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('name',name,'mime',mime,'base64',replace(encode(content,'base64'),E'\n',''))
 FROM calibugan_portal.office_files WHERE id=target AND scope=s AND owner_id=auth.uid());
END $$;
CREATE FUNCTION calibugan_portal.publish_file(s text,target uuid,heading text,message text,cid uuid,fid uuid,confirmed boolean,request uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); c calibugan_portal.office_cases%ROWTYPE; old calibugan_portal.releases%ROWTYPE; result uuid;
BEGIN
 IF confirmed IS DISTINCT FROM true OR request IS NULL OR NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.can_receive(s,target) THEN RAISE EXCEPTION 'Explicit approval and authorized recipient required' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
 IF NOT FOUND OR c.stage<>'engaged' OR c.recipient_id IS DISTINCT FROM target OR NOT EXISTS(
 SELECT 1 FROM calibugan_portal.office_files WHERE id=fid AND scope=s AND owner_id=u AND case_id=cid) THEN RAISE EXCEPTION 'Matching engaged matter, recipient and document required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s||u::text||request::text,0));
 SELECT * INTO old FROM calibugan_portal.releases WHERE scope=s AND author_id=u AND request_id=request;
 IF FOUND THEN
  IF (old.recipient_id,old.kind,old.matter_label,old.title,old.body,old.case_id,old.file_id) IS DISTINCT FROM (target,'document'::text,c.title,heading,message,cid,fid) THEN RAISE EXCEPTION 'Release request already used' USING ERRCODE='23505'; END IF;
  RETURN old.id;
 END IF;
 INSERT INTO calibugan_portal.releases(scope,author_id,recipient_id,kind,matter_label,title,body,case_id,file_id,request_id)
 VALUES(s,u,target,'document',c.title,heading,message,cid,fid,request) RETURNING id INTO result;
 RETURN result;
END $$;
CREATE FUNCTION calibugan_portal.read_document(s text, target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE r calibugan_portal.releases%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.can_receive(s,auth.uid()) THEN RETURN NULL; END IF;
 SELECT * INTO r FROM calibugan_portal.releases WHERE id=target AND scope=s AND recipient_id=auth.uid() AND revoked_at IS NULL AND kind='document';
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF r.file_id IS NULL THEN RETURN jsonb_build_object('name',r.title||'.txt','mime','text/plain','text',r.document_text); END IF;
 RETURN (SELECT jsonb_build_object('name',name,'mime',mime,'base64',replace(encode(content,'base64'),E'\n',''))
 FROM calibugan_portal.office_files WHERE id=r.file_id AND scope=s AND owner_id=r.author_id AND case_id=r.case_id);
END $$;

REVOKE ALL ON FUNCTION calibugan_portal.resources(text),calibugan_portal.resource_change(text,text,jsonb),calibugan_portal.file_read(text,uuid),calibugan_portal.publish_file(text,uuid,text,text,uuid,uuid,boolean,uuid),calibugan_portal.read_document(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.resources(text),calibugan_portal.resource_change(text,text,jsonb),calibugan_portal.file_read(text,uuid),calibugan_portal.publish_file(text,uuid,text,text,uuid,uuid,boolean,uuid),calibugan_portal.read_document(text,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.calibugan_portal_office(s text) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.office_data(s)||calibugan_portal.resources(s) $$;
CREATE FUNCTION public.calibugan_portal_resource_action(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.resource_change(s,op,b) $$;
CREATE FUNCTION public.calibugan_portal_file(s text,target uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.file_read(s,target) $$;
CREATE FUNCTION public.calibugan_portal_publish_file(s text,target uuid,heading text,message text,case_id uuid,file_id uuid,confirmed boolean,request_id uuid) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.publish_file(s,target,heading,message,case_id,file_id,confirmed,request_id) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_document(s text,release uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.read_document(s,release) $$;
REVOKE ALL ON FUNCTION public.calibugan_portal_resource_action(text,text,jsonb),public.calibugan_portal_file(text,uuid),public.calibugan_portal_publish_file(text,uuid,text,text,uuid,uuid,boolean,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_resource_action(text,text,jsonb),public.calibugan_portal_file(text,uuid),public.calibugan_portal_publish_file(text,uuid,text,text,uuid,uuid,boolean,uuid) TO authenticated;

CREATE FUNCTION calibugan_portal.search_cases(s text,term text,exclude uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE q text:=lower(btrim(term));
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF q IS NULL OR length(q) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'Enter at least two characters' USING ERRCODE='22023'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (
 SELECT id,file_ref,title,category,parties,stage FROM calibugan_portal.office_cases
 WHERE scope=s AND owner_id=auth.uid() AND id IS DISTINCT FROM exclude
 AND (position(q in lower(file_ref))>0 OR position(q in lower(title))>0 OR position(q in lower(parties))>0 OR position(q in lower(category))>0)
 ORDER BY updated_at DESC,id LIMIT 50)x),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.search_cases(text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.search_cases(text,text,uuid) TO authenticated;
CREATE FUNCTION public.calibugan_portal_search(s text,term text,exclude uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.search_cases(s,term,exclude) $$;
REVOKE ALL ON FUNCTION public.calibugan_portal_search(text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_search(text,text,uuid) TO authenticated;

CREATE FUNCTION calibugan_portal.case_detail(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid();
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'cases',coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM (SELECT id,recipient_id,file_ref,title,category,parties,summary,stage,conflict_reason,engagement_reason,created_at,updated_at FROM calibugan_portal.office_cases WHERE scope=s AND owner_id=u AND id=target)c),'[]'::jsonb),
 'work',coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.due NULLS LAST,w.created_at DESC) FROM (SELECT id,case_id,kind,label,due,source,state,created_at,updated_at FROM calibugan_portal.office_work WHERE scope=s AND owner_id=u AND case_id=target ORDER BY due NULLS LAST,created_at DESC LIMIT 1000)w),'[]'::jsonb),
 'entries',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC) FROM (SELECT id,case_id,kind,title,body,amount,created_at FROM calibugan_portal.office_entries WHERE scope=s AND owner_id=u AND case_id=target ORDER BY created_at DESC LIMIT 500)e),'[]'::jsonb),
 'recipients',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.display_name)) FROM calibugan_portal.recipients(s) r),'[]'::jsonb),
 'files',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC) FROM (SELECT id,case_id,name,mime,octet_length(content) AS bytes,created_at FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u AND case_id=target ORDER BY created_at DESC LIMIT 500)f),'[]'::jsonb),
 'links',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC) FROM (SELECT id,case_id,title,url,created_at FROM calibugan_portal.office_google_refs WHERE scope=s AND owner_id=u AND case_id=target ORDER BY created_at DESC LIMIT 500)l),'[]'::jsonb),
 'activity',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC) FROM (SELECT case_id,event,reason,created_at FROM calibugan_portal.office_events WHERE scope=s AND owner_id=u AND case_id=target ORDER BY id DESC LIMIT 500)a),'[]'::jsonb),
 'work_count',(SELECT count(*) FROM calibugan_portal.office_work WHERE scope=s AND owner_id=u AND case_id=target),
 'entry_count',(SELECT count(*) FROM calibugan_portal.office_entries WHERE scope=s AND owner_id=u AND case_id=target),
 'file_bytes',(SELECT coalesce(sum(octet_length(content)),0) FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u),
 'file_limit',20971520);
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.case_detail(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.case_detail(text,uuid) TO authenticated;
CREATE FUNCTION public.calibugan_portal_case_detail(s text,target uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.case_detail(s,target) $$;
REVOKE ALL ON FUNCTION public.calibugan_portal_case_detail(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_case_detail(text,uuid) TO authenticated;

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
