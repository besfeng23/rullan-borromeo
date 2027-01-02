-- Nomothea: internal paralegal work products and supervising-lawyer review.
-- Additive and isolated from client releases: no recipient is required and nothing is published.
CREATE TABLE IF NOT EXISTS nomothea_portal.paralegal_work_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review','live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL REFERENCES nomothea_portal.office_cases(id) ON DELETE CASCADE,
  product_type text NOT NULL CHECK (product_type IN ('field_report','agency_submission','research_memo','document_draft','internal_client_update','other')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 20000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted_for_review','revision_requested','approved_internal')),
  drafted_by uuid NOT NULL,
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_para_work_products_case_status
  ON nomothea_portal.paralegal_work_products(scope, owner_id, case_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_para_work_products_author
  ON nomothea_portal.paralegal_work_products(scope, drafted_by, updated_at DESC);

CREATE TABLE IF NOT EXISTS nomothea_portal.paralegal_work_product_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_product_id uuid NOT NULL REFERENCES nomothea_portal.paralegal_work_products(id) ON DELETE CASCADE,
  scope text NOT NULL,
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('created','updated','submitted_for_review','revision_requested','approved_internal')),
  from_status text,
  to_status text NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_para_work_product_events_product
  ON nomothea_portal.paralegal_work_product_events(work_product_id, created_at);
ALTER TABLE nomothea_portal.paralegal_work_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE nomothea_portal.paralegal_work_product_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE nomothea_portal.paralegal_work_products FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE nomothea_portal.paralegal_work_product_events FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS paralegal_work_product_events_immutable ON nomothea_portal.paralegal_work_product_events;
CREATE TRIGGER paralegal_work_product_events_immutable
  BEFORE UPDATE OR DELETE ON nomothea_portal.paralegal_work_product_events
  FOR EACH ROW EXECUTE FUNCTION nomothea_portal.block_audit_delete();

-- No direct table policies: all access is through MFA + matter-authorized SECURITY DEFINER RPCs.
CREATE OR REPLACE FUNCTION nomothea_portal.paralegal_work_product_list(s text, target_case uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog','nomothea_portal','pg_temp'
AS $function$
DECLARE v_items jsonb;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(item ORDER BY updated_at DESC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT p.updated_at,
      to_jsonb(p) || jsonb_build_object(
        'file_ref', c.file_ref,
        'case_title', c.title,
        'drafted_by_name', coalesce(nullif(btrim(author.display_name),''),'Staff'),
        'reviewed_by_name', coalesce(nullif(btrim(reviewer.display_name),''),''),
        'is_author', p.drafted_by = auth.uid(),
        'events', coalesce((
          SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at ASC)
          FROM nomothea_portal.paralegal_work_product_events e
          WHERE e.work_product_id = p.id
        ), '[]'::jsonb)
      ) AS item
    FROM nomothea_portal.paralegal_work_products p
    JOIN nomothea_portal.office_cases c ON c.id = p.case_id AND c.scope = p.scope
    LEFT JOIN nomothea_portal.memberships author ON author.scope = p.scope AND author.user_id = p.drafted_by
    LEFT JOIN nomothea_portal.memberships reviewer ON reviewer.scope = p.scope AND reviewer.user_id = p.reviewed_by
    WHERE p.scope = s
      AND (target_case IS NULL OR p.case_id = target_case)
      AND nomothea_portal.can_access_matter(s, p.owner_id, p.case_id)
  ) q;
  RETURN v_items;
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.paralegal_work_product_save(s text, b jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path TO 'pg_catalog','nomothea_portal','pg_temp'
AS $function$
DECLARE
  v_id uuid := nullif(b->>'id','')::uuid;
  v_case uuid := nullif(b->>'case_id','')::uuid;
  v_owner uuid;
  v_type text := coalesce(nullif(btrim(b->>'product_type'),''),'other');
  v_title text := btrim(coalesce(b->>'title',''));
  v_body text := btrim(coalesce(b->>'body',''));
  v_row nomothea_portal.paralegal_work_products%ROWTYPE;
  v_event text;
  v_from text;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  IF v_type NOT IN ('field_report','agency_submission','research_memo','document_draft','internal_client_update','other') THEN
    RAISE EXCEPTION 'Invalid internal work-product type' USING ERRCODE='22023';
  END IF;
  IF char_length(v_title) NOT BETWEEN 1 AND 160 OR char_length(v_body) NOT BETWEEN 1 AND 20000 THEN
    RAISE EXCEPTION 'Enter a heading and work-product content (up to 20,000 characters)' USING ERRCODE='22023';
  END IF;

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_row FROM nomothea_portal.paralegal_work_products
    WHERE id = v_id AND scope = s FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Work product not found' USING ERRCODE='P0002'; END IF;
    IF NOT nomothea_portal.can_access_matter(s, v_row.owner_id, v_row.case_id) THEN
      RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
    END IF;
    IF v_row.drafted_by <> auth.uid() OR v_row.status NOT IN ('draft','revision_requested') THEN
      RAISE EXCEPTION 'Only the author may edit a draft or work returned for revision' USING ERRCODE='42501';
    END IF;
    IF v_case IS NOT NULL AND v_case <> v_row.case_id THEN
      RAISE EXCEPTION 'A work product cannot be moved to another matter' USING ERRCODE='42501';
    END IF;
    v_from := v_row.status;
    UPDATE nomothea_portal.paralegal_work_products
    SET product_type = v_type, title = v_title, body = v_body,
        status = CASE WHEN status = 'revision_requested' THEN 'revision_requested' ELSE 'draft' END,
        updated_at = clock_timestamp()
    WHERE id = v_id RETURNING * INTO v_row;
    v_event := 'updated';
  ELSE
    IF v_case IS NULL THEN RAISE EXCEPTION 'Choose an assigned matter' USING ERRCODE='22023'; END IF;
    SELECT owner_id INTO v_owner FROM nomothea_portal.office_cases WHERE id = v_case AND scope = s;
    IF v_owner IS NULL THEN RAISE EXCEPTION 'Matter not found' USING ERRCODE='P0002'; END IF;
    IF NOT nomothea_portal.can_access_matter(s, v_owner, v_case) THEN
      RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
    END IF;
    INSERT INTO nomothea_portal.paralegal_work_products(scope,owner_id,case_id,product_type,title,body,status,drafted_by)
    VALUES(s,v_owner,v_case,v_type,v_title,v_body,'draft',auth.uid())
    RETURNING * INTO v_row;
    v_event := 'created';
    v_from := NULL;
  END IF;

  INSERT INTO nomothea_portal.paralegal_work_product_events(
    work_product_id,scope,owner_id,case_id,actor_id,event_type,from_status,to_status,note
  ) VALUES(v_row.id,s,v_row.owner_id,v_row.case_id,auth.uid(),v_event,v_from,v_row.status,'');
  INSERT INTO nomothea_portal.office_events(scope,owner_id,case_id,event,reason)
  VALUES(s,v_row.owner_id,v_row.case_id,'work_product.' || v_event,
    'Internal work product "' || v_row.title || '" (' || v_row.product_type || ') ' || v_event || '.');
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.paralegal_work_product_submit(s text, target_product uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path TO 'pg_catalog','nomothea_portal','pg_temp'
AS $function$
DECLARE v_row nomothea_portal.paralegal_work_products%ROWTYPE; v_from text;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_row FROM nomothea_portal.paralegal_work_products
  WHERE id = target_product AND scope = s FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Work product not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s,v_row.owner_id,v_row.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;
  IF v_row.drafted_by <> auth.uid() OR v_row.status NOT IN ('draft','revision_requested') THEN
    RAISE EXCEPTION 'Only the author may submit a draft or revised work product' USING ERRCODE='42501';
  END IF;
  v_from := v_row.status;
  UPDATE nomothea_portal.paralegal_work_products
  SET status='submitted_for_review', submitted_at=clock_timestamp(),
      reviewed_by=NULL, reviewed_at=NULL, review_note='', updated_at=clock_timestamp()
  WHERE id=target_product RETURNING * INTO v_row;
  INSERT INTO nomothea_portal.paralegal_work_product_events(
    work_product_id,scope,owner_id,case_id,actor_id,event_type,from_status,to_status,note
  ) VALUES(v_row.id,s,v_row.owner_id,v_row.case_id,auth.uid(),'submitted_for_review',v_from,v_row.status,'');
  INSERT INTO nomothea_portal.office_events(scope,owner_id,case_id,event,reason)
  VALUES(s,v_row.owner_id,v_row.case_id,'work_product.submitted_for_review',
    'Internal work product "' || v_row.title || '" submitted for supervising Lawyer review.');
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.paralegal_work_product_review(s text, target_product uuid, p_action text, p_note text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path TO 'pg_catalog','nomothea_portal','pg_temp'
AS $function$
DECLARE v_row nomothea_portal.paralegal_work_products%ROWTYPE; v_to text; v_event text; v_note text := left(btrim(coalesce(p_note,'')),2000);
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  IF NOT nomothea_portal.can_author(s) THEN
    RAISE EXCEPTION 'Only supervising lawyers may review paralegal work products' USING ERRCODE='42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('request_revision','approve_internal') THEN
    RAISE EXCEPTION 'Invalid Lawyer review action' USING ERRCODE='22023';
  END IF;
  IF p_action='request_revision' AND char_length(v_note)<3 THEN
    RAISE EXCEPTION 'Provide clear revision instructions' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_row FROM nomothea_portal.paralegal_work_products
  WHERE id=target_product AND scope=s FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Work product not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s,v_row.owner_id,v_row.case_id) THEN
    RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501';
  END IF;
  IF v_row.status <> 'submitted_for_review' THEN
    RAISE EXCEPTION 'Only submitted work products can be reviewed' USING ERRCODE='22023';
  END IF;
  v_to := CASE WHEN p_action='approve_internal' THEN 'approved_internal' ELSE 'revision_requested' END;
  v_event := CASE WHEN p_action='approve_internal' THEN 'approved_internal' ELSE 'revision_requested' END;
  UPDATE nomothea_portal.paralegal_work_products
  SET status=v_to, reviewed_by=auth.uid(), reviewed_at=clock_timestamp(),
      review_note=v_note, updated_at=clock_timestamp()
  WHERE id=target_product RETURNING * INTO v_row;
  INSERT INTO nomothea_portal.paralegal_work_product_events(
    work_product_id,scope,owner_id,case_id,actor_id,event_type,from_status,to_status,note
  ) VALUES(v_row.id,s,v_row.owner_id,v_row.case_id,auth.uid(),v_event,'submitted_for_review',v_to,v_note);
  INSERT INTO nomothea_portal.office_events(scope,owner_id,case_id,event,reason)
  VALUES(s,v_row.owner_id,v_row.case_id,'work_product.' || v_event,
    'Internal work product "' || v_row.title || '" reviewed: ' || coalesce(nullif(v_note,''),v_to) || '.');
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.nomothea_paralegal_work_product_list(s text, target_case uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog','nomothea_portal','pg_temp'
AS $$ SELECT nomothea_portal.paralegal_work_product_list(s,target_case); $$;
CREATE OR REPLACE FUNCTION public.nomothea_paralegal_work_product_save(s text, b jsonb)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog','nomothea_portal','pg_temp'
AS $$ SELECT nomothea_portal.paralegal_work_product_save(s,b); $$;
CREATE OR REPLACE FUNCTION public.nomothea_paralegal_work_product_submit(s text, target_product uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog','nomothea_portal','pg_temp'
AS $$ SELECT nomothea_portal.paralegal_work_product_submit(s,target_product); $$;
CREATE OR REPLACE FUNCTION public.nomothea_paralegal_work_product_review(s text, target_product uuid, p_action text, p_note text DEFAULT '')
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog','nomothea_portal','pg_temp'
AS $$ SELECT nomothea_portal.paralegal_work_product_review(s,target_product,p_action,p_note); $$;

REVOKE ALL ON FUNCTION nomothea_portal.paralegal_work_product_list(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION nomothea_portal.paralegal_work_product_save(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION nomothea_portal.paralegal_work_product_submit(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION nomothea_portal.paralegal_work_product_review(text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.nomothea_paralegal_work_product_list(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.nomothea_paralegal_work_product_save(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.nomothea_paralegal_work_product_submit(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.nomothea_paralegal_work_product_review(text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION nomothea_portal.paralegal_work_product_list(text,uuid) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION nomothea_portal.paralegal_work_product_save(text,jsonb) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION nomothea_portal.paralegal_work_product_submit(text,uuid) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION nomothea_portal.paralegal_work_product_review(text,uuid,text,text) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.nomothea_paralegal_work_product_list(text,uuid) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.nomothea_paralegal_work_product_save(text,jsonb) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.nomothea_paralegal_work_product_submit(text,uuid) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.nomothea_paralegal_work_product_review(text,uuid,text,text) TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
