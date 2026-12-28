
-- Rullan-Borromeo Law: Module D — Configurable 10-Question Case Tracker
-- Versioned templates ensure historical answers survive template revisions.

CREATE TABLE IF NOT EXISTS calibugan_portal.tracker_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key text NOT NULL UNIQUE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS calibugan_portal.tracker_template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES calibugan_portal.tracker_templates(id) ON DELETE RESTRICT,
  version_number integer NOT NULL CHECK (version_number >= 1),
  label text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  is_current boolean NOT NULL DEFAULT true,
  UNIQUE (template_id, version_number)
);

CREATE TABLE IF NOT EXISTS calibugan_portal.tracker_template_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES calibugan_portal.tracker_template_versions(id) ON DELETE RESTRICT,
  question_number smallint NOT NULL CHECK (question_number >= 1),
  question_text text NOT NULL CHECK (length(btrim(question_text)) BETWEEN 1 AND 500),
  requires_evidence boolean NOT NULL DEFAULT false,
  UNIQUE (version_id, question_number)
);

CREATE TABLE IF NOT EXISTS calibugan_portal.matter_tracker_instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  template_version_id uuid NOT NULL REFERENCES calibugan_portal.tracker_template_versions(id) ON DELETE RESTRICT,
  lawyer_approved_by uuid,
  lawyer_approved_at timestamptz,
  approval_note text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (scope, case_id, template_version_id),
  FOREIGN KEY (scope, owner_id, case_id) REFERENCES calibugan_portal.office_cases(scope, owner_id, id)
);

CREATE TABLE IF NOT EXISTS calibugan_portal.matter_tracker_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id uuid NOT NULL REFERENCES calibugan_portal.matter_tracker_instances(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES calibugan_portal.tracker_template_questions(id) ON DELETE RESTRICT,
  answer_text text NOT NULL DEFAULT '',
  supporting_notes text NOT NULL DEFAULT '',
  evidence_ref text,
  status text NOT NULL DEFAULT 'incomplete' CHECK (status IN ('incomplete', 'pending_verification', 'verified', 'not_applicable')),
  responsible_user_id uuid,
  verified_by uuid,
  verified_at timestamptz,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (instance_id, question_id)
);

CREATE TABLE IF NOT EXISTS calibugan_portal.matter_tracker_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  instance_id uuid NOT NULL REFERENCES calibugan_portal.matter_tracker_instances(id) ON DELETE CASCADE,
  question_id uuid,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('initialized', 'answer_saved', 'answer_verified', 'tracker_approved')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

DROP TRIGGER IF EXISTS trg_immutable_tracker_events ON calibugan_portal.matter_tracker_events;
CREATE TRIGGER trg_immutable_tracker_events
  BEFORE UPDATE OR DELETE ON calibugan_portal.matter_tracker_events
  FOR EACH ROW EXECUTE FUNCTION calibugan_portal.block_audit_delete();

ALTER TABLE calibugan_portal.tracker_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.tracker_template_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.tracker_template_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.matter_tracker_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.matter_tracker_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.matter_tracker_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON calibugan_portal.tracker_templates,
  calibugan_portal.tracker_template_versions,
  calibugan_portal.tracker_template_questions,
  calibugan_portal.matter_tracker_instances,
  calibugan_portal.matter_tracker_answers,
  calibugan_portal.matter_tracker_events
  FROM PUBLIC, anon, authenticated;

-- Seed the canonical 10-question operational tracker template (v1)
DO $$
DECLARE
  v_tpl uuid;
  v_ver uuid;
BEGIN
  INSERT INTO calibugan_portal.tracker_templates(template_key, name, description)
  VALUES (
    'rb_operational_10q',
    'Rullan-Borromeo 10-Question Matter Readiness Tracker',
    'Operational checklist to surface missing information and next steps. Readiness indicator does not imply legal certainty or guaranteed outcome.'
  )
  ON CONFLICT (template_key) DO UPDATE SET name = EXCLUDED.name
  RETURNING id INTO v_tpl;

  INSERT INTO calibugan_portal.tracker_template_versions(template_id, version_number, label, is_current)
  VALUES (v_tpl, 1, 'v1.0 — Standard 10 Operational Questions', true)
  ON CONFLICT (template_id, version_number) DO UPDATE SET label = EXCLUDED.label
  RETURNING id INTO v_ver;

  INSERT INTO calibugan_portal.tracker_template_questions(version_id, question_number, question_text, requires_evidence) VALUES
    (v_ver, 1, 'What is the client''s objective and requested outcome?', false),
    (v_ver, 2, 'Who are the relevant parties, counterparties, and stakeholders?', false),
    (v_ver, 3, 'What is the current legal or administrative status of the matter?', true),
    (v_ver, 4, 'Which agencies, courts, offices, or institutions are involved?', false),
    (v_ver, 5, 'What documents and evidence have been received?', true),
    (v_ver, 6, 'What documents, information, or evidence are still missing?', false),
    (v_ver, 7, 'What deadlines, hearings, appointments, or statutory periods may apply?', true),
    (v_ver, 8, 'Who is responsible for each outstanding action?', false),
    (v_ver, 9, 'What submissions, approvals, responses, or follow-ups are pending?', true),
    (v_ver, 10, 'What are the immediate next steps, risks, and matters requiring lawyer decisions?', false)
  ON CONFLICT (version_id, question_number) DO NOTHING;
END $$;

-- Initialize tracker instance for a matter using current template version
CREATE OR REPLACE FUNCTION calibugan_portal.tracker_init_for_matter(s text, target_case uuid, p_template_key text DEFAULT 'rb_operational_10q')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  v_owner uuid;
  v_ver uuid;
  v_inst uuid;
BEGIN
  SELECT owner_id INTO v_owner FROM calibugan_portal.office_cases WHERE id = target_case AND scope = s;
  IF v_owner IS NULL OR NOT calibugan_portal.can_access_matter(s, v_owner, target_case) THEN
    RAISE EXCEPTION 'Matter unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT v.id INTO v_ver
  FROM calibugan_portal.tracker_template_versions v
  JOIN calibugan_portal.tracker_templates t ON t.id = v.template_id
  WHERE t.template_key = p_template_key AND v.is_current = true
  ORDER BY v.version_number DESC LIMIT 1;

  IF v_ver IS NULL THEN RAISE EXCEPTION 'Template not found' USING ERRCODE = '22023'; END IF;

  INSERT INTO calibugan_portal.matter_tracker_instances(scope, owner_id, case_id, template_version_id)
  VALUES (s, v_owner, target_case, v_ver)
  ON CONFLICT (scope, case_id, template_version_id) DO UPDATE SET updated_at = clock_timestamp()
  RETURNING id INTO v_inst;

  INSERT INTO calibugan_portal.matter_tracker_answers(instance_id, question_id, status)
  SELECT v_inst, q.id, 'incomplete'
  FROM calibugan_portal.tracker_template_questions q
  WHERE q.version_id = v_ver
  ON CONFLICT (instance_id, question_id) DO NOTHING;

  INSERT INTO calibugan_portal.matter_tracker_events(instance_id, actor_id, event_type)
  VALUES (v_inst, u, 'initialized');

  RETURN jsonb_build_object('instance_id', v_inst, 'template_version_id', v_ver);
END;
$$;

-- Save / update answer (resets lawyer approval if changed)
CREATE OR REPLACE FUNCTION calibugan_portal.tracker_save_answer(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  inst calibugan_portal.matter_tracker_instances%ROWTYPE;
  v_qid uuid := (b->>'question_id')::uuid;
  v_status text := coalesce(nullif(b->>'status', ''), 'pending_verification');
BEGIN
  SELECT * INTO inst FROM calibugan_portal.matter_tracker_instances WHERE id = (b->>'instance_id')::uuid AND scope = s;
  IF NOT FOUND OR NOT calibugan_portal.can_access_matter(s, inst.owner_id, inst.case_id) THEN
    RAISE EXCEPTION 'Tracker unavailable or unauthorized' USING ERRCODE = '42501';
  END IF;
  IF v_status = 'verified' AND NOT calibugan_portal.is_firm_lawyer(s, inst.owner_id) THEN
    RAISE EXCEPTION 'Only an authorized lawyer can mark a tracker answer verified' USING ERRCODE = '42501';
  END IF;

  INSERT INTO calibugan_portal.matter_tracker_answers(
    instance_id, question_id, answer_text, supporting_notes, evidence_ref,
    status, responsible_user_id, verified_by, verified_at, updated_by, updated_at
  ) VALUES (
    inst.id, v_qid, coalesce(btrim(b->>'answer_text'), ''),
    coalesce(btrim(b->>'supporting_notes'), ''), nullif(btrim(b->>'evidence_ref'), ''),
    v_status, nullif(b->>'responsible_user_id', '')::uuid,
    CASE WHEN v_status = 'verified' THEN u ELSE NULL END,
    CASE WHEN v_status = 'verified' THEN clock_timestamp() ELSE NULL END,
    u, clock_timestamp()
  )
  ON CONFLICT (instance_id, question_id) DO UPDATE SET
    answer_text = EXCLUDED.answer_text,
    supporting_notes = EXCLUDED.supporting_notes,
    evidence_ref = EXCLUDED.evidence_ref,
    status = EXCLUDED.status,
    responsible_user_id = EXCLUDED.responsible_user_id,
    verified_by = CASE WHEN EXCLUDED.status = 'verified' THEN u ELSE NULL END,
    verified_at = CASE WHEN EXCLUDED.status = 'verified' THEN clock_timestamp() ELSE NULL END,
    updated_by = u,
    updated_at = clock_timestamp();

  -- Any edit after lawyer approval clears approval so it must be re-reviewed
  UPDATE calibugan_portal.matter_tracker_instances
  SET lawyer_approved_by = NULL, lawyer_approved_at = NULL, updated_at = clock_timestamp()
  WHERE id = inst.id;

  INSERT INTO calibugan_portal.matter_tracker_events(instance_id, question_id, actor_id, event_type, detail)
  VALUES (inst.id, v_qid, u, CASE WHEN v_status = 'verified' THEN 'answer_verified' ELSE 'answer_saved' END,
    jsonb_build_object('status', v_status));

  RETURN jsonb_build_object('instance_id', inst.id, 'question_id', v_qid, 'status', v_status);
END;
$$;

-- Lawyer approves completed tracker instance
CREATE OR REPLACE FUNCTION calibugan_portal.tracker_approve_matter(s text, target_instance uuid, p_note text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  inst calibugan_portal.matter_tracker_instances%ROWTYPE;
BEGIN
  SELECT * INTO inst FROM calibugan_portal.matter_tracker_instances WHERE id = target_instance AND scope = s FOR UPDATE;
  IF NOT FOUND OR NOT calibugan_portal.is_firm_lawyer(s, inst.owner_id) THEN
    RAISE EXCEPTION 'Only an authorized lawyer can approve a case tracker' USING ERRCODE = '42501';
  END IF;

  UPDATE calibugan_portal.matter_tracker_instances
  SET lawyer_approved_by = u, lawyer_approved_at = clock_timestamp(),
      approval_note = btrim(coalesce(p_note, '')), updated_at = clock_timestamp()
  WHERE id = target_instance;

  INSERT INTO calibugan_portal.matter_tracker_events(instance_id, actor_id, event_type, detail)
  VALUES (target_instance, u, 'tracker_approved', jsonb_build_object('note', btrim(coalesce(p_note, ''))));

  RETURN jsonb_build_object('instance_id', target_instance, 'approved', true);
END;
$$;

REVOKE ALL ON FUNCTION calibugan_portal.tracker_init_for_matter(text, uuid, text),
  calibugan_portal.tracker_save_answer(text, jsonb),
  calibugan_portal.tracker_approve_matter(text, uuid, text)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION calibugan_portal.tracker_init_for_matter(text, uuid, text),
  calibugan_portal.tracker_save_answer(text, jsonb),
  calibugan_portal.tracker_approve_matter(text, uuid, text)
  TO authenticated;
