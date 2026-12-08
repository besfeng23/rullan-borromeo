BEGIN;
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
COMMIT;