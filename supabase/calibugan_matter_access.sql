BEGIN;
SET LOCAL lock_timeout='5s';

-- Existing primary keys, case ownership and publication provenance remain intact.
ALTER TABLE calibugan_portal.memberships DROP CONSTRAINT memberships_role_check,
 DROP CONSTRAINT memberships_check,
 ADD CONSTRAINT membership_stage1_role CHECK (
   (scope='review' AND role IN ('review_operator','client','paralegal')) OR
   (scope='live' AND role IN ('attorney','client','paralegal')));

CREATE TABLE calibugan_portal.matter_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL, member_id uuid NOT NULL,
 role text NOT NULL CHECK(role IN ('lawyer','paralegal','client')),
 granted_by uuid NOT NULL, granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz, revoked_by uuid,
 instruction text CHECK(length(instruction) BETWEEN 1 AND 500),
 report text CHECK(length(report) BETWEEN 1 AND 1500), reported_at timestamptz,
 CHECK((revoked_at IS NULL)=(revoked_by IS NULL)),
 CHECK((reported_at IS NULL)=(report IS NULL)),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id),
 FOREIGN KEY(scope,member_id) REFERENCES calibugan_portal.memberships(scope,user_id)
);
CREATE UNIQUE INDEX matter_grants_active ON calibugan_portal.matter_grants(scope,case_id,member_id,role) WHERE revoked_at IS NULL;
CREATE INDEX matter_grants_actor ON calibugan_portal.matter_grants(scope,member_id,case_id) WHERE revoked_at IS NULL;
ALTER TABLE calibugan_portal.matter_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.matter_grants FROM PUBLIC,anon,authenticated;

INSERT INTO calibugan_portal.matter_grants(scope,owner_id,case_id,member_id,role,granted_by,granted_at)
 SELECT scope,owner_id,id,recipient_id,'client',owner_id,created_at
 FROM calibugan_portal.office_cases WHERE recipient_id IS NOT NULL;

-- Preserve every independently approved, still-visible historical publication,
-- including a recipient different from the matter's legacy primary pointer.
INSERT INTO calibugan_portal.matter_grants(scope,owner_id,case_id,member_id,role,granted_by,granted_at)
 SELECT r.scope,c.owner_id,r.case_id,r.recipient_id,'client',c.owner_id,min(r.approved_at)
 FROM calibugan_portal.releases r JOIN calibugan_portal.office_cases c ON c.id=r.case_id AND c.scope=r.scope
 WHERE r.revoked_at IS NULL
 GROUP BY r.scope,c.owner_id,r.case_id,r.recipient_id
 ON CONFLICT(scope,case_id,member_id,role) WHERE revoked_at IS NULL DO NOTHING;


-- Keep current intake, bind and onboarding callers working. Clearing the legacy
-- display pointer never deletes the original association or its audit history.
CREATE FUNCTION calibugan_portal.maintain_primary_recipient() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.recipient_id IS NOT NULL THEN
  INSERT INTO calibugan_portal.matter_grants(scope,owner_id,case_id,member_id,role,granted_by)
  VALUES(NEW.scope,NEW.owner_id,NEW.id,NEW.recipient_id,'client',coalesce(auth.uid(),NEW.owner_id))
  ON CONFLICT(scope,case_id,member_id,role) WHERE revoked_at IS NULL DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.maintain_primary_recipient() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER maintain_primary_recipient AFTER INSERT OR UPDATE OF recipient_id ON calibugan_portal.office_cases
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.maintain_primary_recipient();

CREATE FUNCTION calibugan_portal.matter_staff_role(s text,cid uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN c.owner_id=m.user_id AND m.role IN ('attorney','review_operator') THEN 'owner'
             WHEN m.role IN ('attorney','review_operator') THEN g.role
             WHEN m.role='paralegal' THEN g.role END
 FROM calibugan_portal.office_cases c
 JOIN calibugan_portal.memberships m ON m.scope=s AND m.user_id=auth.uid() AND m.active
 LEFT JOIN calibugan_portal.matter_grants g ON g.scope=s AND g.case_id=c.id AND g.member_id=m.user_id
  AND g.revoked_at IS NULL AND ((g.role='lawyer' AND m.role IN ('attorney','review_operator')) OR
    (g.role='paralegal' AND m.role='paralegal'))
 WHERE c.scope=s AND c.id=cid AND calibugan_portal.mfa()
$$;

-- The legacy helper accepted an arbitrary principal and could expose membership
-- across unrelated matters. Use the private eligibility predicate for an exact
-- email grant or explicit intake binding, and a scoped projection for callers.
CREATE FUNCTION calibugan_portal.recipient_eligible(s text,target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM calibugan_portal.memberships m WHERE m.scope=s AND m.user_id=target AND m.active
  AND (m.role='client' OR (s='review' AND m.role='review_operator') OR (s='live' AND m.role='attorney' AND m.client_access)))
$$;
REVOKE ALL ON FUNCTION calibugan_portal.recipient_eligible(text,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION calibugan_portal.can_receive(s text,target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.mfa() AND calibugan_portal.recipient_eligible(s,target)
 AND (target=auth.uid() OR EXISTS(
  SELECT 1 FROM calibugan_portal.matter_grants g WHERE g.scope=s AND g.role='client'
    AND g.member_id=target AND g.revoked_at IS NULL
    AND calibugan_portal.matter_staff_role(s,g.case_id) IN ('owner','lawyer')
 ) OR (s='review' AND calibugan_portal.can_author(s) AND EXISTS(
    SELECT 1 FROM calibugan_portal.releases r WHERE r.scope=s AND r.case_id IS NULL
      AND r.author_id=auth.uid() AND r.recipient_id=target)))
$$;

CREATE FUNCTION calibugan_portal.matter_client(s text,cid uuid,target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.can_receive(s,target)
  AND (target=auth.uid() OR coalesce(calibugan_portal.matter_staff_role(s,cid),'') IN ('owner','lawyer'))
  AND EXISTS(SELECT 1 FROM calibugan_portal.matter_grants
   WHERE scope=s AND case_id=cid AND member_id=target AND role='client' AND revoked_at IS NULL)
$$;
REVOKE ALL ON FUNCTION calibugan_portal.matter_staff_role(text,uuid),calibugan_portal.matter_client(text,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.matter_staff_role(text,uuid),calibugan_portal.matter_client(text,uuid,uuid) TO authenticated;

-- Keep membership administration separate. Only the original owner can delegate
-- existing staff privileges on a matter. Revoked grants never become current again.
CREATE FUNCTION calibugan_portal.matter_access(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor uuid:=auth.uid(); cid uuid; principal uuid; gr calibugan_portal.matter_grants%ROWTYPE;
 c calibugan_portal.office_cases%ROWTYPE; wanted text; address text; note text; staff text; out_rows jsonb;
BEGIN
 IF NOT calibugan_portal.mfa() OR jsonb_typeof(b) IS DISTINCT FROM 'object' OR octet_length(b::text)>8192 THEN
  RAISE EXCEPTION 'Access unavailable' USING ERRCODE='42501'; END IF;
 IF op='assignments' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.file_ref),'[]') INTO out_rows FROM (
   SELECT g.id,cases.file_ref,g.case_id,g.instruction,g.report,g.reported_at
   FROM calibugan_portal.matter_grants g JOIN calibugan_portal.office_cases cases ON cases.id=g.case_id
   WHERE g.scope=s AND g.member_id=actor AND g.role='paralegal' AND g.revoked_at IS NULL
    AND cases.stage='engaged' AND calibugan_portal.matter_staff_role(s,g.case_id)='paralegal'
   ORDER BY cases.file_ref,g.id LIMIT 200
  ) a;
  RETURN out_rows;
 END IF;
 cid:=(b->>'caseId')::uuid;
 IF op='list' THEN
  IF coalesce(calibugan_portal.matter_staff_role(s,cid),'') NOT IN ('owner','lawyer') THEN
   RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',g.id,'memberId',g.member_id,'role',g.role,
   'name',m.display_name,'instruction',g.instruction,'report',g.report) ORDER BY m.display_name,g.id),'[]')
   INTO out_rows FROM calibugan_portal.matter_grants g JOIN calibugan_portal.memberships m
    ON m.user_id=g.member_id AND m.scope=g.scope
   WHERE g.scope=s AND g.case_id=cid AND g.revoked_at IS NULL;
  RETURN out_rows;
 END IF;
 -- The same matter lock also serializes publication, withdrawal and granting.
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s
  AND calibugan_portal.matter_staff_role(s,cid) IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 staff:=calibugan_portal.matter_staff_role(s,cid);
 IF op='report' AND staff='paralegal' AND c.stage='engaged' THEN
  note:=nullif(btrim(b->>'report'),'');
  IF note IS NULL OR length(note)>1500 THEN RAISE EXCEPTION 'Enter a work report' USING ERRCODE='22023'; END IF;
  UPDATE calibugan_portal.matter_grants SET report=note,reported_at=clock_timestamp()
   WHERE id=(b->>'grantId')::uuid AND scope=s AND case_id=cid AND member_id=actor
    AND role='paralegal' AND revoked_at IS NULL AND report IS NULL RETURNING * INTO gr;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assignment changed' USING ERRCODE='40001'; END IF;
 ELSIF op IN ('grant','revoke') AND staff='owner' AND b->'confirmed'='true'::jsonb THEN
  IF op='grant' THEN
   wanted:=b->>'role'; address:=lower(btrim(b->>'email')); note:=nullif(btrim(b->>'instruction'),'');
   IF c.stage NOT IN ('conflict_cleared','engaged') OR wanted IS NULL OR wanted NOT IN ('lawyer','paralegal','client')
    OR address IS NULL OR length(address)>254 OR address !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    OR (wanted='paralegal' AND (note IS NULL OR length(note)>500)) THEN
    RAISE EXCEPTION 'Invalid matter assignment' USING ERRCODE='22023'; END IF;
   SELECT m.user_id INTO STRICT principal FROM calibugan_portal.memberships m JOIN auth.users a ON a.id=m.user_id
    WHERE m.scope=s AND m.active AND lower(a.email)=address AND a.email_confirmed_at IS NOT NULL
     AND a.deleted_at IS NULL AND NOT coalesce(a.is_anonymous,false) AND (a.banned_until IS NULL OR a.banned_until<=now())
     AND ((wanted='lawyer' AND m.role IN ('attorney','review_operator')) OR (wanted='paralegal' AND m.role='paralegal') OR
       (wanted='client' AND calibugan_portal.recipient_eligible(s,m.user_id)))
     FOR SHARE OF m;
   IF principal=actor AND wanted<>'client' THEN RAISE EXCEPTION 'Invalid assignment' USING ERRCODE='22023'; END IF;
   INSERT INTO calibugan_portal.matter_grants(scope,owner_id,case_id,member_id,role,granted_by,instruction)
   VALUES(s,c.owner_id,cid,principal,wanted,actor,CASE WHEN wanted='paralegal' THEN note END)
   RETURNING * INTO gr;
  ELSE
   UPDATE calibugan_portal.matter_grants SET revoked_at=clock_timestamp(),revoked_by=actor
    WHERE id=(b->>'grantId')::uuid AND scope=s AND case_id=cid AND revoked_at IS NULL RETURNING * INTO gr;
   IF NOT FOUND THEN RAISE EXCEPTION 'Assignment changed' USING ERRCODE='40001'; END IF;
   IF gr.role='client' THEN
    UPDATE calibugan_portal.releases SET revoked_at=clock_timestamp()
     WHERE scope=s AND case_id=cid AND recipient_id=gr.member_id AND revoked_at IS NULL;
    WITH withdrawn AS (
      UPDATE calibugan_portal.client_invitations i SET revoked_at=clock_timestamp()
      FROM auth.users a WHERE a.id=gr.member_id AND i.scope=s AND i.case_id=cid AND i.email=lower(a.email)
       AND i.accepted_at IS NULL AND i.revoked_at IS NULL RETURNING i.id
    )
    INSERT INTO calibugan_portal.client_invitation_events(invitation_id,actor_id,event)
      SELECT id,actor,'revoked' FROM withdrawn;
   END IF;
  END IF;
 ELSE RAISE EXCEPTION 'Operation unavailable' USING ERRCODE='42501';
 END IF;
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason)
 VALUES(s,c.owner_id,cid,'access.'||op,gr.role||' grant '||gr.id::text);
 RETURN jsonb_build_object('id',gr.id,'role',gr.role);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';
END $$;
CREATE TABLE calibugan_portal.matter_action_actors (
 event_id bigint PRIMARY KEY REFERENCES calibugan_portal.office_events(id),
 actor_id uuid NOT NULL
);
ALTER TABLE calibugan_portal.matter_action_actors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.matter_action_actors FROM PUBLIC,anon,authenticated;
CREATE FUNCTION calibugan_portal.record_office_actor() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF auth.uid() IS NOT NULL THEN
  INSERT INTO calibugan_portal.matter_action_actors(event_id,actor_id) VALUES(NEW.id,auth.uid());
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.record_office_actor() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER record_office_actor AFTER INSERT ON calibugan_portal.office_events FOR EACH ROW EXECUTE FUNCTION calibugan_portal.record_office_actor();
CREATE FUNCTION public.calibugan_portal_matter_access(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.matter_access(s,op,b) $$;
REVOKE ALL ON FUNCTION calibugan_portal.matter_access(text,text,jsonb),public.calibugan_portal_matter_access(text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.matter_access(text,text,jsonb),public.calibugan_portal_matter_access(text,text,jsonb) TO authenticated;

ALTER POLICY release_read ON calibugan_portal.releases USING (calibugan_portal.mfa() AND (
 (recipient_id=auth.uid() AND revoked_at IS NULL AND calibugan_portal.can_receive(scope,auth.uid()) AND
    (case_id IS NULL OR calibugan_portal.matter_client(scope,case_id,auth.uid()))) OR
 (case_id IS NOT NULL AND calibugan_portal.matter_staff_role(scope,case_id) IN ('owner','lawyer')) OR
 (case_id IS NULL AND author_id=auth.uid() AND calibugan_portal.can_author(scope))));
-- Mutation policies are redundant: all approved changes must use checked RPCs.
DROP POLICY release_create ON calibugan_portal.releases;
DROP POLICY release_revoke ON calibugan_portal.releases;

CREATE OR REPLACE FUNCTION calibugan_portal.revoke_checked(s text,release uuid,confirmed boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Approval required' USING ERRCODE='42501'; END IF;
 UPDATE calibugan_portal.releases r SET revoked_at=clock_timestamp()
  WHERE r.id=release AND r.scope=s AND r.revoked_at IS NULL AND
  ((r.case_id IS NOT NULL AND calibugan_portal.matter_staff_role(s,r.case_id) IN ('owner','lawyer')) OR
   (r.case_id IS NULL AND r.author_id=auth.uid()));
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.recipients(s text)
RETURNS TABLE(user_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT m.user_id,m.display_name FROM calibugan_portal.memberships m
 WHERE calibugan_portal.can_author(s) AND m.active AND m.scope=s
 AND (
  m.role='client'
  OR (m.scope='review' AND m.role='review_operator')
  OR (m.scope='live' AND m.role='attorney' AND m.client_access)
 )
 AND (EXISTS(SELECT 1 FROM calibugan_portal.matter_grants g
   WHERE g.scope=s AND g.member_id=m.user_id AND g.role='client' AND g.revoked_at IS NULL
   AND calibugan_portal.matter_staff_role(s,g.case_id) IN ('owner','lawyer'))
   OR (s='review' AND m.user_id=auth.uid()))
 ORDER BY m.display_name LIMIT 200
$$;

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
  IF target IS NOT NULL AND NOT calibugan_portal.recipient_eligible(s,target) THEN RAISE EXCEPTION 'Recipient not authorized' USING ERRCODE='42501'; END IF;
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
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND calibugan_portal.matter_staff_role(s,cid) IN ('owner','lawyer') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 IF coalesce(calibugan_portal.matter_staff_role(s,cid),'') NOT IN ('owner','lawyer') THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 IF op='case.recipient' AND c.owner_id<>auth.uid() THEN RAISE EXCEPTION 'Owner approval required' USING ERRCODE='42501'; END IF;
 u:=c.owner_id;
 IF op='case.recipient' THEN
  target:=(b->>'recipient')::uuid; why:=btrim(b->>'reason');
  IF c.recipient_id IS NOT NULL OR c.stage NOT IN ('conflict_cleared','engaged') OR target IS NULL OR NOT calibugan_portal.recipient_eligible(s,target) OR why IS NULL OR length(why) NOT BETWEEN 1 AND 2000 THEN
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
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) OR NOT calibugan_portal.recipient_eligible(s,target) THEN RAISE EXCEPTION 'Explicit approval and authorized recipient required' USING ERRCODE='42501'; END IF;
 IF k='document' OR doc IS NOT NULL THEN RAISE EXCEPTION 'Use an approved private file snapshot' USING ERRCODE='22023'; END IF;
 IF cid IS NOT NULL THEN
  SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=cid AND scope=s AND calibugan_portal.matter_staff_role(s,cid) IN ('owner','lawyer') FOR UPDATE;
  IF NOT FOUND OR c.stage<>'engaged' OR NOT coalesce(calibugan_portal.matter_client(s,cid,target),false) THEN RAISE EXCEPTION 'Engaged matter and matching recipient required' USING ERRCODE='42501'; END IF;
  matter:=c.title; u:=c.owner_id;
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

CREATE OR REPLACE FUNCTION calibugan_portal.office_data(s text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); result jsonb;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object(
 'cases',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.updated_at DESC) FROM (SELECT id,recipient_id,calibugan_portal.matter_staff_role(s,id) AS staff_role,
    ARRAY(SELECT g.member_id FROM calibugan_portal.matter_grants g WHERE g.scope=s AND g.case_id=office_cases.id
      AND g.role='client' AND g.revoked_at IS NULL AND calibugan_portal.can_receive(s,g.member_id) ORDER BY g.granted_at,g.id) AS client_ids,file_ref,title,category,parties,summary,stage,conflict_reason,engagement_reason,created_at,updated_at FROM calibugan_portal.office_cases WHERE scope=s AND calibugan_portal.matter_staff_role(s,id) IN ('owner','lawyer') ORDER BY updated_at DESC LIMIT 200)c),'[]'::jsonb),
 'work',coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.due NULLS LAST,w.created_at DESC) FROM (SELECT id,case_id,kind,label,due,source,state,created_at,updated_at FROM calibugan_portal.office_work WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') ORDER BY due NULLS LAST,created_at DESC LIMIT 1000)w),'[]'::jsonb),
 'entries',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC) FROM (SELECT id,case_id,kind,title,body,amount,created_at FROM calibugan_portal.office_entries WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') ORDER BY created_at DESC LIMIT 500)e),'[]'::jsonb),
 'recipients',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.display_name)) FROM calibugan_portal.recipients(s) r),'[]'::jsonb),
 'case_count',(SELECT count(*) FROM calibugan_portal.office_cases WHERE scope=s AND calibugan_portal.matter_staff_role(s,id) IN ('owner','lawyer')),
 'work_count',(SELECT count(*) FROM calibugan_portal.office_work WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer')),
 'entry_count',(SELECT count(*) FROM calibugan_portal.office_entries WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer'))) INTO result;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.search_cases(s text,term text,exclude uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE q text:=lower(btrim(term));
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF q IS NULL OR length(q) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'Enter at least two characters' USING ERRCODE='22023'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (
 SELECT id,file_ref,title,category,parties,stage FROM calibugan_portal.office_cases WHERE scope=s AND calibugan_portal.matter_staff_role(s,id) IN ('owner','lawyer') AND id IS DISTINCT FROM exclude
 AND (position(q in lower(file_ref))>0 OR position(q in lower(title))>0 OR position(q in lower(parties))>0 OR position(q in lower(category))>0)
 ORDER BY updated_at DESC,id LIMIT 50)x),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.case_detail_inline(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid();
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'cases',coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM (SELECT id,recipient_id,calibugan_portal.matter_staff_role(s,id) AS staff_role,
    ARRAY(SELECT g.member_id FROM calibugan_portal.matter_grants g WHERE g.scope=s AND g.case_id=office_cases.id
      AND g.role='client' AND g.revoked_at IS NULL AND calibugan_portal.can_receive(s,g.member_id) ORDER BY g.granted_at,g.id) AS client_ids,file_ref,title,category,parties,summary,stage,conflict_reason,engagement_reason,created_at,updated_at FROM calibugan_portal.office_cases WHERE scope=s AND calibugan_portal.matter_staff_role(s,id) IN ('owner','lawyer') AND id=target)c),'[]'::jsonb),
 'work',coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.due NULLS LAST,w.created_at DESC) FROM (SELECT id,case_id,kind,label,due,source,state,created_at,updated_at FROM calibugan_portal.office_work WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') AND case_id=target ORDER BY due NULLS LAST,created_at DESC LIMIT 1000)w),'[]'::jsonb),
 'entries',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC) FROM (SELECT id,case_id,kind,title,body,amount,created_at FROM calibugan_portal.office_entries WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') AND case_id=target ORDER BY created_at DESC LIMIT 500)e),'[]'::jsonb),
 'recipients',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.display_name)) FROM calibugan_portal.recipients(s) r WHERE calibugan_portal.matter_client(s,target,r.user_id)),'[]'::jsonb),
 'files',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC) FROM (SELECT id,case_id,name,mime,octet_length(content) AS bytes,created_at FROM calibugan_portal.office_files WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') AND case_id=target ORDER BY created_at DESC LIMIT 500)f),'[]'::jsonb),
 'links',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC) FROM (SELECT id,case_id,title,url,created_at FROM calibugan_portal.office_google_refs WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') AND case_id=target ORDER BY created_at DESC LIMIT 500)l),'[]'::jsonb),
 'activity',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC) FROM (SELECT case_id,event,reason,created_at FROM calibugan_portal.office_events WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') AND case_id=target ORDER BY id DESC LIMIT 500)a),'[]'::jsonb),
 'work_count',(SELECT count(*) FROM calibugan_portal.office_work WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') AND case_id=target),
 'entry_count',(SELECT count(*) FROM calibugan_portal.office_entries WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') AND case_id=target),
 'file_bytes',(SELECT coalesce(sum(octet_length(content)),0) FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u),
 'file_limit',20971520);
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.resources_inline(s text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid();
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'files',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM
 (SELECT id,case_id,name,mime,octet_length(content) AS bytes,created_at FROM calibugan_portal.office_files
 WHERE scope=s AND owner_id=u ORDER BY created_at DESC LIMIT 500)x),'[]'::jsonb),
 'links',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM
 (SELECT id,case_id,title,url,created_at FROM calibugan_portal.office_google_refs WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') ORDER BY created_at DESC LIMIT 500)x),'[]'::jsonb),
 'activity',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM
 (SELECT case_id,event,reason,created_at FROM calibugan_portal.office_events WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') ORDER BY id DESC LIMIT 500)x),'[]'::jsonb),
 'file_bytes',(SELECT coalesce(sum(octet_length(content)),0) FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u),
 'file_limit',20971520);
END $$;

-- The existing resource wrapper delegates Google mutations to this helper.
-- Private file bytes are accepted only through the private-object upload lane.
CREATE OR REPLACE FUNCTION calibugan_portal.resource_change_inline(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE cid uuid:=(b->>'caseId')::uuid; rid uuid:=(b->>'id')::uuid; owner uuid; existing calibugan_portal.office_google_refs%ROWTYPE;
BEGIN
 IF op IS NULL OR op NOT IN ('google.add','google.remove') OR rid IS NULL THEN
  RAISE EXCEPTION 'Use a supported reference operation' USING ERRCODE='22023'; END IF;
 SELECT c.owner_id INTO owner FROM calibugan_portal.office_cases c WHERE c.id=cid AND c.scope=s
  AND c.stage='engaged' AND calibugan_portal.matter_staff_role(s,cid) IN ('owner','lawyer') FOR UPDATE;
 IF NOT FOUND OR coalesce(calibugan_portal.matter_staff_role(s,cid),'') NOT IN ('owner','lawyer') THEN
  RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 IF op='google.add' THEN
  INSERT INTO calibugan_portal.office_google_refs(id,scope,owner_id,case_id,title,url)
   VALUES(rid,s,owner,cid,btrim(b->>'title'),b->>'url') ON CONFLICT(id) DO NOTHING;
  IF NOT FOUND THEN
   SELECT * INTO existing FROM calibugan_portal.office_google_refs g WHERE g.id=rid;
   IF (existing.scope,existing.owner_id,existing.case_id,existing.title,existing.url)
      IS DISTINCT FROM (s,owner,cid,btrim(b->>'title'),b->>'url') THEN
    RAISE EXCEPTION 'Reference changed' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('id',rid);
  END IF;
 ELSE
  DELETE FROM calibugan_portal.office_google_refs g WHERE g.id=rid AND g.scope=s AND g.case_id=cid AND g.owner_id=owner;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reference unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(s,owner,cid,op);
 RETURN jsonb_build_object('id',rid);
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.invitation_valid(target uuid) RETURNS boolean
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
   AND c.stage IN ('conflict_cleared','engaged')
 )
$$;

DROP INDEX calibugan_portal.client_invitation_pending_case;
CREATE UNIQUE INDEX client_invitation_pending_email ON calibugan_portal.client_invitations(scope,case_id,email) WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE OR REPLACE FUNCTION calibugan_portal.invitation_create(s text,matter uuid,address text,v text,request uuid,confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); i calibugan_portal.client_invitations%ROWTYPE; c calibugan_portal.office_cases%ROWTYPE;
BEGIN
 IF confirmed IS DISTINCT FROM true OR NOT calibugan_portal.can_author(s) THEN
  RAISE EXCEPTION 'Attorney approval required' USING ERRCODE='42501'; END IF;
 IF address IS NULL OR address<>lower(btrim(address)) OR address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  OR length(address)>254 OR v IS NULL OR v !~ '^[a-f0-9]{64}$' OR request IS NULL THEN
  RAISE EXCEPTION 'Invalid invitation' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM calibugan_portal.office_cases WHERE id=matter AND scope=s AND owner_id=u FOR UPDATE;
 IF NOT FOUND OR c.stage NOT IN ('conflict_cleared','engaged') THEN
  RAISE EXCEPTION 'Clear conflicts before inviting a recipient to a matter' USING ERRCODE='42501'; END IF;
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

CREATE OR REPLACE FUNCTION calibugan_portal.invitation_accept(v text,display text,consent boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid(); address text; i calibugan_portal.client_invitations%ROWTYPE; m calibugan_portal.memberships%ROWTYPE;
BEGIN
 IF consent IS DISTINCT FROM true OR NOT calibugan_portal.verified_account() OR v IS NULL OR v !~ '^[a-f0-9]{64}$'
  OR display IS NULL OR length(btrim(display)) NOT BETWEEN 1 AND 120 OR display ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'Verified identity and consent required' USING ERRCODE='42501'; END IF;
 SELECT lower(email) INTO address FROM auth.users WHERE id=u;
 SELECT * INTO i FROM calibugan_portal.client_invitations WHERE verifier=v AND email=address;
 IF NOT FOUND OR NOT calibugan_portal.invitation_valid(i.id) THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM calibugan_portal.office_cases WHERE id=i.case_id AND scope=i.scope AND owner_id=i.issuer_id
  AND stage IN ('conflict_cleared','engaged') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matter assignment changed' USING ERRCODE='40001'; END IF;
 -- Match creation's matter-then-invitation lock order, then recheck after both
 -- locks. Concurrent cancellation or assignment cannot slip through acceptance.
 SELECT * INTO i FROM calibugan_portal.client_invitations WHERE verifier=v AND email=address FOR UPDATE;
 IF NOT FOUND OR NOT calibugan_portal.invitation_valid(i.id) THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,active,client_access)
  VALUES(i.scope,u,'client',btrim(display),true,false) ON CONFLICT(scope,user_id) DO NOTHING;
 SELECT * INTO m FROM calibugan_portal.memberships WHERE scope=i.scope AND user_id=u FOR UPDATE;
 -- This one-use recipient bootstrap does not read business data. Reproduce
 -- only the own-member recipient-role check: can_receive also requires AAL2
 -- and cannot be used before the newly invited account enrolls an authenticator.
 IF NOT FOUND OR NOT m.active OR NOT (
  m.role='client' OR (m.scope='review' AND m.role='review_operator')
  OR (m.scope='live' AND m.role='attorney' AND m.client_access)
 ) THEN
  RAISE EXCEPTION 'Existing access cannot be replaced by an invitation' USING ERRCODE='42501'; END IF;
 INSERT INTO calibugan_portal.matter_grants(scope,owner_id,case_id,member_id,role,granted_by)
  VALUES(i.scope,i.issuer_id,i.case_id,u,'client',i.issuer_id)
  ON CONFLICT(scope,case_id,member_id,role) WHERE revoked_at IS NULL DO NOTHING;
 UPDATE calibugan_portal.office_cases SET recipient_id=u,updated_at=clock_timestamp()
  WHERE id=i.case_id AND recipient_id IS NULL;
 UPDATE calibugan_portal.client_invitations SET accepted_at=clock_timestamp(),accepted_by=u,consent_version='client-portal-v1' WHERE id=i.id;
 INSERT INTO calibugan_portal.client_invitation_events(invitation_id,actor_id,event) VALUES(i.id,u,'accepted');
 INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason)
  VALUES(i.scope,i.issuer_id,i.case_id,'case.recipient_bound','Client accepted the verified, matter-specific invitation.');
 RETURN jsonb_build_object('scope',i.scope,'state','accepted');
END $$;

CREATE OR REPLACE FUNCTION public.calibugan_portal_author(s text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT jsonb_build_object(
 'recipients',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.display_name)) FROM calibugan_portal.recipients(s) r),'[]'::jsonb),
 'releases',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'matterLabel',r.matter_label,'title',r.title,'body',r.body,'recipient',r.recipient_id,'approved_at',r.approved_at,'revoked_at',r.revoked_at) ORDER BY r.approved_at DESC)
 FROM calibugan_portal.releases r WHERE r.scope=s AND calibugan_portal.can_author(s)
  AND ((r.case_id IS NULL AND r.author_id=auth.uid()) OR calibugan_portal.matter_staff_role(s,r.case_id) IN ('owner','lawyer'))),'[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION calibugan_portal.log_release() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 BEGIN
 IF TG_OP='INSERT' THEN
   INSERT INTO calibugan_portal.audit_events(release_id,actor_id,event) VALUES(NEW.id,coalesce(auth.uid(),NEW.author_id),'release.approved');
 ELSIF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
   INSERT INTO calibugan_portal.audit_events(release_id,actor_id,event) VALUES(NEW.id,coalesce(auth.uid(),NEW.author_id),'release.revoked');
 END IF;
 RETURN NEW;
 END $$;

COMMIT;
