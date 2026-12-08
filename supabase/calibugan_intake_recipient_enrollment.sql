BEGIN;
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
COMMIT;