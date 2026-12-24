-- ============================================================================
-- PHASE 4 & 5: Controlled Client Visibility ("Capture Once, Promote Upward"),
-- 4-Panel Client Progress Portal, Read-Only Google Sheets Reconciliation,
-- Opt-In PII-Masked Source-First AI Assist Audit, and Extended export_matter
-- ============================================================================

CREATE TABLE IF NOT EXISTS nomothea_portal.client_update_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_kind text NOT NULL DEFAULT 'manual' CHECK (source_kind IN ('manual', 'field_log', 'workstream', 'checklist_item')),
  source_id uuid,
  release_kind text NOT NULL DEFAULT 'update' CHECK (release_kind IN ('update', 'milestone', 'fee', 'document')),
  title text NOT NULL CHECK (char_length(btrim(title)) > 0),
  body text NOT NULL CHECK (char_length(btrim(body)) > 0),
  client_action_required boolean NOT NULL DEFAULT false,
  due_date date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_lawyer_approval', 'published', 'rejected')),
  drafted_by uuid NOT NULL,
  reviewed_by uuid,
  review_note text,
  published_release_id uuid REFERENCES nomothea_portal.releases(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT client_update_drafts_case_fkey FOREIGN KEY (scope, owner_id, case_id)
    REFERENCES nomothea_portal.office_cases(scope, owner_id, id) ON DELETE CASCADE
);

ALTER TABLE nomothea_portal.client_update_drafts ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_cud_case ON nomothea_portal.client_update_drafts (scope, owner_id, case_id);
CREATE INDEX IF NOT EXISTS idx_cud_recipient ON nomothea_portal.client_update_drafts (recipient_id);
CREATE INDEX IF NOT EXISTS idx_cud_published_release ON nomothea_portal.client_update_drafts (published_release_id);

CREATE TABLE IF NOT EXISTS nomothea_portal.sheet_sync_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  spreadsheet_id text NOT NULL,
  sheet_name text NOT NULL,
  sync_mode text NOT NULL DEFAULT 'read_only' CHECK (sync_mode = 'read_only'),
  last_synced_at timestamptz,
  last_row_count integer NOT NULL DEFAULT 0,
  last_checksum text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT sheet_sync_sources_owner_fkey FOREIGN KEY (scope, owner_id)
    REFERENCES nomothea_portal.memberships(scope, user_id),
  UNIQUE (scope, owner_id, spreadsheet_id, sheet_name)
);

CREATE TABLE IF NOT EXISTS nomothea_portal.sheet_reconciliation_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  source_id uuid NOT NULL REFERENCES nomothea_portal.sheet_sync_sources(id) ON DELETE CASCADE,
  case_id uuid,
  row_number integer NOT NULL CHECK (row_number > 0),
  external_ref text NOT NULL,
  sheet_status text NOT NULL DEFAULT '',
  nomothea_status text NOT NULL DEFAULT '',
  discrepancy_kind text NOT NULL DEFAULT 'matched' CHECK (discrepancy_kind IN ('matched', 'status_mismatch', 'missing_in_nomothea', 'missing_in_sheet', 'date_mismatch')),
  diff_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  resolution_state text NOT NULL DEFAULT 'open' CHECK (resolution_state IN ('open', 'accepted_nomothea', 'updated_from_sheet', 'dismissed')),
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT sheet_recon_case_fkey FOREIGN KEY (scope, owner_id, case_id)
    REFERENCES nomothea_portal.office_cases(scope, owner_id, id) ON DELETE SET NULL
);

ALTER TABLE nomothea_portal.sheet_sync_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE nomothea_portal.sheet_reconciliation_rows ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_sss_owner ON nomothea_portal.sheet_sync_sources (scope, owner_id);
CREATE INDEX IF NOT EXISTS idx_srr_source ON nomothea_portal.sheet_reconciliation_rows (source_id);
CREATE INDEX IF NOT EXISTS idx_srr_case ON nomothea_portal.sheet_reconciliation_rows (scope, owner_id, case_id);

CREATE TABLE IF NOT EXISTS nomothea_portal.ai_assist_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  assist_kind text NOT NULL CHECK (assist_kind IN ('status_summary_draft', 'field_log_digest', 'client_update_draft', 'checklist_gap_check')),
  pii_redactions_count integer NOT NULL DEFAULT 0 CHECK (pii_redactions_count >= 0),
  source_citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  draft_badge text NOT NULL DEFAULT 'AI-Assisted Draft — Unreviewed' CHECK (draft_badge = 'AI-Assisted Draft — Unreviewed'),
  output_sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ai_assist_case_fkey FOREIGN KEY (scope, owner_id, case_id)
    REFERENCES nomothea_portal.office_cases(scope, owner_id, id) ON DELETE CASCADE
);

ALTER TABLE nomothea_portal.ai_assist_audit_logs ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_ai_assist_case ON nomothea_portal.ai_assist_audit_logs (scope, owner_id, case_id);

CREATE OR REPLACE FUNCTION nomothea_portal.client_draft_create(s text, b jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_case uuid := (b->>'case_id')::uuid;
  v_owner uuid;
  v_recipient uuid;
  v_row nomothea_portal.client_update_drafts%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT owner_id, recipient_id INTO v_owner, v_recipient FROM nomothea_portal.office_cases WHERE id = v_case AND scope = s;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'Matter not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_owner, v_case) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;
  v_recipient := coalesce(nullif(b->>'recipient_id', '')::uuid, v_recipient);
  IF v_recipient IS NULL THEN RAISE EXCEPTION 'Matter has no linked client recipient' USING ERRCODE='22023'; END IF;

  INSERT INTO nomothea_portal.client_update_drafts (scope, owner_id, case_id, recipient_id, source_kind, source_id, release_kind, title, body, client_action_required, due_date, status, drafted_by)
  VALUES (s, v_owner, v_case, v_recipient, coalesce(nullif(b->>'source_kind', ''), 'manual'), nullif(b->>'source_id', '')::uuid, coalesce(nullif(b->>'release_kind', ''), 'update'), btrim(b->>'title'), btrim(b->>'body'), coalesce((b->>'client_action_required')::boolean, false), nullif(b->>'due_date', '')::date, 'pending_lawyer_approval', auth.uid())
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.client_draft_list(s text, target_case uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(to_jsonb(d) || jsonb_build_object('case_title', c.title, 'file_ref', c.file_ref, 'drafted_by_name', m.display_name) ORDER BY d.created_at DESC), '[]'::jsonb)
  FROM nomothea_portal.client_update_drafts d
  JOIN nomothea_portal.office_cases c ON c.scope = d.scope AND c.owner_id = d.owner_id AND c.id = d.case_id
  LEFT JOIN nomothea_portal.memberships m ON m.scope = d.scope AND m.user_id = d.drafted_by
  WHERE d.scope = s AND (target_case IS NULL OR d.case_id = target_case) AND nomothea_portal.can_access_matter(s, d.owner_id, d.case_id);
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.client_draft_approve_and_publish(s text, target_draft uuid, p_review_note text DEFAULT '')
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_d nomothea_portal.client_update_drafts%ROWTYPE;
  v_case_title text;
  v_rel_id uuid;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_d FROM nomothea_portal.client_update_drafts WHERE id = target_draft AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Client draft not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_publish_release(s, v_d.owner_id, v_d.case_id) THEN
    RAISE EXCEPTION 'Only supervising lawyers may approve and publish client updates (CPRA)' USING ERRCODE='42501';
  END IF;
  IF v_d.status = 'published' THEN RAISE EXCEPTION 'Draft already published' USING ERRCODE='23505'; END IF;

  SELECT title INTO v_case_title FROM nomothea_portal.office_cases WHERE id = v_d.case_id AND scope = s;
  INSERT INTO nomothea_portal.releases (scope, author_id, recipient_id, kind, matter_label, title, body, release_date, case_id)
  VALUES (s, v_d.owner_id, v_d.recipient_id, v_d.release_kind, coalesce(v_case_title, 'Rullan-Borromeo Law Matter'), v_d.title, v_d.body, v_d.due_date, v_d.case_id)
  RETURNING id INTO v_rel_id;

  UPDATE nomothea_portal.client_update_drafts
  SET status = 'published', reviewed_by = auth.uid(), review_note = nullif(btrim(p_review_note), ''), published_release_id = v_rel_id, updated_at = clock_timestamp()
  WHERE id = v_d.id RETURNING * INTO v_d;
  RETURN to_jsonb(v_d);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.client_draft_reject(s text, target_draft uuid, p_review_note text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE v_d nomothea_portal.client_update_drafts%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_d FROM nomothea_portal.client_update_drafts WHERE id = target_draft AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Client draft not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_publish_release(s, v_d.owner_id, v_d.case_id) THEN
    RAISE EXCEPTION 'Only supervising lawyers may reject client update drafts' USING ERRCODE='42501';
  END IF;
  UPDATE nomothea_portal.client_update_drafts
  SET status = 'rejected', reviewed_by = auth.uid(), review_note = btrim(coalesce(p_review_note, '')), updated_at = clock_timestamp()
  WHERE id = v_d.id RETURNING * INTO v_d;
  RETURN to_jsonb(v_d);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.client_portal_overview(s text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
BEGIN
  IF NOT nomothea_portal.can_receive(s, auth.uid()) THEN RAISE EXCEPTION 'Client portal access denied' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object(
    'scope', s, 'as_of', clock_timestamp(),
    'milestones', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'matter_label', r.matter_label, 'title', r.title, 'body', r.body, 'date', r.release_date, 'approved_at', r.approved_at) ORDER BY r.approved_at DESC) FROM nomothea_portal.releases r WHERE r.scope = s AND r.recipient_id = auth.uid() AND r.revoked_at IS NULL AND r.kind = 'milestone'), '[]'::jsonb),
    'approved_activity', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'matter_label', r.matter_label, 'title', r.title, 'body', r.body, 'approved_at', r.approved_at) ORDER BY r.approved_at DESC) FROM nomothea_portal.releases r WHERE r.scope = s AND r.recipient_id = auth.uid() AND r.revoked_at IS NULL AND r.kind = 'update'), '[]'::jsonb),
    'pending_requirements', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'matter_label', r.matter_label, 'title', r.title, 'body', r.body, 'fee_centavos', r.fee_centavos, 'due_date', r.release_date, 'approved_at', r.approved_at) ORDER BY r.approved_at DESC) FROM nomothea_portal.releases r WHERE r.scope = s AND r.recipient_id = auth.uid() AND r.revoked_at IS NULL AND (r.kind = 'fee' OR EXISTS (SELECT 1 FROM nomothea_portal.client_update_drafts d WHERE d.published_release_id = r.id AND d.client_action_required = true))), '[]'::jsonb),
    'released_documents', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'matter_label', r.matter_label, 'title', r.title, 'body', r.body, 'file_id', r.file_id, 'approved_at', r.approved_at) ORDER BY r.approved_at DESC) FROM nomothea_portal.releases r WHERE r.scope = s AND r.recipient_id = auth.uid() AND r.revoked_at IS NULL AND r.kind = 'document'), '[]'::jsonb)
  );
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.sheet_sync_ingest(s text, b jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_src nomothea_portal.sheet_sync_sources%ROWTYPE;
  v_row jsonb;
  v_inserted integer := 0;
BEGIN
  IF NOT nomothea_portal.can_author(s) THEN RAISE EXCEPTION 'Only supervising lawyers may run read-only sheet reconciliation' USING ERRCODE='42501'; END IF;
  INSERT INTO nomothea_portal.sheet_sync_sources (scope, owner_id, spreadsheet_id, sheet_name, sync_mode, last_synced_at, last_row_count, last_checksum, created_by)
  VALUES (s, auth.uid(), btrim(b->>'spreadsheet_id'), btrim(b->>'sheet_name'), 'read_only', clock_timestamp(), coalesce(jsonb_array_length(b->'rows'), 0), nullif(b->>'checksum', ''), auth.uid())
  ON CONFLICT (scope, owner_id, spreadsheet_id, sheet_name) DO UPDATE
  SET last_synced_at = clock_timestamp(), last_row_count = EXCLUDED.last_row_count, last_checksum = EXCLUDED.last_checksum
  RETURNING * INTO v_src;

  FOR v_row IN SELECT * FROM jsonb_array_elements(coalesce(b->'rows', '[]'::jsonb)) LOOP
    INSERT INTO nomothea_portal.sheet_reconciliation_rows (scope, owner_id, source_id, case_id, row_number, external_ref, sheet_status, nomothea_status, discrepancy_kind, diff_payload)
    VALUES (s, auth.uid(), v_src.id, nullif(v_row->>'case_id', '')::uuid, (v_row->>'row_number')::integer, btrim(v_row->>'external_ref'), coalesce(v_row->>'sheet_status', ''), coalesce(v_row->>'nomothea_status', ''), coalesce(nullif(v_row->>'discrepancy_kind', ''), 'matched'), coalesce(v_row->'diff_payload', '{}'::jsonb));
    v_inserted := v_inserted + 1;
  END LOOP;

  RETURN jsonb_build_object('source', to_jsonb(v_src), 'rows_recorded', v_inserted, 'write_back_enabled', false);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.sheet_sync_list(s text)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(to_jsonb(src) || jsonb_build_object('rows', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.row_number ASC) FROM nomothea_portal.sheet_reconciliation_rows r WHERE r.source_id = src.id), '[]'::jsonb)) ORDER BY src.last_synced_at DESC NULLS LAST), '[]'::jsonb)
  FROM nomothea_portal.sheet_sync_sources src
  WHERE src.scope = s AND nomothea_portal.is_firm_lawyer(s, src.owner_id);
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.sheet_reconcile_resolve(s text, target_row uuid, p_state text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE v_r nomothea_portal.sheet_reconciliation_rows%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.can_author(s) THEN RAISE EXCEPTION 'Lawyer access required' USING ERRCODE='42501'; END IF;
  UPDATE nomothea_portal.sheet_reconciliation_rows
  SET resolution_state = p_state, resolved_by = auth.uid(), resolved_at = clock_timestamp()
  WHERE id = target_row AND scope = s AND nomothea_portal.is_firm_lawyer(s, owner_id)
  RETURNING * INTO v_r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reconciliation row not found' USING ERRCODE='P0002'; END IF;
  RETURN to_jsonb(v_r);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.ai_assist_log(s text, b jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_case uuid := (b->>'case_id')::uuid;
  v_owner uuid;
  v_row nomothea_portal.ai_assist_audit_logs%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT owner_id INTO v_owner FROM nomothea_portal.office_cases WHERE id = v_case AND scope = s;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'Matter not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_owner, v_case) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;

  INSERT INTO nomothea_portal.ai_assist_audit_logs (scope, owner_id, case_id, actor_id, assist_kind, pii_redactions_count, source_citations, draft_badge, output_sha256)
  VALUES (s, v_owner, v_case, auth.uid(), b->>'assist_kind', coalesce((b->>'pii_redactions_count')::integer, 0), coalesce(b->'source_citations', '[]'::jsonb), 'AI-Assisted Draft — Unreviewed', btrim(b->>'output_sha256'))
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.export_matter(s text, target uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE actor uuid := auth.uid(); result jsonb; file_bytes bigint;
BEGIN
 IF NOT nomothea_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM nomothea_portal.office_cases WHERE id=target AND scope=s AND owner_id=actor) THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 SELECT coalesce(sum(coalesce(octet_length(content),byte_count)),0) INTO file_bytes FROM nomothea_portal.office_files WHERE scope=s AND owner_id=actor AND case_id=target;
 IF file_bytes>104857600 THEN RAISE EXCEPTION 'Recovery file allowance exceeded' USING ERRCODE='PRB02'; END IF;
 SELECT jsonb_build_object(
  'schemaVersion',1,'kind','nomothea-matter-recovery','exportedAt',statement_timestamp(),'scope',s,'ownerId',actor,
  'case',(SELECT to_jsonb(c) FROM nomothea_portal.office_cases c WHERE c.id=target AND c.scope=s AND c.owner_id=actor),
  'work',coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.created_at,w.id) FROM nomothea_portal.office_work w WHERE w.scope=s AND w.owner_id=actor AND w.case_id=target),'[]'::jsonb),
  'entries',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at,e.id) FROM nomothea_portal.office_entries e WHERE e.scope=s AND e.owner_id=actor AND e.case_id=target),'[]'::jsonb),
  'events',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('id',e.id::text) ORDER BY e.created_at,e.id) FROM nomothea_portal.office_events e WHERE e.scope=s AND e.owner_id=actor AND e.case_id=target),'[]'::jsonb),
  'files',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'scope',f.scope,'owner_id',f.owner_id,'case_id',f.case_id,'name',f.name,'mime',f.mime,'bytes',coalesce(octet_length(f.content),f.byte_count),'sha256',coalesce(f.content_sha256,encode(sha256(f.content),'hex')),'folder_tab',f.folder_tab,'scan_status',f.scan_status,'review_status',f.review_status,'storage',CASE WHEN f.storage_path IS NOT NULL THEN 'storage_bucket' WHEN f.content IS NULL THEN 'chunks' ELSE 'inline' END,'created_at',f.created_at) ORDER BY f.created_at,f.id) FROM nomothea_portal.office_files f WHERE f.scope=s AND f.owner_id=actor AND f.case_id=target),'[]'::jsonb),
  'googleRefs',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.created_at,g.id) FROM nomothea_portal.office_google_refs g WHERE g.scope=s AND g.owner_id=actor AND g.case_id=target),'[]'::jsonb),
  'releases',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.approved_at,r.id) FROM nomothea_portal.releases r WHERE r.scope=s AND r.author_id=actor AND r.case_id=target),'[]'::jsonb),
  'releaseAudit',coalesce((SELECT jsonb_agg(to_jsonb(a)||jsonb_build_object('id',a.id::text) ORDER BY a.happened_at,a.id) FROM nomothea_portal.audit_events a JOIN nomothea_portal.releases r ON r.id=a.release_id WHERE r.scope=s AND r.author_id=actor AND r.case_id=target),'[]'::jsonb),
  'workstreams',coalesce((SELECT jsonb_agg(to_jsonb(ws) ORDER BY ws.created_at,ws.id) FROM nomothea_portal.agency_workstreams ws WHERE ws.scope=s AND ws.owner_id=actor AND ws.case_id=target),'[]'::jsonb),
  'checklistItems',coalesce((SELECT jsonb_agg(to_jsonb(ci) ORDER BY ci.step_order,ci.id) FROM nomothea_portal.workstream_checklist_items ci WHERE ci.scope=s AND ci.owner_id=actor AND ci.case_id=target),'[]'::jsonb),
  'payments',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.paid_on,p.id) FROM nomothea_portal.workstream_payments p WHERE p.scope=s AND p.owner_id=actor AND p.case_id=target),'[]'::jsonb),
  'dailyOrders',coalesce((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.created_at,o.id) FROM nomothea_portal.daily_orders o WHERE o.scope=s AND o.owner_id=actor AND o.case_id=target),'[]'::jsonb),
  'fieldLogs',coalesce((SELECT jsonb_agg(to_jsonb(fl) ORDER BY fl.server_confirmed_at,fl.id) FROM nomothea_portal.field_logs fl WHERE fl.scope=s AND fl.owner_id=actor AND fl.case_id=target),'[]'::jsonb),
  'deadlines',coalesce((SELECT jsonb_agg(to_jsonb(dc) ORDER BY dc.created_at,dc.id) FROM nomothea_portal.deadline_computations dc WHERE dc.scope=s AND dc.owner_id=actor AND dc.case_id=target),'[]'::jsonb),
  'reviewEvents',coalesce((SELECT jsonb_agg(to_jsonb(re) ORDER BY re.created_at,re.id) FROM nomothea_portal.document_review_events re WHERE re.scope=s AND re.owner_id=actor AND re.case_id=target),'[]'::jsonb),
  'clientUpdateDrafts',coalesce((SELECT jsonb_agg(to_jsonb(cd) ORDER BY cd.created_at,cd.id) FROM nomothea_portal.client_update_drafts cd WHERE cd.scope=s AND cd.owner_id=actor AND cd.case_id=target),'[]'::jsonb),
  'exclusions',jsonb_build_array('authentication_and_permissions','unfinished_uploads','external_google_file_contents')
 ) INTO result;
 result:=result||jsonb_build_object('counts',jsonb_build_object(
  'cases',1,'work',jsonb_array_length(result->'work'),'entries',jsonb_array_length(result->'entries'),
  'events',jsonb_array_length(result->'events'),'files',jsonb_array_length(result->'files'),
  'googleRefs',jsonb_array_length(result->'googleRefs'),'releases',jsonb_array_length(result->'releases'),
  'releaseAudit',jsonb_array_length(result->'releaseAudit'),'workstreams',jsonb_array_length(result->'workstreams'),
  'payments',jsonb_array_length(result->'payments'),'dailyOrders',jsonb_array_length(result->'dailyOrders'),
  'fieldLogs',jsonb_array_length(result->'fieldLogs'),'deadlines',jsonb_array_length(result->'deadlines'),
  'reviewEvents',jsonb_array_length(result->'reviewEvents'),'clientUpdateDrafts',jsonb_array_length(result->'clientUpdateDrafts'),
  'fileBytes',file_bytes));
 IF jsonb_array_length(result->'files')>2048 OR octet_length(result::text)>2097152 THEN RAISE EXCEPTION 'Recovery metadata allowance exceeded' USING ERRCODE='PRB01'; END IF;
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.nomothea_client_draft_create(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.client_draft_create(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_client_draft_list(s text, target_case uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.client_draft_list(s, target_case); $$;

CREATE OR REPLACE FUNCTION public.nomothea_client_draft_approve_and_publish(s text, target_draft uuid, p_review_note text DEFAULT '')
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.client_draft_approve_and_publish(s, target_draft, p_review_note); $$;

CREATE OR REPLACE FUNCTION public.nomothea_client_draft_reject(s text, target_draft uuid, p_review_note text)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.client_draft_reject(s, target_draft, p_review_note); $$;

CREATE OR REPLACE FUNCTION public.nomothea_client_portal_overview(s text)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.client_portal_overview(s); $$;

CREATE OR REPLACE FUNCTION public.nomothea_sheet_sync_ingest(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.sheet_sync_ingest(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_sheet_sync_list(s text)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.sheet_sync_list(s); $$;

CREATE OR REPLACE FUNCTION public.nomothea_sheet_reconcile_resolve(s text, target_row uuid, p_state text)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.sheet_reconcile_resolve(s, target_row, p_state); $$;

CREATE OR REPLACE FUNCTION public.nomothea_ai_assist_log(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.ai_assist_log(s, b); $$;

DO $$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.nomothea_client_draft_create(text, jsonb)',
    'public.nomothea_client_draft_list(text, uuid)',
    'public.nomothea_client_draft_approve_and_publish(text, uuid, text)',
    'public.nomothea_client_draft_reject(text, uuid, text)',
    'public.nomothea_client_portal_overview(text)',
    'public.nomothea_sheet_sync_ingest(text, jsonb)',
    'public.nomothea_sheet_sync_list(text)',
    'public.nomothea_sheet_reconcile_resolve(text, uuid, text)',
    'public.nomothea_ai_assist_log(text, jsonb)'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated';
  END LOOP;
END $$;
