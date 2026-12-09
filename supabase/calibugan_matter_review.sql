-- Apply after the private document, MFA and matter team migrations.
BEGIN;
CREATE TABLE calibugan_portal.matter_changes (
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
CREATE UNIQUE INDEX matter_no_duplicate ON calibugan_portal.matter_changes
(scope,owner_id,case_id,file_hash,lower(btrim(locator)),coalesce(work_id::text,'')) WHERE status <> 'rejected';
CREATE TABLE calibugan_portal.matter_findings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 change_id uuid NOT NULL REFERENCES calibugan_portal.matter_changes(id), kind text NOT NULL, target uuid NOT NULL,
 label text NOT NULL, excerpt text NOT NULL, reason text NOT NULL,
 resolution text, resolved_at timestamptz, replacement uuid, UNIQUE(change_id,kind,target),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE TABLE calibugan_portal.matter_links (
 scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL, work_id uuid NOT NULL REFERENCES calibugan_portal.office_work(id),
 kind text NOT NULL, target uuid NOT NULL, PRIMARY KEY(scope,owner_id,case_id,work_id,kind,target),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE TABLE calibugan_portal.matter_log (
 scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL, request_id uuid NOT NULL,
 command text NOT NULL, fingerprint text NOT NULL, result jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(scope,owner_id,request_id), FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
ALTER TABLE calibugan_portal.matter_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.matter_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.matter_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.matter_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.matter_changes,calibugan_portal.matter_findings,calibugan_portal.matter_links,calibugan_portal.matter_log FROM PUBLIC,anon,authenticated;
CREATE INDEX matter_review_inbox ON calibugan_portal.matter_changes(scope,owner_id,status,case_id,created_at);
CREATE INDEX matter_open_findings ON calibugan_portal.matter_findings(scope,owner_id,case_id,change_id) WHERE resolved_at IS NULL;

-- Fingerprint the same source projection used in the UI. Unrelated account activity
-- and time-varying presentation labels cannot invalidate a decision.
CREATE FUNCTION calibugan_portal.review_frame(s text,cid uuid) RETURNS jsonb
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
 'work',(SELECT coalesce(jsonb_agg(x ORDER BY x->>'id'),'[]') FROM jsonb_array_elements(d->'work') x),
 'entries',(SELECT coalesce(jsonb_agg(x ORDER BY x->>'id'),'[]') FROM jsonb_array_elements(d->'entries') x),
 'releases',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'title',r.title,'body',r.body,'kind',r.kind,'work_id',r.work_id,'date',r.release_date) ORDER BY r.id),'[]')
   FROM (SELECT * FROM calibugan_portal.releases WHERE scope=s AND author_id=u AND case_id=cid AND revoked_at IS NULL ORDER BY id LIMIT 201) r),
 'links',(SELECT coalesce(jsonb_agg(jsonb_build_object('workId',work_id,'type',kind,'id',target) ORDER BY work_id,kind,target),'[]') FROM calibugan_portal.matter_links WHERE scope=s AND owner_id=u AND case_id=cid)) INTO v;
 RETURN jsonb_build_object('detail',d,'links',v->'links','releases',v->'releases',
 'incomplete',(d->>'work_count')::int>jsonb_array_length(d->'work') OR (d->>'entry_count')::int>jsonb_array_length(d->'entries') OR jsonb_array_length(v->'releases')>200,
 'frame',encode(sha256(convert_to(v::text,'UTF8')),'hex'),
 'fileHashes',(SELECT coalesce(jsonb_object_agg(id,coalesce(content_sha256,encode(sha256(content),'hex'))),'{}') FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u AND case_id=cid AND calibugan_portal.document_available(id)),
 'cleanFiles',(SELECT coalesce(jsonb_agg(id),'[]') FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u AND case_id=cid AND calibugan_portal.document_scan_current(id) AND calibugan_portal.document_available(id)));
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.review_frame(text,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.review_target(s text,cid uuid,k text,t uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT CASE WHEN k='brief' THEN t=cid
 WHEN k IN ('note','draft') THEN EXISTS(SELECT 1 FROM calibugan_portal.office_entries WHERE scope=s AND case_id=cid AND owner_id=auth.uid() AND id=t AND kind=k)
 WHEN k='task' AND EXISTS(SELECT 1 FROM calibugan_portal.team_tasks WHERE scope=s AND owner_id=auth.uid() AND case_id=cid AND id=t AND state<>'closed') THEN true
 WHEN k IN ('date','task') THEN EXISTS(SELECT 1 FROM calibugan_portal.office_work WHERE scope=s AND case_id=cid AND owner_id=auth.uid() AND id=t AND (kind='task')=(k='task'))
 WHEN k='release' THEN EXISTS(SELECT 1 FROM calibugan_portal.releases WHERE scope=s AND case_id=cid AND author_id=auth.uid() AND id=t AND revoked_at IS NULL)
 ELSE false END
$$;
REVOKE ALL ON FUNCTION calibugan_portal.review_target(text,uuid,text,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.review_command(s text,op text,b jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); cid uuid; rid uuid; eid uuid; fid uuid; wid uuid; item jsonb; v jsonb; packet jsonb;
 c calibugan_portal.office_cases%ROWTYPE; w calibugan_portal.office_work%ROWTYPE;
 e calibugan_portal.matter_changes%ROWTYPE; f calibugan_portal.matter_findings%ROWTYPE;
 logrow calibugan_portal.matter_log%ROWTYPE;
 why text; h text; sig text; result jsonb; summary_value text; status_value text; decision_date date; tid uuid; replacement_id uuid;
BEGIN
 IF NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.mfa() THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR octet_length(b::text)>250000 THEN RAISE EXCEPTION 'Invalid payload' USING ERRCODE='22023'; END IF;
 IF op='queue' THEN
  RETURN jsonb_build_object('asOf',statement_timestamp(),
    'items',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.due NULLS LAST,q.created_at,q.id),'[]') FROM
    (SELECT a.id,a.case_id,m.title,m.file_ref,a.status,a.created_at,a.prior_date,a.proposed_date,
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
   RETURN v||jsonb_build_object('ownerId',u,'changes',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC,a.id),'[]') FROM
    (SELECT * FROM calibugan_portal.matter_changes x WHERE x.case_id=cid AND x.owner_id=u AND x.scope=s
     ORDER BY (x.id=(b->>'focus')::uuid) DESC,(x.status='pending' OR EXISTS(SELECT 1 FROM calibugan_portal.matter_findings z WHERE z.change_id=x.id AND z.resolved_at IS NULL)) DESC,x.created_at DESC,x.id LIMIT 100)a),
    'changeCount',(SELECT count(*) FROM calibugan_portal.matter_changes WHERE scope=s AND owner_id=u AND case_id=cid),
    'findings',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.change_id,a.kind,a.id),'[]') FROM
     (SELECT * FROM calibugan_portal.matter_findings WHERE scope=s AND owner_id=u AND case_id=cid ORDER BY (change_id=(b->>'focus')::uuid) DESC,resolved_at DESC NULLS FIRST,id LIMIT 501)a));
 END IF;
 IF c.stage<>'engaged' OR b->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Explicit confirmation required' USING ERRCODE='42501'; END IF;
 rid:=(b->>'requestId')::uuid;
 IF rid IS NULL THEN RAISE EXCEPTION 'Missing request' USING ERRCODE='22023'; END IF;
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
   INSERT INTO calibugan_portal.matter_changes(id,scope,owner_id,case_id,file_id,file_hash,locator,passage,uncertainty,work_id,prior_date,proposed_date,previous_summary,proposed_summary,prior_source,frame)
   VALUES(rid,s,u,cid,fid,h,btrim(b->>'locator'),btrim(b->>'passage'),coalesce(b->>'uncertainty',''),wid,w.due,nullif(b->>'newDate','')::date,c.summary,btrim(b->>'summary'),w.source,v->>'frame');
   FOR item IN SELECT * FROM jsonb_array_elements(b->'impacts') LOOP
     IF NOT coalesce(calibugan_portal.review_target(s,cid,item->>'type',(item->>'id')::uuid),false)
      THEN RAISE EXCEPTION 'Invalid target' USING ERRCODE='42501'; END IF;
     INSERT INTO calibugan_portal.matter_findings(scope,owner_id,case_id,change_id,kind,target,label,excerpt,reason)
       VALUES(s,u,cid,rid,item->>'type',(item->>'id')::uuid,left(item->>'label',200),left(item->>'excerpt',800),left(item->>'reason',600))
       ON CONFLICT DO NOTHING;
   END LOOP;
   -- Stored dependencies are authoritative even if a stale browser omits a flag.
   INSERT INTO calibugan_portal.matter_findings(scope,owner_id,case_id,change_id,kind,target,label,excerpt,reason)
   SELECT s,u,cid,rid,l.kind,l.target,'Linked '||l.kind,'','Explicitly linked to this docket date.' FROM calibugan_portal.matter_links l
    WHERE l.scope=s AND l.owner_id=u AND l.case_id=cid AND l.work_id=wid AND calibugan_portal.review_target(s,cid,l.kind,l.target) ON CONFLICT DO NOTHING;
   result:=jsonb_build_object('id',rid,'status','pending');
 ELSIF op='publish' THEN
   SELECT * INTO e FROM calibugan_portal.matter_changes WHERE id=(b->>'changeId')::uuid AND scope=s AND owner_id=u AND case_id=cid FOR UPDATE;
   IF NOT FOUND OR e.status NOT IN ('accepted','corrected') OR e.accepted_date IS NULL
      OR to_char(e.accepted_date,'YYYY-MM-DD') IS DISTINCT FROM b->>'expectedDate'
      OR c.recipient_id IS NULL OR c.recipient_id IS DISTINCT FROM (b->>'recipient')::uuid
      OR NOT EXISTS(SELECT 1 FROM calibugan_portal.office_work WHERE id=e.work_id AND case_id=cid AND scope=s AND owner_id=u
          AND state='confirmed' AND due=e.accepted_date AND updated_at<=e.decided_at)
      THEN RAISE EXCEPTION 'Recheck date and recipient' USING ERRCODE='40001'; END IF;
   IF coalesce(length(btrim(b->>'body')),0) NOT BETWEEN 1 AND 1500 THEN RAISE EXCEPTION 'Check release text' USING ERRCODE='22023'; END IF;
   tid:=calibugan_portal.publish_checked(s,c.recipient_id,'milestone',c.title,'Confirmed date',btrim(b->>'body'),NULL,NULL,NULL,true,cid,e.work_id,rid);
   result:=jsonb_build_object('id',tid,'changeId',e.id);
 ELSIF op IN ('decide','resolve') THEN
   eid:=(b->>'changeId')::uuid;
   SELECT * INTO e FROM calibugan_portal.matter_changes WHERE scope=s AND owner_id=u AND case_id=cid AND id=eid FOR UPDATE;
   IF NOT FOUND OR e.version IS DISTINCT FROM (b->>'version')::int THEN RAISE EXCEPTION 'Decision changed' USING ERRCODE='40001'; END IF;
   IF why IS NULL OR length(why) NOT BETWEEN 1 AND 1500 THEN RAISE EXCEPTION 'Reason required' USING ERRCODE='22023'; END IF;
   IF op='decide' THEN
     IF e.status<>'pending' THEN RAISE EXCEPTION 'Decision recorded' USING ERRCODE='40001'; END IF;
     IF b->>'decision'='reject' THEN
       status_value:='rejected';
       UPDATE calibugan_portal.matter_findings SET resolution='Proposal rejected',resolved_at=clock_timestamp() WHERE change_id=eid;
     ELSIF b->>'decision'='approve' THEN
       v:=calibugan_portal.review_frame(s,cid);
       IF e.frame IS DISTINCT FROM v->>'frame' OR (v->>'incomplete')::boolean THEN RAISE EXCEPTION 'Source records changed' USING ERRCODE='40001'; END IF;
       IF NOT calibugan_portal.document_available(e.file_id) OR NOT EXISTS(SELECT 1 FROM calibugan_portal.office_files WHERE id=e.file_id AND case_id=cid AND owner_id=u AND scope=s
         AND coalesce(content_sha256,encode(sha256(content),'hex'))=e.file_hash) THEN RAISE EXCEPTION 'Source unavailable' USING ERRCODE='42501'; END IF;
       summary_value:=btrim(b->>'summary'); decision_date:=nullif(b->>'newDate','')::date;
       IF summary_value IS NULL OR length(summary_value) NOT BETWEEN 1 AND 4000 OR (e.work_id IS NULL)<>(decision_date IS NULL) OR decision_date=e.prior_date OR (decision_date IS NOT NULL AND decision_date NOT BETWEEN date '0001-01-01' AND date '9999-12-31')
        THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
       status_value:=CASE WHEN summary_value<>e.proposed_summary OR decision_date IS DISTINCT FROM e.proposed_date THEN 'corrected' ELSE 'accepted' END;
       IF e.work_id IS NOT NULL THEN
         SELECT * INTO STRICT w FROM calibugan_portal.office_work WHERE id=e.work_id AND owner_id=u AND case_id=cid AND scope=s FOR UPDATE;
         PERFORM calibugan_portal.office_change(s,'work.revise',jsonb_build_object('caseId',cid,'id',w.id,'expected',w.state,'due',decision_date,'source',left(e.locator||' · '||e.passage,1000)));
         PERFORM calibugan_portal.office_change(s,'work.transition',jsonb_build_object('caseId',cid,'id',w.id,'expected','proposed','state','confirmed','reason',why));
       END IF;
       UPDATE calibugan_portal.office_cases SET summary=summary_value,updated_at=clock_timestamp() WHERE id=cid;
       tid:=calibugan_portal.assign_review_task(s,cid,u,(b->>'assignee')::uuid,rid,btrim(b->>'task'),nullif(b->>'due','')::date);
       UPDATE calibugan_portal.matter_findings SET resolved_at=clock_timestamp(),resolution='Docket date replaced or linked date release withdrawn by counsel'
       WHERE change_id=eid AND ((kind='date' AND target=e.work_id) OR (kind='release' AND EXISTS(SELECT 1 FROM calibugan_portal.releases r WHERE r.id=target AND r.work_id=e.work_id AND r.revoked_at IS NOT NULL)));
     ELSE RAISE EXCEPTION 'Choose a decision' USING ERRCODE='22023'; END IF;
     UPDATE calibugan_portal.matter_changes SET status=status_value,accepted_date=decision_date,accepted_summary=summary_value,
        task_id=tid,decided_at=clock_timestamp(),version=version+1,rationale=why WHERE id=eid;
     result:=jsonb_build_object('id',eid,'status',status_value,'taskId',tid);
   ELSE
     IF e.status NOT IN ('accepted','corrected') THEN RAISE EXCEPTION 'Review first' USING ERRCODE='40001'; END IF;
     SELECT * INTO f FROM calibugan_portal.matter_findings WHERE change_id=eid AND id=(b->>'findingId')::uuid AND resolved_at IS NULL FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Already resolved' USING ERRCODE='40001'; END IF;
     IF nullif(btrim(b->>'replacement'),'') IS NOT NULL THEN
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
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason) VALUES(s,u,cid,'review.'||op,coalesce(why,result->>'status',op));
 RETURN result;
END $$;
CREATE FUNCTION public.calibugan_portal_review(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.review_command(s,op,b) $$;
REVOKE ALL ON FUNCTION public.calibugan_portal_review(text,text,jsonb),calibugan_portal.review_command(text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_review(text,text,jsonb),calibugan_portal.review_command(text,text,jsonb) TO authenticated;
-- Closing would otherwise strand decisions and delegated work in a read-only matter.
CREATE FUNCTION calibugan_portal.guard_review_closure() RETURNS trigger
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
CREATE TRIGGER guard_review_closure BEFORE UPDATE OF stage ON calibugan_portal.office_cases
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.guard_review_closure();
COMMIT;
