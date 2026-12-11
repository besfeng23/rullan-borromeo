BEGIN;

-- Calibugan product plan: agreed v3.0 remains frozen. Respondent input is
-- evidence, not an amendment to agreed requirements or a lawyer decision.
CREATE TABLE calibugan_portal.discovery_plan_sections (
  section smallint PRIMARY KEY CHECK(section BETWEEN 1 AND 8),
  plan_key text NOT NULL DEFAULT 'calibugan-v3.0-20261210'
    CHECK(plan_key='calibugan-v3.0-20261210'),
  title text NOT NULL,
  approved_baseline text NOT NULL
);
INSERT INTO calibugan_portal.discovery_plan_sections(section,title,approved_baseline) VALUES
 (1,'Core problem','Identify and verify how new legal and procedural information affects existing work. Customer pain and demand remain hypotheses.'),
 (2,'Users and buyer','Paralegal, supervising lawyer, firm owner/buyer and connector administrator have distinct roles.'),
 (3,'Product definition','Source-first legal work intelligence alongside existing Google Sheets and Workspace, not a replacement.'),
 (4,'MVP scope','One actual government transaction, existing tracker, evidence, supervised work and secure reconciliation. Preserve existing platform features.'),
 (5,'Google Workspace integration','Selected existing Sheets first; explicit file permissions, provenance, mapping and fail-closed write safeguards.'),
 (6,'Lawyer control and citations','Separate original authority, attributed firm observation and lawyer determination. No AI output becomes authority.'),
 (7,'Validation and pilot','Real workflows and an anonymized tracker; time-boxed pilot, safety gates and a paid/no-go decision.'),
 (8,'Risks and open questions','Resolve access, data integrity, agency differences, confidentiality, commercial demand and deployment risks.');
ALTER TABLE calibugan_portal.discovery_plan_sections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.discovery_plan_sections FROM PUBLIC,anon,authenticated;

-- One evidence-linked proposed impact per question/section. Does not contain
-- a second copy of answers or uploaded original media.
CREATE TABLE calibugan_portal.discovery_plan_impacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_id uuid NOT NULL REFERENCES calibugan_portal.discovery_invites(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  section smallint NOT NULL REFERENCES calibugan_portal.discovery_plan_sections(section),
  question smallint NOT NULL CHECK(question BETWEEN 1 AND 5),
  source_revision integer NOT NULL CHECK(source_revision>=0),
  source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_type text NOT NULL DEFAULT 'paralegal_statement'
    CHECK(evidence_type IN ('paralegal_statement','attachment_only')),
  status text NOT NULL DEFAULT 'awaiting_review'
    CHECK(status IN ('awaiting_review','accepted','rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  reviewer_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(invite_id,section,question)
);
CREATE INDEX discovery_plan_impacts_owner ON calibugan_portal.discovery_plan_impacts(owner_id,created_at DESC);
CREATE INDEX discovery_plan_impacts_status ON calibugan_portal.discovery_plan_impacts(status,created_at);
ALTER TABLE calibugan_portal.discovery_plan_impacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.discovery_plan_impacts FROM PUBLIC,anon,authenticated;

-- The working product plan is append-only; approved baseline isn't changed.
-- Every accepted note is attributed to its evidence and approving attorney.
CREATE TABLE calibugan_portal.discovery_plan_updates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  impact_id uuid NOT NULL UNIQUE REFERENCES calibugan_portal.discovery_plan_impacts(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  section smallint NOT NULL REFERENCES calibugan_portal.discovery_plan_sections(section),
  source_invite_id uuid NOT NULL REFERENCES calibugan_portal.discovery_invites(id) ON DELETE RESTRICT,
  source_question smallint NOT NULL CHECK(source_question BETWEEN 1 AND 5),
  source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reviewer_note text NOT NULL DEFAULT ''
);
ALTER TABLE calibugan_portal.discovery_plan_updates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.discovery_plan_updates FROM PUBLIC,anon,authenticated;
CREATE INDEX discovery_plan_updates_owner ON calibugan_portal.discovery_plan_updates(owner_id,section,id DESC);

CREATE TABLE calibugan_portal.discovery_plan_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 impact_id uuid NOT NULL REFERENCES calibugan_portal.discovery_plan_impacts(id) ON DELETE RESTRICT,
 actor_id uuid,
 kind text NOT NULL CHECK(kind IN ('evidence.mapped','evidence.reviewed')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE calibugan_portal.discovery_plan_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.discovery_plan_events FROM PUBLIC,anon,authenticated;

-- Durable model processing queue. It is never represented as "analyzed" until
-- a real authorized model runner saves source-verified output.
CREATE TABLE calibugan_portal.discovery_plan_ai_jobs (
 invite_id uuid PRIMARY KEY REFERENCES calibugan_portal.discovery_invites(id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL,
 source_revision integer NOT NULL CHECK(source_revision>=0),
 state text NOT NULL DEFAULT 'awaiting_processor'
   CHECK(state IN ('awaiting_processor','processing','completed','blocked','failed')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_error_code text
);
ALTER TABLE calibugan_portal.discovery_plan_ai_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.discovery_plan_ai_jobs FROM PUBLIC,anon,authenticated;

-- Optional ChatGPT reviewer synthesis is a separate, unverified evidence layer.
-- The response is never written into an approved legal/product baseline.
CREATE TABLE calibugan_portal.discovery_plan_ai_findings (
 invite_id uuid PRIMARY KEY REFERENCES calibugan_portal.discovery_invites(id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL,
 source_revision integer NOT NULL CHECK(source_revision>=0),
 processor text NOT NULL DEFAULT 'chatgpt',
 analysis jsonb NOT NULL CHECK(jsonb_typeof(analysis)='object'),
 processed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE calibugan_portal.discovery_plan_ai_findings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.discovery_plan_ai_findings FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.discovery_plan_map(inv_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $fn$
DECLARE inv calibugan_portal.discovery_invites%ROWTYPE;
        a calibugan_portal.discovery_answers%ROWTYPE;
        mapped record; answer_text text; media_count integer;
BEGIN
 SELECT * INTO inv FROM calibugan_portal.discovery_invites WHERE id=inv_id;
 IF NOT FOUND OR inv.submitted_at IS NULL THEN RETURN; END IF;
 SELECT * INTO a FROM calibugan_portal.discovery_answers WHERE invite_id=inv.id;
 IF NOT FOUND THEN RETURN; END IF;
 FOR mapped IN SELECT * FROM (VALUES
  (1,4),(1,5),(1,8),
  (2,1),(2,4),(2,7),
  (3,4),(3,6),(3,8),
  (4,4),(4,5),(4,6),
  (5,2),(5,4),(5,6),(5,8)
 ) AS q(question,section) LOOP
   answer_text:=coalesce(a.answers->>(mapped.question::text),'');
   SELECT count(*) INTO media_count FROM calibugan_portal.discovery_media m
    WHERE m.invite_id=inv.id AND m.question=mapped.question AND m.state='ready';
   IF length(btrim(answer_text))>0 OR media_count>0 THEN
     INSERT INTO calibugan_portal.discovery_plan_impacts(
       invite_id,owner_id,section,question,source_revision,source_sha256,evidence_type
     )
     VALUES(inv.id,inv.owner_id,mapped.section,mapped.question,a.revision,
       encode(sha256(convert_to(answer_text,'UTF8')),'hex'),
       CASE WHEN length(btrim(answer_text))>0 THEN 'paralegal_statement' ELSE 'attachment_only' END
     ) ON CONFLICT(invite_id,section,question) DO NOTHING;
   END IF;
 END LOOP;
 INSERT INTO calibugan_portal.discovery_plan_ai_jobs(invite_id,owner_id,source_revision)
 VALUES(inv.id,inv.owner_id,a.revision)
 ON CONFLICT(invite_id) DO NOTHING;
 INSERT INTO calibugan_portal.discovery_plan_events(impact_id,kind,detail)
 SELECT id,'evidence.mapped',jsonb_build_object('section',section,'question',question)
 FROM calibugan_portal.discovery_plan_impacts WHERE invite_id=inv.id
   AND NOT EXISTS(SELECT 1 FROM calibugan_portal.discovery_plan_events e
    WHERE e.impact_id=discovery_plan_impacts.id AND e.kind='evidence.mapped');
END $fn$;
REVOKE ALL ON FUNCTION calibugan_portal.discovery_plan_map(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.discovery_plan_on_submit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $fn$
BEGIN
 IF NEW.submitted_at IS NOT NULL AND OLD.submitted_at IS NULL THEN
    PERFORM calibugan_portal.discovery_plan_map(NEW.id);
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION calibugan_portal.discovery_plan_on_submit() FROM PUBLIC,anon,authenticated;

CREATE TRIGGER discovery_plan_auto_map
AFTER UPDATE OF submitted_at ON calibugan_portal.discovery_invites
FOR EACH ROW WHEN (OLD.submitted_at IS NULL AND NEW.submitted_at IS NOT NULL)
EXECUTE FUNCTION calibugan_portal.discovery_plan_on_submit();

-- Existing submissions get the same mapping, without mutating answers/media.
DO $backfill$
DECLARE r record;
BEGIN
 FOR r IN SELECT id FROM calibugan_portal.discovery_invites WHERE submitted_at IS NOT NULL LOOP
   PERFORM calibugan_portal.discovery_plan_map(r.id);
 END LOOP;
END $backfill$;

CREATE FUNCTION public.calibugan_discovery_plan_admin(op text, payload jsonb DEFAULT '{}'::jsonb)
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
REVOKE ALL ON FUNCTION public.calibugan_discovery_plan_admin(text,jsonb)
FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.calibugan_discovery_plan_admin(text,jsonb) TO authenticated;
COMMIT;
