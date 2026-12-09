-- Apply after the private document, MFA and matter team migrations.
BEGIN;
CREATE TABLE IF NOT EXISTS calibugan_portal.matter_changes (
 id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 file_id uuid NOT NULL REFERENCES calibugan_portal.office_files(id), file_hash text NOT NULL,
 locator text NOT NULL CHECK(length(locator) BETWEEN 1 AND 150),
 passage text NOT NULL CHECK(length(passage) BETWEEN 1 AND 3000),
 uncertainty text NOT NULL CHECK(length(uncertainty)<=1800),
 work_id uuid REFERENCES calibugan_portal.office_work(id), prior_date date, proposed_date date CHECK(proposed_date BETWEEN date '0001-01-01' AND date '9999-12-31'), accepted_date date,
 previous_summary text NOT NULL, proposed_summary text NOT NULL CHECK(length(proposed_summary) BETWEEN 1 AND 4000),
 accepted_summary text, prior_source text, frame text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','corrected','rejected')),
 version integer NOT NULL DEFAULT 1, rationale text, task_id uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), decided_at timestamptz,
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS matter_no_duplicate ON calibugan_portal.matter_changes
(scope,owner_id,case_id,file_hash,lower(btrim(locator)),coalesce(work_id::text,'')) WHERE status <> 'rejected';
CREATE TABLE IF NOT EXISTS calibugan_portal.matter_findings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 change_id uuid NOT NULL REFERENCES calibugan_portal.matter_changes(id), kind text NOT NULL, target uuid NOT NULL,
 label text NOT NULL, excerpt text NOT NULL, reason text NOT NULL,
 resolution text, resolved_at timestamptz, replacement uuid, UNIQUE(change_id,kind,target),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE TABLE IF NOT EXISTS calibugan_portal.matter_links (
 scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL, work_id uuid NOT NULL REFERENCES calibugan_portal.office_work(id),
 kind text NOT NULL, target uuid NOT NULL, PRIMARY KEY(scope,owner_id,case_id,work_id,kind,target),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE TABLE IF NOT EXISTS calibugan_portal.matter_log (
 scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL, request_id uuid NOT NULL,
 command text NOT NULL, fingerprint text NOT NULL, result jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(scope,owner_id,request_id), FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
-- Excluded from recovery. No evidence, credentials or model output is stored.
CREATE TABLE IF NOT EXISTS calibugan_portal.assistance_requests (
 owner_id uuid NOT NULL, request_id uuid NOT NULL, fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(owner_id,request_id)
);
ALTER TABLE calibugan_portal.assistance_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.assistance_requests FROM PUBLIC,anon,authenticated;
-- These additions do not rewrite a previously staged decision. A legacy
-- upload has unknown receipt and version. Neither date is a service date.
ALTER TABLE calibugan_portal.matter_changes
 ADD COLUMN IF NOT EXISTS source_channel text NOT NULL DEFAULT 'upload' CHECK(source_channel IN ('upload','email','hand','other')),
 ADD COLUMN IF NOT EXISTS received_on date CHECK(received_on BETWEEN date '1000-01-01' AND date '9999-12-31'),
 ADD COLUMN IF NOT EXISTS source_version text CHECK(length(source_version) BETWEEN 1 AND 120 AND source_version !~ '[[:cntrl:]]'),
 ADD COLUMN IF NOT EXISTS supersedes uuid REFERENCES calibugan_portal.matter_changes(id) CHECK(supersedes<>id),
 ADD COLUMN IF NOT EXISTS deferrals jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(deferrals)='array');
CREATE UNIQUE INDEX IF NOT EXISTS matter_replacement ON calibugan_portal.matter_changes(supersedes)
 WHERE supersedes IS NOT NULL AND status IN ('accepted','corrected');
ALTER TABLE calibugan_portal.matter_findings
 ADD COLUMN IF NOT EXISTS connection text NOT NULL DEFAULT 'uncertain' CHECK(connection IN ('explicit','inferred','uncertain')),
 ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT '' CHECK(length(source)<=360);
ALTER TABLE calibugan_portal.matter_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.matter_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.matter_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.matter_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.matter_changes,calibugan_portal.matter_findings,calibugan_portal.matter_links,calibugan_portal.matter_log FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS matter_review_inbox ON calibugan_portal.matter_changes(scope,owner_id,status,case_id,created_at);
CREATE INDEX IF NOT EXISTS matter_open_findings ON calibugan_portal.matter_findings(scope,owner_id,case_id,change_id) WHERE resolved_at IS NULL;

-- Fingerprint the same source projection used in the UI. Unrelated account activity
-- and time-varying presentation labels cannot invalidate a decision.
CREATE OR REPLACE FUNCTION calibugan_portal.review_frame(s text,cid uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); d jsonb; v jsonb; tasks jsonb; total_tasks int;
BEGIN
 d:=calibugan_portal.case_detail(s,cid);
 SELECT count(*) INTO total_tasks FROM calibugan_portal.team_tasks WHERE scope=s AND owner_id=u AND case_id=cid AND state<>'closed';
 SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO tasks FROM
 (SELECT id,case_id,'task'::text AS kind,label,due,state,concat_ws(' ',feedback,report) AS source,version FROM calibugan_portal.team_tasks
  WHERE scope=s AND owner_id=u AND case_id=cid AND state<>'closed' ORDER BY id LIMIT 500)t;
 d:=d||jsonb_build_object('work',(d->'work')||tasks,'work_count',(d->>'work_count')::integer+total_tasks);
 SELECT jsonb_build_object('case',d->'cases'->0,
 'originals',(SELECT coalesce(jsonb_agg(jsonb_build_array(x->>'id',x->>'created_at',x->>'name',x->>'bytes') ORDER BY x->>'id'),'[]') FROM jsonb_array_elements(d->'files') x),
 'work',(SELECT coalesce(jsonb_agg(x ORDER BY x->>'id'),'[]') FROM jsonb_array_elements(d->'work') x),
 'entries',(SELECT coalesce(jsonb_agg(x ORDER BY x->>'id'),'[]') FROM jsonb_array_elements(d->'entries') x),
 'releases',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'title',r.title,'body',r.body,'kind',r.kind,'work_id',r.work_id,'date',r.release_date) ORDER BY r.id),'[]')
   FROM (SELECT * FROM calibugan_portal.releases WHERE scope=s AND author_id=u AND case_id=cid AND revoked_at IS NULL ORDER BY id LIMIT 201) r),
 'links',(SELECT coalesce(jsonb_agg(jsonb_build_object('workId',work_id,'type',kind,'id',target) ORDER BY work_id,kind,target),'[]') FROM calibugan_portal.matter_links WHERE scope=s AND owner_id=u AND case_id=cid)) INTO v;
 RETURN jsonb_build_object('detail',d,'links',v->'links','releases',v->'releases',
 'incomplete',(SELECT count(*) FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u AND case_id=cid)>jsonb_array_length(d->'files')
 OR (d->>'work_count')::int>jsonb_array_length(d->'work') OR (d->>'entry_count')::int>jsonb_array_length(d->'entries') OR jsonb_array_length(v->'releases')>200,
 'frame',encode(sha256(convert_to(v::text,'UTF8')),'hex'),
 'fileHashes',(SELECT coalesce(jsonb_object_agg(id,coalesce(content_sha256,encode(sha256(content),'hex'))),'{}') FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u AND case_id=cid AND calibugan_portal.document_available(id)),
 'cleanFiles',(SELECT coalesce(jsonb_agg(id),'[]') FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u AND case_id=cid AND calibugan_portal.document_scan_current(id) AND calibugan_portal.document_available(id)));
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.review_frame(text,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION calibugan_portal.review_target(s text,cid uuid,k text,t uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT CASE WHEN k='brief' THEN t=cid
 WHEN k IN ('note','draft') THEN EXISTS(SELECT 1 FROM calibugan_portal.office_entries WHERE scope=s AND case_id=cid AND owner_id=auth.uid() AND id=t AND kind=k)
 WHEN k='task' AND EXISTS(SELECT 1 FROM calibugan_portal.team_tasks WHERE scope=s AND owner_id=auth.uid() AND case_id=cid AND id=t AND state<>'closed') THEN true
 WHEN k IN ('date','task') THEN EXISTS(SELECT 1 FROM calibugan_portal.office_work WHERE scope=s AND case_id=cid AND owner_id=auth.uid() AND id=t AND (kind='task')=(k='task'))
 WHEN k='release' THEN EXISTS(SELECT 1 FROM calibugan_portal.releases WHERE scope=s AND case_id=cid AND author_id=auth.uid() AND id=t AND revoked_at IS NULL)
 ELSE false END
$$;
REVOKE ALL ON FUNCTION calibugan_portal.review_target(text,uuid,text,uuid) FROM PUBLIC,anon,authenticated;

-- A subsequent decision can supersede a dated or non-dated record. Only a
-- current decision can lead to a client release. This predicate is evaluated
-- again inside the write transaction, independent of the button's visibility.
CREATE OR REPLACE FUNCTION calibugan_portal.review_release_current(s text,cid uuid,eid uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT EXISTS(
  SELECT 1 FROM calibugan_portal.matter_changes a
   JOIN calibugan_portal.office_cases c ON c.id=a.case_id AND c.scope=a.scope AND c.owner_id=a.owner_id
   JOIN calibugan_portal.office_files f ON f.id=a.file_id AND f.case_id=a.case_id AND f.owner_id=a.owner_id AND f.scope=a.scope
  WHERE a.id=eid AND a.scope=s AND a.owner_id=auth.uid() AND a.case_id=cid
    AND c.stage='engaged' AND a.status IN ('accepted','corrected')
    AND NOT EXISTS(SELECT 1 FROM calibugan_portal.matter_changes n WHERE n.supersedes=a.id AND n.status IN ('accepted','corrected'))
    AND ((a.work_id IS NULL AND c.summary=a.accepted_summary AND c.updated_at<=a.decided_at)
      OR EXISTS(SELECT 1 FROM calibugan_portal.office_work w WHERE w.id=a.work_id AND w.case_id=cid AND w.scope=s AND w.owner_id=a.owner_id
           AND w.state='confirmed' AND w.due=a.accepted_date AND w.updated_at<=a.decided_at))
    AND calibugan_portal.document_available(f.id) AND coalesce(f.content_sha256,encode(sha256(f.content),'hex'))=a.file_hash
 )
$$;
REVOKE ALL ON FUNCTION calibugan_portal.review_release_current(text,uuid,uuid) FROM PUBLIC,anon,authenticated;

-- Direct SQL callers have the same quote and scope checks as the application.
-- Match only the specific quoted record fields, never the wider JSON envelope.
CREATE OR REPLACE FUNCTION calibugan_portal.review_quotes(v jsonb,k text,t uuid) RETURNS SETOF text
 LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT r->>field.key FROM jsonb_array_elements(CASE WHEN k='brief' THEN v->'detail'->'cases'
        WHEN k IN ('draft','note') THEN v->'detail'->'entries' WHEN k='release' THEN v->'releases'
        ELSE v->'detail'->'work' END) r
   CROSS JOIN LATERAL unnest(CASE WHEN k='brief' THEN ARRAY['summary']
        WHEN k IN ('draft','note') THEN ARRAY['title','body'] WHEN k='release' THEN ARRAY['title','body','date']
        ELSE ARRAY['label','source','due'] END) WITH ORDINALITY AS field(key,ordering)
  WHERE r->>'id'=t::text AND r->>field.key ~ '[^[:space:]]' ORDER BY field.ordering
$$;
REVOKE ALL ON FUNCTION calibugan_portal.review_quotes(jsonb,text,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION calibugan_portal.review_command(s text,op text,b jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); cid uuid; rid uuid; eid uuid; fid uuid; wid uuid; item jsonb; v jsonb; packet jsonb;
 c calibugan_portal.office_cases%ROWTYPE; w calibugan_portal.office_work%ROWTYPE;
 e calibugan_portal.matter_changes%ROWTYPE; f calibugan_portal.matter_findings%ROWTYPE;
 logrow calibugan_portal.matter_log%ROWTYPE;
 parent_id uuid; previous calibugan_portal.matter_changes%ROWTYPE; channel text; received date; origin_version text;
 pair jsonb; finding_reason text; connection_value text; quoted text; evidence text; client_name text;
 why text; h text; sig text; result jsonb; summary_value text; status_value text; decision_date date; tid uuid; replacement_id uuid;
BEGIN
 IF NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.mfa() THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR octet_length(b::text)>250000 THEN RAISE EXCEPTION 'Invalid payload' USING ERRCODE='22023'; END IF;
 IF op='queue' THEN
  RETURN jsonb_build_object('asOf',statement_timestamp(),
    'items',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.due NULLS LAST,q.created_at,q.id),'[]') FROM
    (SELECT a.id,a.case_id,m.title,m.file_ref,a.status,a.created_at,a.prior_date,a.proposed_date,
      CASE WHEN a.status='pending' THEN a.deferrals->-1->>'at' END AS deferred_at,
      CASE WHEN a.status='pending' THEN a.deferrals->-1->>'reason' END AS deferred_reason,
      least(a.prior_date,a.proposed_date) AS due,a.locator,substring(a.passage,1,180) AS passage,
      (SELECT count(*) FROM calibugan_portal.matter_findings z WHERE z.change_id=a.id AND z.resolved_at IS NULL) AS remaining
    FROM calibugan_portal.matter_changes a JOIN calibugan_portal.office_cases m ON m.id=a.case_id
    WHERE a.scope=s AND a.owner_id=u AND (a.status='pending' OR EXISTS(SELECT 1 FROM calibugan_portal.matter_findings z WHERE z.change_id=a.id AND z.resolved_at IS NULL))
    ORDER BY least(a.prior_date,a.proposed_date) NULLS LAST,a.created_at,a.id LIMIT 201)q),
    'measures',(SELECT jsonb_build_object('received',count(*),'approved',count(*) FILTER(WHERE status IN ('accepted','corrected')),
    'corrected',count(*) FILTER(WHERE status='corrected'),'rejected',count(*) FILTER(WHERE status='rejected'),
    'days',count(DISTINCT (created_at AT TIME ZONE 'Asia/Manila')::date),
    'medianMinutes',round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (decided_at-created_at))/60)
       FILTER(WHERE status IN ('accepted','corrected')))::numeric,1)) FROM calibugan_portal.matter_changes WHERE scope=s AND owner_id=u));
 END IF;
 cid:=(b->>'caseId')::uuid;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND owner_id=u FOR UPDATE;
 IF NOT FOUND OR NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 IF op='detail' THEN
   v:=calibugan_portal.review_frame(s,cid);
   RETURN v||jsonb_build_object('ownerId',u,
    'recipient',(SELECT jsonb_build_object('id',m.user_id,'name',m.display_name) FROM calibugan_portal.memberships m
         WHERE m.scope=s AND m.user_id=c.recipient_id AND calibugan_portal.can_receive(s,m.user_id)),
    'changes',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC,a.id),'[]') FROM
    (SELECT x.*,calibugan_portal.review_release_current(s,cid,x.id) AS release_current,
        (SELECT n.id FROM calibugan_portal.matter_changes n WHERE n.supersedes=x.id AND n.scope=s AND n.owner_id=u
         AND n.case_id=cid AND n.status IN ('accepted','corrected')) AS superseded_by
     FROM calibugan_portal.matter_changes x WHERE x.case_id=cid AND x.owner_id=u AND x.scope=s
     ORDER BY (x.id=(b->>'focus')::uuid) DESC,(x.status='pending' OR EXISTS(SELECT 1 FROM calibugan_portal.matter_findings z WHERE z.change_id=x.id AND z.resolved_at IS NULL)) DESC,x.created_at DESC,x.id LIMIT 100)a),
    'changeCount',(SELECT count(*) FROM calibugan_portal.matter_changes WHERE scope=s AND owner_id=u AND case_id=cid),
    'findings',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.change_id,a.kind,a.id),'[]') FROM
     (SELECT * FROM calibugan_portal.matter_findings WHERE scope=s AND owner_id=u AND case_id=cid ORDER BY (change_id=(b->>'focus')::uuid) DESC,resolved_at DESC NULLS FIRST,id LIMIT 501)a));
 END IF;
 IF c.stage<>'engaged' OR b->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Explicit confirmation required' USING ERRCODE='42501'; END IF;
 rid:=(b->>'requestId')::uuid;
 IF rid IS NULL THEN RAISE EXCEPTION 'Missing request' USING ERRCODE='22023'; END IF;
 IF op='assist.reserve' THEN
   -- A reservation is never replayed as success, even after interruption.
   -- Serialise the deployment-wide allowance across workers and different matters.
   IF s<>'review' OR coalesce(b->>'fingerprint','') !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
   PERFORM pg_advisory_xact_lock(17420603,8142);
   v:=calibugan_portal.review_frame(s,cid);
   fid:=(b->>'fileId')::uuid;
   IF b->>'frame' IS DISTINCT FROM v->>'frame' OR (v->>'incomplete')::boolean
      OR fid IS NULL OR b->>'fileHash' IS NULL OR v->'fileHashes'->>(fid::text) IS DISTINCT FROM b->>'fileHash'
      OR NOT (v->'cleanFiles' ? fid::text) THEN RAISE EXCEPTION 'Review changed' USING ERRCODE='40001'; END IF;
   DELETE FROM calibugan_portal.assistance_requests WHERE requested_at<clock_timestamp()-interval '48 hours';
   IF EXISTS (SELECT 1 FROM calibugan_portal.assistance_requests WHERE owner_id=u AND
        (request_id=rid OR (fingerprint=b->>'fingerprint' AND requested_at>clock_timestamp()-interval '60 seconds')))
     OR (SELECT count(*) FROM calibugan_portal.assistance_requests WHERE owner_id=u AND requested_at>clock_timestamp()-interval '1 hour')>=4
     OR (SELECT count(*) FROM calibugan_portal.assistance_requests WHERE requested_at>clock_timestamp()-interval '24 hours')>=20
     THEN RETURN jsonb_build_object('reserved',false); END IF;
   INSERT INTO calibugan_portal.assistance_requests(owner_id,request_id,fingerprint) VALUES(u,rid,b->>'fingerprint');
   RETURN jsonb_build_object('reserved',true);
 END IF;
 sig:=encode(sha256(convert_to(jsonb_build_array(op,b)::text,'UTF8')),'hex');
 SELECT * INTO logrow FROM calibugan_portal.matter_log WHERE scope=s AND owner_id=u AND request_id=rid;
 IF FOUND THEN
  IF sig<>logrow.fingerprint THEN RAISE EXCEPTION 'Request conflict' USING ERRCODE='23505'; END IF;
  RETURN logrow.result;
 END IF;
 IF (nullif(b->>'newDate','') IS NOT NULL AND b->>'newDate' !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$')
 OR (nullif(b->>'due','') IS NOT NULL AND b->>'due' !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$') THEN RAISE EXCEPTION 'Use an explicit date' USING ERRCODE='22023'; END IF;
 why:=btrim(b->>'reason');
 IF op IN ('link','unlink') THEN
   wid:=(b->>'workId')::uuid;
   IF NOT EXISTS(SELECT 1 FROM calibugan_portal.office_work WHERE scope=s AND owner_id=u AND case_id=cid AND id=wid AND kind<>'task')
     OR (op='link' AND NOT coalesce(calibugan_portal.review_target(s,cid,b->>'type',(b->>'target')::uuid),false))
     OR wid=(b->>'target')::uuid THEN RAISE EXCEPTION 'Invalid dependency' USING ERRCODE='42501'; END IF;
   IF op='link' THEN INSERT INTO calibugan_portal.matter_links VALUES(s,u,cid,wid,b->>'type',(b->>'target')::uuid) ON CONFLICT DO NOTHING;
   ELSE DELETE FROM calibugan_portal.matter_links WHERE scope=s AND owner_id=u AND case_id=cid AND work_id=wid AND kind=b->>'type' AND target=(b->>'target')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Link unavailable' USING ERRCODE='40001'; END IF;
   END IF;
   result:=jsonb_build_object('id',wid,'action',op,'target',b->>'target','kind',b->>'type');
 ELSIF op='propose' THEN
   v:=calibugan_portal.review_frame(s,cid);
   IF b->>'frame' IS DISTINCT FROM v->>'frame' OR (v->>'incomplete')::boolean THEN RAISE EXCEPTION 'Incomplete or changed matter' USING ERRCODE='40001'; END IF;
   fid:=(b->>'fileId')::uuid; wid:=(b->>'workId')::uuid;
   SELECT coalesce(content_sha256,encode(sha256(content),'hex')) INTO h FROM calibugan_portal.office_files
     WHERE scope=s AND owner_id=u AND case_id=cid AND id=fid AND calibugan_portal.document_available(id);
   IF h IS NULL OR h IS DISTINCT FROM b->>'fileHash' THEN RAISE EXCEPTION 'Source unavailable' USING ERRCODE='42501'; END IF;
   IF wid IS NOT NULL THEN
     SELECT * INTO w FROM calibugan_portal.office_work WHERE id=wid AND scope=s AND owner_id=u AND case_id=cid AND kind<>'task' AND state IN ('proposed','confirmed') FOR UPDATE;
     IF NOT FOUND OR nullif(b->>'newDate','') IS NULL OR w.due=(b->>'newDate')::date THEN RAISE EXCEPTION 'Invalid date revision' USING ERRCODE='22023'; END IF;
   ELSIF nullif(b->>'newDate','') IS NOT NULL THEN RAISE EXCEPTION 'Identify changed date' USING ERRCODE='22023'; END IF;
   IF jsonb_typeof(b->'impacts') IS DISTINCT FROM 'array' OR jsonb_array_length(b->'impacts')>100 THEN RAISE EXCEPTION 'Invalid impacts' USING ERRCODE='22023'; END IF;
   channel:=coalesce(b->>'sourceChannel','upload');
   origin_version:=nullif(btrim(b->>'sourceVersion'),'');
   IF channel NOT IN ('upload','email','hand','other') OR length(origin_version)>120 OR origin_version ~ '[[:cntrl:]]'
      OR (nullif(b->>'receivedOn','') IS NOT NULL AND b->>'receivedOn' !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$')
      OR jsonb_typeof(b->'passage') IS DISTINCT FROM 'string' OR jsonb_typeof(b->'locator') IS DISTINCT FROM 'string'
      OR jsonb_typeof(b->'summary') IS DISTINCT FROM 'string' OR b->>'passage' !~ '[^[:space:]]'
      OR b->>'locator' !~ '[^[:space:]]' OR b->>'summary' !~ '[^[:space:]]'
      THEN RAISE EXCEPTION 'Check source information' USING ERRCODE='22023'; END IF;
   received:=nullif(b->>'receivedOn','')::date;
   IF received>(statement_timestamp() AT TIME ZONE 'Asia/Manila')::date THEN RAISE EXCEPTION 'Receipt cannot be in the future' USING ERRCODE='22023'; END IF;
   parent_id:=(b->>'supersedes')::uuid;
   IF parent_id IS NOT NULL THEN
     SELECT * INTO previous FROM calibugan_portal.matter_changes x WHERE x.id=parent_id AND x.scope=s AND x.owner_id=u AND x.case_id=cid
       AND x.status IN ('accepted','corrected') FOR UPDATE;
     IF NOT FOUND OR previous.work_id IS DISTINCT FROM wid
       OR (wid IS NOT NULL AND (previous.accepted_date IS DISTINCT FROM w.due OR w.updated_at>previous.decided_at))
       OR EXISTS(SELECT 1 FROM calibugan_portal.matter_changes n WHERE n.supersedes=parent_id AND n.status IN ('accepted','corrected'))
       THEN RAISE EXCEPTION 'Select the current decision for the same subject' USING ERRCODE='40001'; END IF;
   ELSIF wid IS NOT NULL THEN
     -- A later setting on the very same confirmed docket has an objective
     -- predecessor. Never guess a predecessor from words or a date alone.
     SELECT x.id INTO parent_id FROM calibugan_portal.matter_changes x WHERE x.scope=s AND x.owner_id=u AND x.case_id=cid
       AND x.status IN ('accepted','corrected') AND x.work_id=wid AND x.accepted_date=w.due AND x.decided_at>=w.updated_at
       AND NOT EXISTS(SELECT 1 FROM calibugan_portal.matter_changes n WHERE n.supersedes=x.id AND n.status IN ('accepted','corrected'))
       ORDER BY x.decided_at DESC,x.id LIMIT 1;
   END IF;
   INSERT INTO calibugan_portal.matter_changes(id,scope,owner_id,case_id,file_id,file_hash,locator,passage,uncertainty,work_id,prior_date,proposed_date,previous_summary,proposed_summary,prior_source,frame,source_channel,received_on,source_version,supersedes)
   VALUES(rid,s,u,cid,fid,h,btrim(b->>'locator'),btrim(b->>'passage'),coalesce(b->>'uncertainty',''),wid,w.due,nullif(b->>'newDate','')::date,c.summary,btrim(b->>'summary'),w.source,v->>'frame',channel,received,origin_version,parent_id);
   FOR item IN SELECT * FROM jsonb_array_elements(b->'impacts') LOOP
     IF NOT coalesce(calibugan_portal.review_target(s,cid,item->>'type',(item->>'id')::uuid),false)
      THEN RAISE EXCEPTION 'Invalid target' USING ERRCODE='42501'; END IF;
     connection_value:=item->>'connection';
     quoted:=coalesce(item->>'source','');
     evidence:=item->>'excerpt';
     IF connection_value='explicit' AND NOT (
         (wid IS NOT NULL AND item->>'type'='date' AND item->>'id'=wid::text)
         OR EXISTS(SELECT 1 FROM calibugan_portal.matter_links l WHERE l.scope=s AND l.owner_id=u AND l.case_id=cid
               AND l.work_id=wid AND l.kind=item->>'type' AND l.target=(item->>'id')::uuid)
         OR (item->>'type'='release' AND EXISTS(SELECT 1 FROM calibugan_portal.releases r WHERE r.id=(item->>'id')::uuid
               AND r.scope=s AND r.case_id=cid AND r.author_id=u AND r.work_id=wid AND r.revoked_at IS NULL))
       ) THEN RAISE EXCEPTION 'Dependency is not explicitly linked' USING ERRCODE='22023'; END IF;
     IF connection_value IS NULL OR connection_value NOT IN ('explicit','inferred','uncertain')
        OR jsonb_typeof(item->'excerpt') IS DISTINCT FROM 'string' OR length(evidence)>800
        OR jsonb_typeof(item->'label') IS DISTINCT FROM 'string' OR jsonb_typeof(item->'reason') IS DISTINCT FROM 'string'
        OR item->>'label' !~ '[^[:space:]]' OR item->>'reason' !~ '[^[:space:]]'
        OR jsonb_typeof(item->'source') IS DISTINCT FROM 'string'
        OR length(quoted)>360 OR strpos(btrim(b->>'passage'),quoted)=0
        OR quoted !~ '[^[:space:]]' OR evidence !~ '[^[:space:]]'
        OR NOT EXISTS(SELECT FROM calibugan_portal.review_quotes(v,item->>'type',(item->>'id')::uuid) q WHERE strpos(q,evidence)>0)
        THEN RAISE EXCEPTION 'Recheck the quoted evidence' USING ERRCODE='22023'; END IF;
     finding_reason:=left(item->>'reason',600);
     IF item ? 'pairs' THEN
       IF s<>'review' OR NOT (v->'cleanFiles' ? fid::text) OR jsonb_typeof(item->'pairs') IS DISTINCT FROM 'array'
         OR jsonb_array_length(item->'pairs') NOT BETWEEN 1 AND 8
         THEN RAISE EXCEPTION 'Comparison unavailable' USING ERRCODE='42501'; END IF;
       FOR pair IN SELECT * FROM jsonb_array_elements(item->'pairs') LOOP
         IF jsonb_typeof(pair->'source') IS DISTINCT FROM 'string' OR jsonb_typeof(pair->'excerpt') IS DISTINCT FROM 'string'
           OR jsonb_typeof(pair->'note') IS DISTINCT FROM 'string' OR length(pair->>'note') NOT BETWEEN 1 AND 600
           OR length(btrim(pair->>'source')) NOT BETWEEN 8 AND 300 OR length(btrim(pair->>'excerpt')) NOT BETWEEN 8 AND 300
           OR strpos(btrim(b->>'passage'),pair->>'source')=0
           OR NOT EXISTS(SELECT FROM calibugan_portal.review_quotes(v,item->>'type',(item->>'id')::uuid) q WHERE strpos(q,pair->>'excerpt')>0)
           THEN RAISE EXCEPTION 'Check supporting passages' USING ERRCODE='22023'; END IF;
         finding_reason:=concat(finding_reason,chr(10),'Selected comparison · ',pair->>'note',
           chr(10),'Order · “',pair->>'source','”',chr(10),'Record · “',pair->>'excerpt','”');
       END LOOP;
     END IF;
     INSERT INTO calibugan_portal.matter_findings(scope,owner_id,case_id,change_id,kind,target,label,excerpt,reason,connection,source)
       VALUES(s,u,cid,rid,item->>'type',(item->>'id')::uuid,left(item->>'label',200),evidence,finding_reason,connection_value,quoted)
       ON CONFLICT DO NOTHING;
   END LOOP;
   -- Stored dependencies are authoritative even if a stale browser omits a flag.
   INSERT INTO calibugan_portal.matter_findings(scope,owner_id,case_id,change_id,kind,target,label,excerpt,reason,connection,source)
   SELECT s,u,cid,rid,l.kind,l.target,'Linked '||l.kind,
      (SELECT left(q,220) FROM calibugan_portal.review_quotes(v,l.kind,l.target) q LIMIT 1),
      'Explicitly linked to this docket date.','explicit',left(btrim(b->>'passage'),360)
   FROM calibugan_portal.matter_links l
    WHERE l.scope=s AND l.owner_id=u AND l.case_id=cid AND l.work_id=wid AND calibugan_portal.review_target(s,cid,l.kind,l.target) ON CONFLICT DO NOTHING;
   -- Surface a linked client update even if its exact text has no lexical
   -- overlap with the new evidence, including where original wording changed.
   IF parent_id IS NOT NULL AND wid IS NULL THEN
     INSERT INTO calibugan_portal.matter_findings(scope,owner_id,case_id,change_id,kind,target,label,excerpt,reason,connection,source)
      SELECT s,u,cid,rid,'release',r.id,r.title,left(r.body,220),
          'This client update was released from the decision being replaced. Approval withdraws it.','explicit',left(btrim(b->>'passage'),360)
       FROM calibugan_portal.matter_log l JOIN calibugan_portal.releases r ON r.id::text=l.result->>'id'
       WHERE l.owner_id=u AND l.scope=s AND l.case_id=cid AND l.command='publish'
        AND l.result->>'changeId'=parent_id::text AND r.scope=s AND r.author_id=u AND r.case_id=cid
        AND r.kind='update' AND r.revoked_at IS NULL
       ON CONFLICT(change_id,kind,target) DO UPDATE SET connection='explicit',reason=concat(excluded.reason,chr(10),matter_findings.reason);
   END IF;
   IF (SELECT count(*) FROM calibugan_portal.matter_findings WHERE change_id=rid)>100
      THEN RAISE EXCEPTION 'Too many affected items for this review' USING ERRCODE='22023'; END IF;
   result:=jsonb_build_object('id',rid,'status','pending');
 ELSIF op='publish' THEN
   SELECT * INTO e FROM calibugan_portal.matter_changes WHERE id=(b->>'changeId')::uuid AND scope=s AND owner_id=u AND case_id=cid FOR UPDATE;
   IF NOT FOUND OR NOT calibugan_portal.review_release_current(s,cid,e.id)
      OR to_char(e.accepted_date,'YYYY-MM-DD') IS DISTINCT FROM b->>'expectedDate'
      OR c.recipient_id IS NULL OR c.recipient_id IS DISTINCT FROM (b->>'recipient')::uuid
      THEN RAISE EXCEPTION 'Recheck decision and recipient' USING ERRCODE='40001'; END IF;
   SELECT display_name INTO client_name FROM calibugan_portal.memberships WHERE scope=s AND user_id=c.recipient_id AND active FOR SHARE;
   IF NOT FOUND OR client_name IS NULL OR client_name IS DISTINCT FROM b->>'recipientName'
      OR c.title IS DISTINCT FROM b->>'matterTitle'
      THEN RAISE EXCEPTION 'Recheck recipient' USING ERRCODE='40001'; END IF;
   IF jsonb_typeof(b->'body') IS DISTINCT FROM 'string' OR b->>'body' !~ '[^[:space:]]'
      OR coalesce(length(btrim(b->>'body')),0) NOT BETWEEN 1 AND 1500 THEN RAISE EXCEPTION 'Check release text' USING ERRCODE='22023'; END IF;
   tid:=calibugan_portal.publish_checked(s,c.recipient_id,CASE WHEN e.accepted_date IS NULL THEN 'update' ELSE 'milestone' END,
     c.title,CASE WHEN e.accepted_date IS NULL THEN 'Matter update' ELSE 'Confirmed date' END,btrim(b->>'body'),NULL,NULL,NULL,true,cid,e.work_id,rid);
   result:=jsonb_build_object('id',tid,'changeId',e.id);
 ELSIF op IN ('decide','resolve') THEN
   eid:=(b->>'changeId')::uuid;
   SELECT * INTO e FROM calibugan_portal.matter_changes WHERE scope=s AND owner_id=u AND case_id=cid AND id=eid FOR UPDATE;
   IF NOT FOUND OR e.version IS DISTINCT FROM (b->>'version')::int THEN RAISE EXCEPTION 'Decision changed' USING ERRCODE='40001'; END IF;
   IF why IS NULL OR jsonb_typeof(b->'reason') IS DISTINCT FROM 'string' OR why !~ '[^[:space:]]' OR length(why) NOT BETWEEN 1 AND 1500 THEN RAISE EXCEPTION 'Reason required' USING ERRCODE='22023'; END IF;
   IF op='decide' THEN
     IF e.status<>'pending' THEN RAISE EXCEPTION 'Decision recorded' USING ERRCODE='40001'; END IF;
     IF b->>'decision'='defer' THEN
       -- A pause is a versioned decision, not a disposition. Keep it in the
       -- pending queue and retain the original frame for later approval.
       status_value:='deferred';
       UPDATE calibugan_portal.matter_changes SET version=version+1,
         deferrals=deferrals||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'reason',why)) WHERE id=eid;
     ELSIF b->>'decision'='reject' THEN
       status_value:='rejected';
       UPDATE calibugan_portal.matter_findings SET resolution='Proposal rejected',resolved_at=clock_timestamp() WHERE change_id=eid;
     ELSIF b->>'decision'='approve' THEN
       v:=calibugan_portal.review_frame(s,cid);
       IF e.frame IS DISTINCT FROM v->>'frame' OR (v->>'incomplete')::boolean THEN RAISE EXCEPTION 'Source records changed' USING ERRCODE='40001'; END IF;
       IF NOT calibugan_portal.document_available(e.file_id) OR NOT EXISTS(SELECT 1 FROM calibugan_portal.office_files WHERE id=e.file_id AND case_id=cid AND owner_id=u AND scope=s
         AND coalesce(content_sha256,encode(sha256(content),'hex'))=e.file_hash) THEN RAISE EXCEPTION 'Source unavailable' USING ERRCODE='42501'; END IF;
       IF e.supersedes IS NOT NULL AND EXISTS(SELECT 1 FROM calibugan_portal.matter_changes n
         WHERE n.supersedes=e.supersedes AND n.status IN ('accepted','corrected'))
         THEN RAISE EXCEPTION 'Decision already superseded' USING ERRCODE='40001'; END IF;
       IF calibugan_portal.team_grant_for(s,cid,u,(b->>'assignee')::uuid) IS DISTINCT FROM (b->>'grantId')::uuid
         THEN RAISE EXCEPTION 'Delegation changed' USING ERRCODE='40001'; END IF;
       summary_value:=btrim(b->>'summary'); decision_date:=nullif(b->>'newDate','')::date;
       IF jsonb_typeof(b->'summary') IS DISTINCT FROM 'string' OR summary_value !~ '[^[:space:]]'
         OR jsonb_typeof(b->'task') IS DISTINCT FROM 'string' OR b->>'task' !~ '[^[:space:]]'
         OR length(summary_value) NOT BETWEEN 1 AND 4000 OR (e.work_id IS NULL)<>(decision_date IS NULL) OR decision_date=e.prior_date OR (decision_date IS NOT NULL AND decision_date NOT BETWEEN date '0001-01-01' AND date '9999-12-31')
        THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
       status_value:=CASE WHEN summary_value<>e.proposed_summary OR decision_date IS DISTINCT FROM e.proposed_date THEN 'corrected' ELSE 'accepted' END;
       IF e.work_id IS NOT NULL THEN
         SELECT * INTO STRICT w FROM calibugan_portal.office_work WHERE id=e.work_id AND owner_id=u AND case_id=cid AND scope=s FOR UPDATE;
         PERFORM calibugan_portal.office_change(s,'work.revise',jsonb_build_object('caseId',cid,'id',w.id,'expected',w.state,'due',decision_date,'source',left(e.locator||' · '||e.passage,1000)));
         PERFORM calibugan_portal.office_change(s,'work.transition',jsonb_build_object('caseId',cid,'id',w.id,'expected','proposed','state','confirmed','reason',why));
       END IF;
       -- A superseded free-text release is withdrawn only when it is tied to
       -- the specific prior decision through its immutable publication receipt.
       -- A coincidental word match must never withdraw a separate client record.
       IF e.supersedes IS NOT NULL AND e.work_id IS NULL THEN
         UPDATE calibugan_portal.releases r SET revoked_at=clock_timestamp()
          FROM calibugan_portal.matter_log l WHERE l.scope=s AND l.owner_id=u AND l.case_id=cid
           AND l.command='publish' AND l.result->>'changeId'=e.supersedes::text AND l.result->>'id'=r.id::text
           AND r.scope=s AND r.author_id=u AND r.case_id=cid AND r.kind='update' AND r.revoked_at IS NULL;
         UPDATE calibugan_portal.matter_findings a SET resolved_at=clock_timestamp(),resolution='Linked update withdrawn by counsel'
          WHERE a.change_id=eid AND a.kind='release' AND EXISTS(
           SELECT 1 FROM calibugan_portal.matter_log l WHERE l.scope=s AND l.owner_id=u AND l.case_id=cid
            AND l.command='publish' AND l.result->>'changeId'=e.supersedes::text AND l.result->>'id'=a.target::text);
       END IF;
       UPDATE calibugan_portal.office_cases SET summary=summary_value,updated_at=clock_timestamp() WHERE id=cid;
       tid:=calibugan_portal.assign_review_task(s,cid,u,(b->>'assignee')::uuid,rid,btrim(b->>'task'),nullif(b->>'due','')::date);
       UPDATE calibugan_portal.matter_findings SET resolved_at=clock_timestamp(),resolution='Docket date replaced or linked date release withdrawn by counsel'
       WHERE change_id=eid AND ((kind='date' AND target=e.work_id) OR (kind='release' AND EXISTS(SELECT 1 FROM calibugan_portal.releases r WHERE r.id=target AND r.work_id=e.work_id AND r.revoked_at IS NOT NULL)));
     ELSE RAISE EXCEPTION 'Choose a decision' USING ERRCODE='22023'; END IF;
     IF status_value<>'deferred' THEN
       UPDATE calibugan_portal.matter_changes SET status=status_value,accepted_date=decision_date,accepted_summary=summary_value,
          task_id=tid,decided_at=clock_timestamp(),version=version+1,rationale=why WHERE id=eid;
     END IF;
     result:=jsonb_build_object('id',eid,'status',status_value,'taskId',tid);
   ELSE
     IF e.status NOT IN ('accepted','corrected') THEN RAISE EXCEPTION 'Review first' USING ERRCODE='40001'; END IF;
     SELECT * INTO f FROM calibugan_portal.matter_findings WHERE change_id=eid AND id=(b->>'findingId')::uuid AND resolved_at IS NULL FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Already resolved' USING ERRCODE='40001'; END IF;
     IF nullif(btrim(b->>'replacement'),'') IS NOT NULL THEN
       IF EXISTS(SELECT 1 FROM calibugan_portal.matter_changes n WHERE n.supersedes=eid AND n.status IN ('accepted','corrected'))
         OR NOT calibugan_portal.document_available(e.file_id)
         OR NOT EXISTS(SELECT FROM calibugan_portal.office_files a WHERE a.id=e.file_id AND a.owner_id=u AND a.case_id=cid AND a.scope=s
           AND coalesce(a.content_sha256,encode(sha256(a.content),'hex'))=e.file_hash)
         THEN RAISE EXCEPTION 'Recheck the current decision and original' USING ERRCODE='40001'; END IF;
       IF f.kind NOT IN ('note','draft') THEN RAISE EXCEPTION 'Unsupported replacement' USING ERRCODE='22023'; END IF;
       replacement_id:=rid;
       PERFORM calibugan_portal.office_change(s,'entry.add',jsonb_build_object('caseId',cid,'id',rid,'kind',f.kind,'title',left('Revised · '||f.label,160),'body',btrim(b->>'replacement')));
       INSERT INTO calibugan_portal.matter_links SELECT scope,owner_id,case_id,work_id,kind,rid FROM calibugan_portal.matter_links WHERE scope=s AND owner_id=u AND case_id=cid AND kind=f.kind AND target=f.target;
     END IF;
     UPDATE calibugan_portal.matter_findings SET resolved_at=clock_timestamp(),resolution=why,replacement=replacement_id WHERE id=f.id;
     UPDATE calibugan_portal.matter_changes SET version=version+1 WHERE id=eid;
     result:=jsonb_build_object('id',eid,'findingId',f.id,'replacement',replacement_id,'resolution',why);
   END IF;
 ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
 INSERT INTO calibugan_portal.matter_log(scope,owner_id,case_id,request_id,command,fingerprint,result) VALUES(s,u,cid,rid,op,sig,result);
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason) VALUES(s,u,cid,CASE WHEN status_value='deferred' THEN 'review.defer' ELSE 'review.'||op END,coalesce(why,result->>'status',op));
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_review(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.review_command(s,op,b) $$;
REVOKE ALL ON FUNCTION public.calibugan_portal_review(text,text,jsonb),calibugan_portal.review_command(text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_review(text,text,jsonb),calibugan_portal.review_command(text,text,jsonb) TO authenticated;
-- Closing would otherwise strand decisions and delegated work in a read-only matter.
CREATE OR REPLACE FUNCTION calibugan_portal.guard_review_closure() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF OLD.stage='engaged' AND NEW.stage='closed' AND (
  EXISTS(SELECT 1 FROM calibugan_portal.matter_changes WHERE case_id=OLD.id AND status='pending') OR
  EXISTS(SELECT 1 FROM calibugan_portal.matter_findings WHERE case_id=OLD.id AND resolved_at IS NULL) OR
  EXISTS(SELECT 1 FROM calibugan_portal.team_tasks WHERE case_id=OLD.id AND state<>'closed'))
 THEN RAISE EXCEPTION 'Outstanding work' USING ERRCODE='PRV01'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.guard_review_closure() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE TRIGGER guard_review_closure BEFORE UPDATE OF stage ON calibugan_portal.office_cases
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.guard_review_closure();
COMMIT;
