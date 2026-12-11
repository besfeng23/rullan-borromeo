BEGIN;
CREATE TABLE IF NOT EXISTS calibugan_portal.discovery_plan_ai_findings (
 invite_id uuid PRIMARY KEY REFERENCES calibugan_portal.discovery_invites(id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL,
 source_revision integer NOT NULL CHECK(source_revision>=0),
 processor text NOT NULL DEFAULT 'chatgpt',
 analysis jsonb NOT NULL CHECK(jsonb_typeof(analysis)='object'),
 processed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE calibugan_portal.discovery_plan_ai_findings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.discovery_plan_ai_findings FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.calibugan_discovery_plan_admin(op text, payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $fn$
DECLARE current_owner uuid; chosen calibugan_portal.discovery_plan_impacts%ROWTYPE;
        decision text; note text; target uuid; updated integer;
BEGIN
 IF NOT calibugan_portal.can_author('live') OR auth.uid() IS NULL
   OR payload IS NULL OR jsonb_typeof(payload)<>'object' THEN
   RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501';
 END IF;
 current_owner:=auth.uid();
 IF op='list' THEN
   RETURN jsonb_build_object(
     'baseline',coalesce((SELECT jsonb_agg(jsonb_build_object('section',section,'title',title,
       'baseline',approved_baseline) ORDER BY section)
       FROM calibugan_portal.discovery_plan_sections),'[]'::jsonb),
     'evidence',coalesce((SELECT jsonb_agg(jsonb_build_object(
       'id',p.id,'inviteId',p.invite_id,'section',p.section,'question',p.question,
       'revision',p.source_revision,'sha256',p.source_sha256,'type',p.evidence_type,
       'status',p.status,'note',p.reviewer_note,'reviewedAt',p.reviewed_at,
       'sourceLabel',inv.label,'submittedAt',inv.submitted_at,
       'answer',coalesce(a.answers->>(p.question::text),''),
       'files',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'mime',m.mime))
        FROM calibugan_portal.discovery_media m WHERE m.invite_id=p.invite_id
          AND m.question=p.question AND m.state='ready'),'[]'::jsonb)
       ) ORDER BY p.created_at,p.section,p.question)
       FROM calibugan_portal.discovery_plan_impacts p
       JOIN calibugan_portal.discovery_invites inv ON inv.id=p.invite_id
       LEFT JOIN calibugan_portal.discovery_answers a ON a.invite_id=p.invite_id
       WHERE p.owner_id=current_owner),'[]'::jsonb),
     'workingPlan',coalesce((SELECT jsonb_agg(jsonb_build_object(
       'id',u.id,'section',u.section,'inviteId',u.source_invite_id,
       'question',u.source_question,'approvedAt',u.approved_at,
       'note',u.reviewer_note,'approvedBy',u.approved_by) ORDER BY u.id)
       FROM calibugan_portal.discovery_plan_updates u WHERE u.owner_id=current_owner),'[]'::jsonb),
     'aiSummaries',coalesce((SELECT jsonb_agg(jsonb_build_object(
       'inviteId',f.invite_id,'sourceRevision',f.source_revision,'processor',f.processor,
       'analysis',f.analysis,'processedAt',f.processed_at)
       ORDER BY f.processed_at) FROM calibugan_portal.discovery_plan_ai_findings f
       WHERE f.owner_id=current_owner),'[]'::jsonb),
     'processing',coalesce((SELECT jsonb_agg(jsonb_build_object(
       'inviteId',j.invite_id,'state',j.state,'revision',j.source_revision,'updatedAt',j.changed_at)
       ORDER BY j.created_at) FROM calibugan_portal.discovery_plan_ai_jobs j
       WHERE j.owner_id=current_owner),'[]'::jsonb)
   );
 ELSIF op='review' THEN
   target:=(payload->>'id')::uuid;
   decision:=payload->>'decision';
   note:=coalesce(payload->>'note','');
   IF decision NOT IN ('accepted','rejected') OR length(note)>2000
     OR note ~ '[[:cntrl:]]' THEN
     RAISE EXCEPTION 'Invalid review' USING ERRCODE='22023';
   END IF;
   SELECT * INTO chosen FROM calibugan_portal.discovery_plan_impacts
    WHERE id=target AND owner_id=current_owner FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE='42501'; END IF;
   IF chosen.status<> 'awaiting_review' THEN
     RAISE EXCEPTION 'Already reviewed' USING ERRCODE='40001';
   END IF;
   UPDATE calibugan_portal.discovery_plan_impacts
   SET status=decision,reviewer_note=note,reviewed_by=current_owner,reviewed_at=clock_timestamp()
   WHERE id=chosen.id;
   IF decision='accepted' THEN
     INSERT INTO calibugan_portal.discovery_plan_updates(
       impact_id,owner_id,section,source_invite_id,source_question,source_sha256,approved_by,reviewer_note
     )
     VALUES(chosen.id,chosen.owner_id,chosen.section,chosen.invite_id,
       chosen.question,chosen.source_sha256,current_owner,note);
   END IF;
   INSERT INTO calibugan_portal.discovery_plan_events(impact_id,actor_id,kind,detail)
   VALUES(chosen.id,current_owner,'evidence.reviewed',jsonb_build_object('decision',decision));
   RETURN jsonb_build_object('updated',true,'decision',decision);
 END IF;
 RAISE EXCEPTION 'Unknown operation' USING ERRCODE='22023';
END $fn$;
REVOKE ALL ON FUNCTION public.calibugan_discovery_plan_admin(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.calibugan_discovery_plan_admin(text,jsonb) TO authenticated;
COMMIT;
