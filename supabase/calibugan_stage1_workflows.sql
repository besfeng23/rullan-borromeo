BEGIN;

-- Approved definitions are append-only. Creating a version never rewrites a matter.
CREATE TABLE calibugan_portal.workflow_versions (
  id uuid PRIMARY KEY,
  scope text NOT NULL,
  owner_id uuid NOT NULL,
  series_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  previous_id uuid UNIQUE,
  CHECK ((previous_id IS NULL) = (revision = 1)),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 100),
  steps text[] NOT NULL CHECK (cardinality(steps) BETWEEN 1 AND 30),
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (scope, owner_id, series_id, revision),
  UNIQUE (scope, owner_id, series_id, id),
  FOREIGN KEY (scope, owner_id, series_id, previous_id)
    REFERENCES calibugan_portal.workflow_versions(scope, owner_id, series_id, id),
  UNIQUE (scope, owner_id, id),
  FOREIGN KEY (scope, owner_id) REFERENCES calibugan_portal.memberships(scope, user_id),
  FOREIGN KEY (scope, approved_by) REFERENCES calibugan_portal.memberships(scope, user_id)
);

-- Each decision pins one exact definition; earlier pins and explanations survive migration.
CREATE TABLE calibugan_portal.workflow_pins (
  id uuid PRIMARY KEY,
  scope text NOT NULL,
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  prior_id uuid UNIQUE,
  version_id uuid NOT NULL,
  decided_by uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (scope, owner_id, case_id, id),
  FOREIGN KEY (scope, owner_id, case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id),
  FOREIGN KEY (scope, owner_id, version_id) REFERENCES calibugan_portal.workflow_versions(scope,owner_id,id),
  FOREIGN KEY (scope, owner_id, case_id, prior_id) REFERENCES calibugan_portal.workflow_pins(scope,owner_id,case_id,id),
  FOREIGN KEY (scope, decided_by) REFERENCES calibugan_portal.memberships(scope,user_id)
);
CREATE UNIQUE INDEX workflow_initial_pin ON calibugan_portal.workflow_pins(case_id) WHERE prior_id IS NULL;
CREATE INDEX workflow_case_history ON calibugan_portal.workflow_pins(scope,owner_id,case_id,decided_at DESC);
ALTER TABLE calibugan_portal.workflow_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.workflow_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.workflow_versions, calibugan_portal.workflow_pins FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.calibugan_portal_workflow(s text, target uuid, action text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, calibugan_portal, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  staff text;
  original_owner uuid;
  matter_stage text;
  current_pin workflow_pins%ROWTYPE;
  existing_pin workflow_pins%ROWTYPE;
  selected_version workflow_versions%ROWTYPE;
  previous_version workflow_versions%ROWTYPE;
  prior uuid;
  requested uuid;
  selected uuid;
  heading text;
  why text;
  labels text[];
BEGIN
  staff := matter_staff_role(s,target);
  IF staff IS NULL OR staff NOT IN ('owner','lawyer','paralegal') THEN
    RAISE EXCEPTION 'Matter access required' USING ERRCODE='42501';
  END IF;
  IF action='read' THEN
    SELECT owner_id INTO original_owner FROM office_cases WHERE scope=s AND id=target;
  ELSE
    IF staff NOT IN ('owner','lawyer') THEN
      RAISE EXCEPTION 'An assigned lawyer must approve this decision' USING ERRCODE='42501';
    END IF;
    SELECT owner_id,stage INTO original_owner,matter_stage FROM office_cases WHERE scope=s AND id=target FOR UPDATE;
    -- Recheck the grant after any wait for a concurrent matter mutation.
    IF matter_staff_role(s,target) IS DISTINCT FROM staff THEN
      RAISE EXCEPTION 'Matter assignment changed' USING ERRCODE='42501';
    END IF;
  END IF;
  SELECT p.* INTO current_pin FROM workflow_pins p
    WHERE p.case_id=target AND p.scope=s AND NOT EXISTS (SELECT 1 FROM workflow_pins next_pin WHERE next_pin.prior_id=p.id);

  IF action='read' THEN
    RETURN jsonb_build_object(
      'canApprove',staff IN ('owner','lawyer'),
      'canDefine',staff IN ('owner','lawyer'),
      'current',(SELECT jsonb_build_object('pin',current_pin.id,'id',v.id,'title',v.title,'revision',v.revision,'steps',v.steps)
                 FROM workflow_versions v WHERE v.id=current_pin.version_id),
      'versions',CASE WHEN staff IN ('owner','lawyer') THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
                   'id',v.id,'title',v.title,'revision',v.revision,'steps',v.steps,
                   'latest',NOT EXISTS(SELECT 1 FROM workflow_versions n WHERE n.previous_id=v.id))
                   ORDER BY v.title,v.approved_at DESC)
                 FROM workflow_versions v WHERE v.scope=s AND v.owner_id=original_owner),'[]') ELSE '[]'::jsonb END,
      'history',CASE WHEN staff IN ('owner','lawyer') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('pin',p.id,'title',v.title,'revision',v.revision,
                  'date',p.decided_at,'actor',m.display_name,'reason',p.reason) ORDER BY p.decided_at DESC)
                FROM workflow_pins p JOIN workflow_versions v ON v.id=p.version_id
                JOIN memberships m ON m.scope=p.scope AND m.user_id=p.decided_by
                WHERE p.case_id=target AND p.scope=s),'[]') ELSE '[]'::jsonb END);
  END IF;

  IF action IS NULL OR action NOT IN ('define','pin') OR payload IS NULL OR jsonb_typeof(payload)<>'object'
      OR payload->'confirmed' IS DISTINCT FROM 'true'::jsonb OR payload->>'id' IS NULL THEN
    RAISE EXCEPTION 'Explicit approval and request ID required' USING ERRCODE='22023';
  END IF;
  requested := (payload->>'id')::uuid;
  prior := (payload->>'previous')::uuid;
  IF action='define' THEN
    IF jsonb_typeof(payload->'steps') IS DISTINCT FROM 'array' OR jsonb_typeof(payload->'title') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Template name and steps required' USING ERRCODE='22023';
    END IF;
    heading := btrim(payload->>'title');
    IF length(heading) NOT BETWEEN 1 AND 100 OR jsonb_array_length(payload->'steps') NOT BETWEEN 1 AND 30 THEN
      RAISE EXCEPTION 'Invalid template name or step count' USING ERRCODE='22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(payload->'steps') step
               WHERE jsonb_typeof(step)<>'string' OR length(btrim(step #>> '{}')) NOT BETWEEN 1 AND 160) THEN
      RAISE EXCEPTION 'Invalid template step' USING ERRCODE='22023';
    END IF;
    SELECT array_agg(btrim(label) ORDER BY ordinal) INTO labels FROM jsonb_array_elements_text(payload->'steps') WITH ORDINALITY steps(label,ordinal);
    SELECT * INTO selected_version FROM workflow_versions WHERE id=requested;
    IF FOUND THEN
      IF selected_version.scope=s AND selected_version.owner_id=original_owner AND selected_version.approved_by=actor
         AND selected_version.previous_id IS NOT DISTINCT FROM prior AND selected_version.title=heading AND selected_version.steps=labels THEN
        RETURN jsonb_build_object('id',requested);
      END IF;
      RAISE EXCEPTION 'Request changed' USING ERRCODE='40001';
    END IF;
    IF matter_stage<>'engaged' THEN RAISE EXCEPTION 'Active matter required' USING ERRCODE='22023'; END IF;
    IF prior IS NOT NULL THEN
      SELECT * INTO previous_version FROM workflow_versions WHERE id=prior AND scope=s AND owner_id=original_owner FOR UPDATE;
      IF NOT FOUND OR EXISTS (SELECT 1 FROM workflow_versions WHERE previous_id=prior) THEN
        RAISE EXCEPTION 'Template version changed' USING ERRCODE='40001';
      END IF;
    END IF;
    INSERT INTO workflow_versions(id,scope,owner_id,series_id,revision,previous_id,title,steps,approved_by)
      VALUES(requested,s,original_owner,coalesce(previous_version.series_id,requested),coalesce(previous_version.revision,0)+1,prior,heading,labels,actor);
  ELSE
    IF NOT (payload ? 'previous') OR jsonb_typeof(payload->'reason') IS DISTINCT FROM 'string' OR payload->>'version' IS NULL THEN
      RAISE EXCEPTION 'Expected pin, target version and reason required' USING ERRCODE='22023';
    END IF;
    selected := (payload->>'version')::uuid;
    why := btrim(payload->>'reason');
    IF length(why) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Decision reason required' USING ERRCODE='22023'; END IF;
    SELECT * INTO existing_pin FROM workflow_pins WHERE id=requested;
    IF FOUND THEN
      IF existing_pin.scope=s AND existing_pin.case_id=target AND existing_pin.decided_by=actor
         AND existing_pin.prior_id IS NOT DISTINCT FROM prior AND existing_pin.version_id=selected AND existing_pin.reason=why THEN
        RETURN jsonb_build_object('id',requested);
      END IF;
      RAISE EXCEPTION 'Request changed' USING ERRCODE='40001';
    END IF;
    IF matter_stage<>'engaged' THEN RAISE EXCEPTION 'Active matter required' USING ERRCODE='22023'; END IF;
    IF prior IS DISTINCT FROM current_pin.id OR selected IS NOT DISTINCT FROM current_pin.version_id THEN
      RAISE EXCEPTION 'Matter workflow changed' USING ERRCODE='40001';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM workflow_versions WHERE id=selected AND scope=s AND owner_id=original_owner) THEN
      RAISE EXCEPTION 'Unknown template version' USING ERRCODE='42501';
    END IF;
    INSERT INTO workflow_pins(id,scope,owner_id,case_id,prior_id,version_id,decided_by,reason)
      VALUES(requested,s,original_owner,target,prior,selected,actor,why);
  END IF;
  RETURN jsonb_build_object('id',requested);
END;
$$;
REVOKE ALL ON FUNCTION public.calibugan_portal_workflow(text,uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_workflow(text,uuid,text,jsonb) TO authenticated;
COMMIT;
