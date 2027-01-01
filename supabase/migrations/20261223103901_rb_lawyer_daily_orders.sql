
-- Rullan-Borromeo Law: Module B — Lawyer Daily Orders
-- Formal daily instructions with immutable original instruction text and append-only audit history.

CREATE TABLE IF NOT EXISTS calibugan_portal.daily_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  workstream_id uuid,
  issuing_lawyer_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  instruction_text text NOT NULL CHECK (length(btrim(instruction_text)) BETWEEN 1 AND 10000),
  instruction_sha256 text NOT NULL,
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  issue_date date NOT NULL DEFAULT current_date,
  deadline_at timestamptz,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft',
    'issued',
    'acknowledged',
    'in_progress',
    'awaiting_clarification',
    'submitted_for_review',
    'returned_for_correction',
    'completed',
    'cancelled'
  )),
  version_number integer NOT NULL DEFAULT 1,
  completion_evidence text,
  issued_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (scope, owner_id, case_id) REFERENCES calibugan_portal.office_cases(scope, owner_id, id),
  FOREIGN KEY (scope, issuing_lawyer_id) REFERENCES calibugan_portal.memberships(scope, user_id),
  FOREIGN KEY (scope, owner_id, case_id, workstream_id)
    REFERENCES calibugan_portal.agency_workstreams(scope, owner_id, case_id, id)
);

CREATE INDEX IF NOT EXISTS idx_daily_orders_owner_status
  ON calibugan_portal.daily_orders (scope, owner_id, status, deadline_at);
CREATE INDEX IF NOT EXISTS idx_daily_orders_case
  ON calibugan_portal.daily_orders (scope, owner_id, case_id);

CREATE TABLE IF NOT EXISTS calibugan_portal.daily_order_assignees (
  order_id uuid NOT NULL REFERENCES calibugan_portal.daily_orders(id) ON DELETE CASCADE,
  scope text NOT NULL,
  user_id uuid NOT NULL,
  acknowledged_at timestamptz,
  assignee_status text NOT NULL DEFAULT 'pending' CHECK (assignee_status IN (
    'pending', 'acknowledged', 'in_progress', 'awaiting_clarification', 'submitted_for_review', 'completed'
  )),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (order_id, user_id),
  FOREIGN KEY (scope, user_id) REFERENCES calibugan_portal.memberships(scope, user_id)
);

CREATE TABLE IF NOT EXISTS calibugan_portal.daily_order_updates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES calibugan_portal.daily_orders(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  update_type text NOT NULL CHECK (update_type IN (
    'created', 'issued', 'revised', 'acknowledged', 'progress',
    'clarification_requested', 'clarification_answered', 'submitted_for_review',
    'returned_for_correction', 'completed', 'cancelled', 'attachment_added'
  )),
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 5000),
  previous_status text,
  new_status text,
  evidence_ref text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_daily_order_updates_order
  ON calibugan_portal.daily_order_updates (order_id, created_at ASC);

CREATE OR REPLACE FUNCTION calibugan_portal.stamp_daily_order_hash()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.instruction_sha256 := encode(sha256(convert_to(NEW.instruction_text, 'UTF8')), 'hex');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_daily_order_hash ON calibugan_portal.daily_orders;
CREATE TRIGGER trg_stamp_daily_order_hash
  BEFORE INSERT ON calibugan_portal.daily_orders
  FOR EACH ROW EXECUTE FUNCTION calibugan_portal.stamp_daily_order_hash();

CREATE OR REPLACE FUNCTION calibugan_portal.protect_issued_daily_order()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status <> 'draft' AND NEW.instruction_text IS DISTINCT FROM OLD.instruction_text THEN
    RAISE EXCEPTION 'Original Daily Order instruction is immutable once issued; record revisions in history or issue a new order' USING ERRCODE = '42501';
  END IF;
  IF OLD.issuing_lawyer_id IS DISTINCT FROM NEW.issuing_lawyer_id THEN
    RAISE EXCEPTION 'Issuing lawyer cannot be changed' USING ERRCODE = '42501';
  END IF;
  NEW.instruction_sha256 := encode(sha256(convert_to(NEW.instruction_text, 'UTF8')), 'hex');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_issued_daily_order ON calibugan_portal.daily_orders;
CREATE TRIGGER trg_protect_issued_daily_order
  BEFORE UPDATE ON calibugan_portal.daily_orders
  FOR EACH ROW EXECUTE FUNCTION calibugan_portal.protect_issued_daily_order();

CREATE OR REPLACE FUNCTION calibugan_portal.block_audit_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Append-only history records cannot be modified or deleted' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_daily_order_updates ON calibugan_portal.daily_order_updates;
CREATE TRIGGER trg_immutable_daily_order_updates
  BEFORE UPDATE OR DELETE ON calibugan_portal.daily_order_updates
  FOR EACH ROW EXECUTE FUNCTION calibugan_portal.block_audit_delete();

ALTER TABLE calibugan_portal.daily_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.daily_order_assignees ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.daily_order_updates ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON calibugan_portal.daily_orders,
  calibugan_portal.daily_order_assignees,
  calibugan_portal.daily_order_updates
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION calibugan_portal.daily_order_create(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  v_owner uuid;
  v_case uuid := (b->>'case_id')::uuid;
  v_id uuid := coalesce((b->>'id')::uuid, gen_random_uuid());
  v_issue boolean := coalesce((b->>'issue_now')::boolean, true);
  v_assignee jsonb;
BEGIN
  SELECT owner_id INTO v_owner FROM calibugan_portal.office_cases WHERE id = v_case AND scope = s;
  IF v_owner IS NULL OR NOT calibugan_portal.is_firm_lawyer(s, v_owner) THEN
    RAISE EXCEPTION 'Only an authorized lawyer can create or issue Daily Orders' USING ERRCODE = '42501';
  END IF;

  INSERT INTO calibugan_portal.daily_orders(
    id, scope, owner_id, case_id, workstream_id, issuing_lawyer_id,
    title, instruction_text, instruction_sha256, priority, issue_date, deadline_at, status, issued_at
  ) VALUES (
    v_id, s, v_owner, v_case, nullif(b->>'workstream_id', '')::uuid, u,
    btrim(b->>'title'), btrim(b->>'instruction_text'),
    encode(sha256(convert_to(btrim(b->>'instruction_text'), 'UTF8')), 'hex'),
    coalesce(b->>'priority', 'normal'),
    coalesce(nullif(b->>'issue_date', '')::date, current_date),
    nullif(b->>'deadline_at', '')::timestamptz,
    CASE WHEN v_issue THEN 'issued' ELSE 'draft' END,
    CASE WHEN v_issue THEN clock_timestamp() ELSE NULL END
  );

  IF jsonb_typeof(b->'assignee_ids') = 'array' THEN
    FOR v_assignee IN SELECT * FROM jsonb_array_elements(b->'assignee_ids') LOOP
      INSERT INTO calibugan_portal.daily_order_assignees(order_id, scope, user_id)
      VALUES (v_id, s, (v_assignee #>> '{}')::uuid)
      ON CONFLICT DO NOTHING;
    END LOOP;
  END IF;

  INSERT INTO calibugan_portal.daily_order_updates(order_id, actor_id, update_type, note, new_status)
  VALUES (v_id, u, CASE WHEN v_issue THEN 'issued' ELSE 'created' END, btrim(b->>'title'), CASE WHEN v_issue THEN 'issued' ELSE 'draft' END);

  RETURN jsonb_build_object('id', v_id, 'status', CASE WHEN v_issue THEN 'issued' ELSE 'draft' END);
END;
$$;

CREATE OR REPLACE FUNCTION calibugan_portal.daily_order_acknowledge(s text, target_order uuid, p_note text DEFAULT 'Acknowledged')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  o calibugan_portal.daily_orders%ROWTYPE;
BEGIN
  IF NOT calibugan_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO o FROM calibugan_portal.daily_orders WHERE id = target_order AND scope = s FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Daily Order not found' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM calibugan_portal.daily_order_assignees WHERE order_id = target_order AND user_id = u) THEN
    RAISE EXCEPTION 'Not assigned to this Daily Order' USING ERRCODE = '42501';
  END IF;
  IF o.status NOT IN ('issued', 'acknowledged', 'in_progress', 'returned_for_correction') THEN
    RAISE EXCEPTION 'Order cannot be acknowledged in current status' USING ERRCODE = '22023';
  END IF;

  UPDATE calibugan_portal.daily_order_assignees
  SET acknowledged_at = coalesce(acknowledged_at, clock_timestamp()),
      assignee_status = 'acknowledged', updated_at = clock_timestamp()
  WHERE order_id = target_order AND user_id = u;

  UPDATE calibugan_portal.daily_orders
  SET status = CASE WHEN status = 'issued' THEN 'acknowledged' ELSE status END,
      updated_at = clock_timestamp()
  WHERE id = target_order;

  INSERT INTO calibugan_portal.daily_order_updates(order_id, actor_id, update_type, note, previous_status, new_status)
  VALUES (target_order, u, 'acknowledged', coalesce(nullif(btrim(p_note), ''), 'Acknowledged'), o.status, CASE WHEN o.status = 'issued' THEN 'acknowledged' ELSE o.status END);

  RETURN jsonb_build_object('id', target_order, 'acknowledged', true);
END;
$$;

CREATE OR REPLACE FUNCTION calibugan_portal.daily_order_update(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE
  u uuid := auth.uid();
  o calibugan_portal.daily_orders%ROWTYPE;
  v_id uuid := (b->>'order_id')::uuid;
  v_type text := b->>'update_type';
  v_is_lawyer boolean;
  v_next_status text;
BEGIN
  IF NOT calibugan_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO o FROM calibugan_portal.daily_orders WHERE id = v_id AND scope = s FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Daily Order not found' USING ERRCODE = '42501'; END IF;
  v_is_lawyer := calibugan_portal.is_firm_lawyer(s, o.owner_id);

  IF NOT v_is_lawyer AND NOT EXISTS (SELECT 1 FROM calibugan_portal.daily_order_assignees WHERE order_id = v_id AND user_id = u) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF v_type IN ('completed', 'cancelled', 'returned_for_correction', 'issued', 'revised') AND NOT v_is_lawyer THEN
    RAISE EXCEPTION 'Only an authorized lawyer may approve completion, return, cancel, or revise a Daily Order' USING ERRCODE = '42501';
  END IF;

  v_next_status := CASE v_type
    WHEN 'issued' THEN 'issued'
    WHEN 'progress' THEN 'in_progress'
    WHEN 'clarification_requested' THEN 'awaiting_clarification'
    WHEN 'clarification_answered' THEN 'in_progress'
    WHEN 'submitted_for_review' THEN 'submitted_for_review'
    WHEN 'returned_for_correction' THEN 'returned_for_correction'
    WHEN 'completed' THEN 'completed'
    WHEN 'cancelled' THEN 'cancelled'
    ELSE o.status
  END;

  UPDATE calibugan_portal.daily_orders SET
    status = v_next_status,
    completion_evidence = coalesce(nullif(btrim(b->>'evidence_ref'), ''), completion_evidence),
    completed_at = CASE WHEN v_next_status = 'completed' THEN clock_timestamp() ELSE completed_at END,
    cancelled_at = CASE WHEN v_next_status = 'cancelled' THEN clock_timestamp() ELSE cancelled_at END,
    updated_at = clock_timestamp()
  WHERE id = v_id;

  INSERT INTO calibugan_portal.daily_order_updates(order_id, actor_id, update_type, note, previous_status, new_status, evidence_ref)
  VALUES (v_id, u, v_type, btrim(b->>'note'), o.status, v_next_status, nullif(btrim(b->>'evidence_ref'), ''));

  RETURN jsonb_build_object('id', v_id, 'status', v_next_status);
END;
$$;

CREATE OR REPLACE FUNCTION calibugan_portal.lawyer_daily_overview(s text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'calibugan_portal', 'pg_temp'
AS $$
DECLARE u uuid := auth.uid();
BEGIN
  IF NOT calibugan_portal.can_author(s) THEN
    RAISE EXCEPTION 'Lawyer access required' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'total_active', count(*) FILTER (WHERE status NOT IN ('completed', 'cancelled')),
      'unacknowledged', count(*) FILTER (WHERE status = 'issued'),
      'overdue', count(*) FILTER (WHERE deadline_at < now() AND status NOT IN ('completed', 'cancelled')),
      'awaiting_clarification', count(*) FILTER (WHERE status = 'awaiting_clarification'),
      'submitted_for_review', count(*) FILTER (WHERE status = 'submitted_for_review')
    )
    FROM calibugan_portal.daily_orders
    WHERE scope = s AND owner_id = u
  );
END;
$$;

REVOKE ALL ON FUNCTION calibugan_portal.daily_order_create(text, jsonb),
  calibugan_portal.daily_order_acknowledge(text, uuid, text),
  calibugan_portal.daily_order_update(text, jsonb),
  calibugan_portal.lawyer_daily_overview(text)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION calibugan_portal.daily_order_create(text, jsonb),
  calibugan_portal.daily_order_acknowledge(text, uuid, text),
  calibugan_portal.daily_order_update(text, jsonb),
  calibugan_portal.lawyer_daily_overview(text)
  TO authenticated;
