BEGIN;

-- A delegation is a single, revocable capability for assigned instructions.
-- It does not alter the office, file, recipient, or publication policies.
CREATE TABLE calibugan_portal.team_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 member_id uuid NOT NULL, role text NOT NULL CHECK (role IN ('associate','staff')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), revoked_at timestamptz,
 CHECK (owner_id <> member_id),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id),
 FOREIGN KEY(scope,member_id) REFERENCES calibugan_portal.memberships(scope,user_id),
 UNIQUE(scope,owner_id,case_id,member_id,id)
);
CREATE UNIQUE INDEX team_active_grant ON calibugan_portal.team_grants(scope,owner_id,case_id,member_id) WHERE revoked_at IS NULL;
CREATE TABLE calibugan_portal.team_tasks (
 id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 assignee_id uuid NOT NULL, grant_id uuid,
 label text NOT NULL CHECK (length(label) BETWEEN 1 AND 500 AND label !~ '[[:cntrl:]]'),
 due date, state text NOT NULL DEFAULT 'assigned' CHECK (state IN ('assigned','acknowledged','reported','closed')),
 report text CHECK (length(report) BETWEEN 1 AND 1500),
 feedback text CHECK (length(feedback) BETWEEN 1 AND 1000),
 version integer NOT NULL DEFAULT 1 CHECK (version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((owner_id=assignee_id)=(grant_id IS NULL)),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id),
 FOREIGN KEY(scope,owner_id,case_id,assignee_id,grant_id)
  REFERENCES calibugan_portal.team_grants(scope,owner_id,case_id,member_id,id)
);
CREATE INDEX team_task_owner ON calibugan_portal.team_tasks(scope,owner_id,case_id,state,due);
CREATE INDEX team_task_assignee ON calibugan_portal.team_tasks(scope,assignee_id,due) WHERE state<>'closed';
CREATE TABLE calibugan_portal.team_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL, actor_id uuid NOT NULL,
 action text NOT NULL, target_id uuid NOT NULL, version integer, detail jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE INDEX team_events_matter ON calibugan_portal.team_events(scope,owner_id,case_id,id DESC);
CREATE TABLE calibugan_portal.team_receipts (
 scope text NOT NULL, actor_id uuid NOT NULL, request_id uuid NOT NULL,
 fingerprint bytea NOT NULL, result jsonb NOT NULL,
 PRIMARY KEY(scope,actor_id,request_id)
);
ALTER TABLE calibugan_portal.team_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.team_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.team_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.team_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.team_grants,calibugan_portal.team_tasks,calibugan_portal.team_events,calibugan_portal.team_receipts FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE calibugan_portal.team_events_id_seq FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.team_eligible(s text,principal uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(
  SELECT 1 FROM calibugan_portal.memberships m JOIN auth.users a ON a.id=m.user_id
  WHERE m.user_id=principal AND m.scope=s AND m.active
   AND ((s='review' AND m.role='review_operator') OR (s='live' AND m.role='attorney'))
   AND a.email_confirmed_at IS NOT NULL AND a.deleted_at IS NULL AND NOT coalesce(a.is_anonymous,false)
   AND (a.banned_until IS NULL OR a.banned_until <= now())
   AND EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=principal AND f.factor_type='totp' AND f.status='verified'))
$$;

-- All writes lock the matter before resolving a current grant or task. A new
-- grant for the same account never reactivates tasks bound to an older grant.
CREATE FUNCTION calibugan_portal.team_grant_for(s text,matter uuid,actor uuid,assignee uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE g uuid;
BEGIN
 IF actor IS DISTINCT FROM auth.uid() OR NOT calibugan_portal.can_author(s) OR assignee IS NULL THEN
  RAISE EXCEPTION 'Access unavailable' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM calibugan_portal.office_cases c WHERE c.scope=s AND c.owner_id=actor AND c.id=matter
   AND c.stage='engaged' AND (assignee=actor OR c.recipient_id IS DISTINCT FROM assignee) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM calibugan_portal.memberships m WHERE m.scope=s AND m.user_id IN (actor,assignee) ORDER BY user_id FOR SHARE;
 IF NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.team_eligible(s,assignee) THEN
  RAISE EXCEPTION 'Assignment unavailable' USING ERRCODE='42501';
 END IF;
 IF actor<>assignee THEN
  SELECT id INTO g FROM calibugan_portal.team_grants
   WHERE scope=s AND owner_id=actor AND case_id=matter AND member_id=assignee AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assignment unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN g;
END $$;

CREATE FUNCTION calibugan_portal.assign_review_task(s text,matter uuid,actor uuid,assignee uuid,task_id uuid,label text,due date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE g uuid;
BEGIN
 g:=calibugan_portal.team_grant_for(s,matter,actor,assignee);
 IF task_id IS NULL OR nullif(btrim(label),'') IS NULL OR length(btrim(label))>500 OR label ~ '[[:cntrl:]]'
  OR (due IS NOT NULL AND (NOT isfinite(due) OR due NOT BETWEEN date '0001-01-01' AND date '9999-12-31')) THEN
  RAISE EXCEPTION 'Check assignment details' USING ERRCODE='22023';
 END IF;
 INSERT INTO calibugan_portal.team_tasks(id,scope,owner_id,case_id,assignee_id,grant_id,label,due)
 VALUES(task_id,s,actor,matter,assignee,g,btrim(label),due);
 INSERT INTO calibugan_portal.team_events(scope,owner_id,case_id,actor_id,action,target_id,version,detail)
 VALUES(s,actor,matter,actor,'assign',task_id,1,jsonb_build_object('assigneeId',assignee,'grantId',g));
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason)
 VALUES(s,actor,matter,'team.assigned','A follow-up was assigned for this matter.');
 RETURN task_id;
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.team_eligible(text,uuid),
 calibugan_portal.team_grant_for(text,uuid,uuid,uuid),calibugan_portal.assign_review_task(text,uuid,uuid,uuid,uuid,text,date) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.team(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 u uuid:=auth.uid(); cid uuid; member uuid; gid uuid; target uuid; req uuid; digest bytea;
 c calibugan_portal.office_cases%ROWTYPE; t calibugan_portal.team_tasks%ROWTYPE;
 saved calibugan_portal.team_receipts%ROWTYPE; result jsonb; users jsonb:='[]'; pg_start integer;
 why text; names uuid[]; is_owner boolean; task_rows jsonb; total integer;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR octet_length(b::text)>8192 OR op IS NULL
  OR op NOT IN ('list','detail','grant','revoke','assign','acknowledge','report','close','reopen','reassign') THEN
  RAISE EXCEPTION 'Invalid team operation' USING ERRCODE='22023';
 END IF;
 IF op<>'list' THEN cid:=(b->>'caseId')::uuid; END IF;
 IF op IN ('list','detail') THEN
  pg_start:=coalesce((b->>'offset')::integer,0);
  IF pg_start<0 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  IF op='detail' THEN
   SELECT * INTO c FROM calibugan_portal.office_cases WHERE scope=s AND owner_id=u AND id=cid;
   IF NOT FOUND THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',g.member_id,'grantId',g.id,'name',m.display_name,'role',g.role,
    'available',c.stage='engaged' AND c.recipient_id IS DISTINCT FROM g.member_id AND calibugan_portal.team_eligible(s,g.member_id))
    ORDER BY m.display_name,g.id),'[]') INTO users
   FROM calibugan_portal.team_grants g JOIN calibugan_portal.memberships m ON m.scope=g.scope AND m.user_id=g.member_id
    WHERE g.scope=s AND g.case_id=cid AND g.owner_id=u AND g.revoked_at IS NULL;
  END IF;
  -- The delegate projection never joins the matter brief, releases, notes,
  -- client identity, document metadata, other assignments, or the grant roster.
  WITH visible AS MATERIALIZED (
   SELECT a.id,a.scope,a.case_id,a.owner_id,a.assignee_id,a.grant_id,a.label,a.due,a.state,a.version,
    a.report,a.feedback,a.updated_at,oc.file_ref,oc.stage,om.display_name AS owner_name,am.display_name AS assignee_name,
    (oc.stage='engaged' AND (a.assignee_id=a.owner_id OR (g.revoked_at IS NULL AND g.id IS NOT NULL
      AND oc.recipient_id IS DISTINCT FROM a.assignee_id AND calibugan_portal.team_eligible(s,a.assignee_id)))) AS available
   FROM calibugan_portal.team_tasks a
   JOIN calibugan_portal.office_cases oc ON oc.id=a.case_id
   JOIN calibugan_portal.memberships om ON om.scope=s AND om.user_id=a.owner_id
   JOIN calibugan_portal.memberships am ON am.scope=s AND am.user_id=a.assignee_id
   LEFT JOIN calibugan_portal.team_grants g ON g.id=a.grant_id
   WHERE a.scope=s AND ((op='list' AND a.state<>'closed') OR (op='detail' AND a.case_id=cid AND a.owner_id=u))
    AND (a.owner_id=u OR (a.assignee_id=u AND oc.stage='engaged' AND oc.recipient_id IS DISTINCT FROM u
     AND g.id IS NOT NULL AND g.revoked_at IS NULL AND calibugan_portal.team_eligible(s,a.owner_id)))
  ), page AS (
   SELECT *, row_number() OVER (ORDER BY (state='closed'),(available AND state<>'reported'),due NULLS LAST,id) AS ordinal
   FROM visible ORDER BY ordinal LIMIT 100 OFFSET pg_start
  )
  SELECT (SELECT count(*) FROM visible),coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'caseId',p.case_id,'reference',p.file_ref,'label',p.label,'due',p.due,'state',p.state,
    'version',p.version,'owner',p.owner_id=u,'mine',p.assignee_id=u,'ownerName',p.owner_name,
    'assigneeName',p.assignee_name,'available',p.available,'active',p.stage='engaged','report',p.report,'feedback',p.feedback,
    'changedAt',p.updated_at) ORDER BY p.ordinal),'[]')
  INTO total,task_rows FROM page p;
  RETURN jsonb_build_object('members',users,'tasks',task_rows,'ownerId',CASE WHEN op='detail' THEN u END,
   'active',c.stage='engaged','total',total,'offset',pg_start,'checkedAt',clock_timestamp());
 END IF;

 req:=(b->>'requestId')::uuid;
 IF cid IS NULL OR req IS NULL THEN RAISE EXCEPTION 'Missing request reference' USING ERRCODE='22023'; END IF;
 digest:=sha256(convert_to(jsonb_build_array(op,b)::text,'UTF8'));
 PERFORM pg_advisory_xact_lock(hashtextextended('team:'||s||u::text||req::text,0));
 -- Do not lock an unrelated matter in response to guessed identifiers.
 SELECT * INTO c FROM calibugan_portal.office_cases x WHERE x.scope=s AND x.id=cid AND
  (x.owner_id=u OR (op IN ('acknowledge','report') AND x.stage='engaged' AND x.recipient_id IS DISTINCT FROM u
    AND EXISTS(SELECT 1 FROM calibugan_portal.team_tasks a JOIN calibugan_portal.team_grants g ON g.id=a.grant_id
       WHERE a.case_id=x.id AND a.id=(b->>'taskId')::uuid AND a.assignee_id=u AND g.revoked_at IS NULL))) FOR UPDATE;
 IF NOT FOUND OR NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.team_eligible(s,c.owner_id)
  OR (c.stage<>'engaged' AND op<>'revoke') THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 is_owner:=u=c.owner_id;
 IF NOT is_owner AND NOT EXISTS(SELECT 1 FROM calibugan_portal.team_tasks a JOIN calibugan_portal.team_grants g ON g.id=a.grant_id
  WHERE a.case_id=cid AND a.id=(b->>'taskId')::uuid AND a.assignee_id=u AND g.revoked_at IS NULL) THEN
  RAISE EXCEPTION 'Assignment unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO saved FROM calibugan_portal.team_receipts WHERE scope=s AND actor_id=u AND request_id=req;
 IF FOUND THEN
  IF saved.fingerprint<>digest THEN RAISE EXCEPTION 'Request reference reused' USING ERRCODE='23505'; END IF;
  RETURN saved.result;
 END IF;
 IF op IN ('grant','revoke') THEN
  IF b->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Approval required' USING ERRCODE='42501'; END IF;
  IF op='grant' THEN
   IF coalesce(b->>'role','') NOT IN ('associate','staff') OR length(coalesce(b->>'email','')) NOT BETWEEN 3 AND 254
    OR b->>'email' !~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN RAISE EXCEPTION 'Check team details' USING ERRCODE='22023'; END IF;
   IF (SELECT count(*) FROM calibugan_portal.team_grants g WHERE g.case_id=cid AND g.revoked_at IS NULL)>=50 THEN
    RAISE EXCEPTION 'Matter team limit reached' USING ERRCODE='22023'; END IF;
   SELECT array_agg(a.id) INTO names FROM auth.users a WHERE lower(a.email)=lower(b->>'email') AND a.deleted_at IS NULL;
   member:=names[1];
   IF coalesce(cardinality(names),0)<>1 OR member=u OR member=c.recipient_id OR NOT calibugan_portal.team_eligible(s,member) THEN
    RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';
   END IF;
   PERFORM 1 FROM auth.users a WHERE a.id=member AND lower(a.email)=lower(b->>'email') FOR SHARE;
   IF NOT FOUND OR NOT calibugan_portal.team_eligible(s,member) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
   INSERT INTO calibugan_portal.team_grants(scope,owner_id,case_id,member_id,role)
   VALUES(s,u,cid,member,b->>'role') RETURNING id INTO gid;
  ELSE
   UPDATE calibugan_portal.team_grants SET revoked_at=clock_timestamp()
    WHERE scope=s AND owner_id=u AND case_id=cid AND id=(b->>'grantId')::uuid AND revoked_at IS NULL
    RETURNING id,member_id INTO gid,member;
   IF NOT FOUND THEN RAISE EXCEPTION 'Delegation changed' USING ERRCODE='40001'; END IF;
  END IF;
  INSERT INTO calibugan_portal.team_events(scope,owner_id,case_id,actor_id,action,target_id,detail)
   VALUES(s,u,cid,u,op,gid,jsonb_build_object('memberId',member,'role',b->>'role'));
  result:=jsonb_build_object('grantId',gid,'memberId',member,'action',op);
 ELSIF op='assign' THEN
  member:=(b->>'assigneeId')::uuid;
  IF member<>u AND NOT EXISTS(SELECT 1 FROM calibugan_portal.team_grants WHERE id=(b->>'grantId')::uuid AND
   member_id=member AND case_id=cid AND revoked_at IS NULL) THEN RAISE EXCEPTION 'Delegation changed' USING ERRCODE='40001'; END IF;
  IF nullif(b->>'due','') IS NOT NULL AND b->>'due' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
   RAISE EXCEPTION 'Invalid date' USING ERRCODE='22023'; END IF;
  target:=calibugan_portal.assign_review_task(s,cid,u,member,gen_random_uuid(),b->>'label',nullif(b->>'due','')::date);
  result:=jsonb_build_object('taskId',target,'version',1,'state','assigned');
 ELSE
  SELECT * INTO t FROM calibugan_portal.team_tasks a WHERE a.scope=s AND a.owner_id=c.owner_id AND a.case_id=cid
   AND a.id=(b->>'taskId')::uuid FOR UPDATE;
  IF NOT FOUND OR t.version IS DISTINCT FROM (b->>'version')::integer THEN RAISE EXCEPTION 'Task changed' USING ERRCODE='40001'; END IF;
  IF op IN ('acknowledge','report') THEN
   IF t.assignee_id<>u OR (NOT is_owner AND NOT EXISTS(SELECT 1 FROM calibugan_portal.team_grants g WHERE g.id=t.grant_id AND g.revoked_at IS NULL))
    THEN RAISE EXCEPTION 'Assignee required' USING ERRCODE='42501'; END IF;
   IF t.state NOT IN ('assigned','acknowledged') OR (op='acknowledge' AND t.state<>'assigned') THEN RAISE EXCEPTION 'Task changed' USING ERRCODE='40001'; END IF;
   IF op='report' THEN
    why:=btrim(b->>'report');
    IF nullif(why,'') IS NULL OR why !~ '[^[:space:]]' OR length(why)>1500 THEN RAISE EXCEPTION 'Completion note required' USING ERRCODE='22023'; END IF;
    t.report:=why;
   END IF;
   t.state:=CASE WHEN op='report' THEN 'reported' ELSE 'acknowledged' END;
  ELSIF op='close' THEN
   IF t.state<>'reported' THEN RAISE EXCEPTION 'Report required' USING ERRCODE='40001'; END IF;
   t.state:='closed';
  ELSIF op='reopen' THEN
   IF t.state NOT IN ('reported','closed') THEN RAISE EXCEPTION 'Reviewable report required' USING ERRCODE='40001'; END IF;
   why:=btrim(b->>'feedback');
   IF nullif(why,'') IS NULL OR why !~ '[^[:space:]]' OR length(why)>1000 THEN RAISE EXCEPTION 'Explain what remains' USING ERRCODE='22023'; END IF;
   t.state:='assigned'; t.feedback:=why; t.report:=NULL;
  ELSIF op='reassign' THEN
   IF t.state='closed' THEN RAISE EXCEPTION 'Task already closed' USING ERRCODE='40001'; END IF;
   member:=(b->>'assigneeId')::uuid;
   gid:=calibugan_portal.team_grant_for(s,cid,u,member);
   IF (t.assignee_id=member AND t.grant_id IS NOT DISTINCT FROM gid) OR gid IS DISTINCT FROM (b->>'grantId')::uuid THEN RAISE EXCEPTION 'Delegation changed' USING ERRCODE='40001'; END IF;
   -- Only the original assignment instruction follows the task to a new delegate.
   t.assignee_id:=member; t.grant_id:=gid; t.state:='assigned'; t.feedback:=NULL; t.report:=NULL;
  END IF;
  UPDATE calibugan_portal.team_tasks SET state=t.state,version=t.version+1,assignee_id=t.assignee_id,grant_id=t.grant_id,
    report=t.report,feedback=t.feedback,updated_at=clock_timestamp() WHERE id=t.id;
  INSERT INTO calibugan_portal.team_events(scope,owner_id,case_id,actor_id,action,target_id,version,detail)
   VALUES(s,c.owner_id,cid,u,op,t.id,t.version+1,jsonb_build_object('note',why,'assigneeId',t.assignee_id,'grantId',t.grant_id));
  result:=jsonb_build_object('taskId',t.id,'version',t.version+1,'state',t.state);
 END IF;
 IF op<>'assign' THEN
  INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason)
   VALUES(s,c.owner_id,cid,'team.'||op,'Matter team activity recorded.');
 END IF;
 INSERT INTO calibugan_portal.team_receipts(scope,actor_id,request_id,fingerprint,result) VALUES(s,u,req,digest,result);
 RETURN result;
END $$;
CREATE FUNCTION public.calibugan_portal_team(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.team(s,op,b) $$;
REVOKE ALL ON FUNCTION calibugan_portal.team(text,text,jsonb),public.calibugan_portal_team(text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.team(text,text,jsonb),public.calibugan_portal_team(text,text,jsonb) TO authenticated;
COMMIT;
