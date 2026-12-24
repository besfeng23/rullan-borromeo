-- ============================================================================
-- PHASE 2: Configurable PH Agency Workflow Templates, Evidence-Gated Checklists,
-- Official Payment/OR Ledger, P.D. 1529 § 117 Consulta Escalation, and Unified
-- Activity & Comms Log
-- ============================================================================

CREATE TABLE IF NOT EXISTS nomothea_portal.agency_workflow_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key text NOT NULL UNIQUE,
  version_code text NOT NULL DEFAULT '2026-v1',
  agency_code text NOT NULL CHECK (agency_code IN ('BIR', 'LGU', 'RD', 'SEC', 'COURT', 'OTHER')),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  statutory_basis text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS nomothea_portal.agency_workflow_template_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES nomothea_portal.agency_workflow_templates(id) ON DELETE CASCADE,
  step_order integer NOT NULL CHECK (step_order > 0),
  step_key text NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  evidence_required boolean NOT NULL DEFAULT true,
  expected_evidence_type text NOT NULL DEFAULT 'official_receipt_or_stamped_copy',
  typical_working_days integer,
  UNIQUE (template_id, step_order),
  UNIQUE (template_id, step_key)
);

CREATE TABLE IF NOT EXISTS nomothea_portal.workstream_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  workstream_id uuid NOT NULL,
  template_step_id uuid REFERENCES nomothea_portal.agency_workflow_template_steps(id) ON DELETE SET NULL,
  step_order integer NOT NULL DEFAULT 1,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  evidence_required boolean NOT NULL DEFAULT true,
  expected_evidence_type text NOT NULL DEFAULT 'official_receipt_or_stamped_copy',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'blocked', 'completed', 'waived')),
  evidence_ref text,
  evidence_file_id uuid,
  completed_by uuid,
  completed_at timestamptz,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ws_checklist_workstream_fkey FOREIGN KEY (scope, owner_id, case_id, workstream_id)
    REFERENCES nomothea_portal.agency_workstreams(scope, owner_id, case_id, id) ON DELETE CASCADE,
  CONSTRAINT ws_checklist_file_fkey FOREIGN KEY (scope, owner_id, case_id, evidence_file_id)
    REFERENCES nomothea_portal.office_files(scope, owner_id, case_id, id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS nomothea_portal.workstream_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('review', 'live')),
  owner_id uuid NOT NULL,
  case_id uuid NOT NULL,
  workstream_id uuid NOT NULL,
  fee_category text NOT NULL CHECK (fee_category IN ('cgt', 'dst', 'transfer_tax', 'registration_fee', 'filing_fee', 'notarial_fee', 'certification_fee', 'other_gov_fee')),
  agency_name text NOT NULL,
  amount_centavos bigint NOT NULL CHECK (amount_centavos > 0),
  or_number text NOT NULL CHECK (char_length(btrim(or_number)) > 0),
  paid_on date NOT NULL,
  evidence_file_id uuid,
  notes text NOT NULL DEFAULT '',
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ws_payments_workstream_fkey FOREIGN KEY (scope, owner_id, case_id, workstream_id)
    REFERENCES nomothea_portal.agency_workstreams(scope, owner_id, case_id, id) ON DELETE CASCADE,
  CONSTRAINT ws_payments_file_fkey FOREIGN KEY (scope, owner_id, case_id, evidence_file_id)
    REFERENCES nomothea_portal.office_files(scope, owner_id, case_id, id) ON DELETE SET NULL
);

ALTER TABLE nomothea_portal.agency_workstreams
  ADD COLUMN IF NOT EXISTS template_id uuid REFERENCES nomothea_portal.agency_workflow_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS template_version text,
  ADD COLUMN IF NOT EXISTS exception_type text CHECK (exception_type IS NULL OR exception_type IN ('deficiency_notice', 'rd_denial_consulta', 'missing_client_doc', 'agency_system_down', 'discrepancy', 'other')),
  ADD COLUMN IF NOT EXISTS exception_severity text CHECK (exception_severity IS NULL OR exception_severity IN ('low', 'medium', 'high', 'critical')),
  ADD COLUMN IF NOT EXISTS consulta_deadline_at date;

ALTER TABLE nomothea_portal.office_entries
  ADD COLUMN IF NOT EXISTS entry_category text NOT NULL DEFAULT 'note'
    CHECK (entry_category IN ('note', 'comm_verbal', 'comm_email', 'status_summary', 'payment', 'exception')),
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'internal'
    CHECK (visibility IN ('internal', 'client_candidate', 'client_released')),
  ADD COLUMN IF NOT EXISTS author_id uuid,
  ADD COLUMN IF NOT EXISTS workstream_id uuid;

ALTER TABLE nomothea_portal.agency_workflow_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE nomothea_portal.agency_workflow_template_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE nomothea_portal.workstream_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE nomothea_portal.workstream_payments ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_awts_template_id ON nomothea_portal.agency_workflow_template_steps (template_id);
CREATE INDEX IF NOT EXISTS idx_wci_workstream ON nomothea_portal.workstream_checklist_items (scope, owner_id, case_id, workstream_id);
CREATE INDEX IF NOT EXISTS idx_wci_template_step ON nomothea_portal.workstream_checklist_items (template_step_id);
CREATE INDEX IF NOT EXISTS idx_wci_evidence_file ON nomothea_portal.workstream_checklist_items (scope, owner_id, case_id, evidence_file_id);
CREATE INDEX IF NOT EXISTS idx_wp_workstream ON nomothea_portal.workstream_payments (scope, owner_id, case_id, workstream_id);
CREATE INDEX IF NOT EXISTS idx_wp_evidence_file ON nomothea_portal.workstream_payments (scope, owner_id, case_id, evidence_file_id);
CREATE INDEX IF NOT EXISTS idx_aws_template_id ON nomothea_portal.agency_workstreams (template_id);
CREATE INDEX IF NOT EXISTS idx_office_entries_case_vis ON nomothea_portal.office_entries (scope, owner_id, case_id, visibility);

INSERT INTO nomothea_portal.agency_workflow_templates (template_key, version_code, agency_code, title, description, statutory_basis)
VALUES
  ('bir_ecar_transfer', '2026-v1', 'BIR', 'BIR eCAR — Real Property Transfer (CGT / DST)', 'One-Time Transaction (ONETT) computation, tax payment, and electronic Certificate Authorizing Registration (eCAR) release.', 'NIRC Sec. 24(D), Sec. 196; BIR RR No. 3-2019 / RMC ONETT Guidelines'),
  ('lgu_transfer_tax_td', '2026-v1', 'LGU', 'LGU Transfer Tax & Assessor Tax Declaration', 'City/Municipal Treasurer Transfer Tax assessment & payment, RPT Tax Clearance, and new Tax Declaration issuance.', 'Local Government Code (R.A. 7160) Sec. 135 & Sec. 209'),
  ('rd_title_transfer', '2026-v1', 'RD', 'Registry of Deeds — Title Transfer / Annotation', 'Deed presentation, EPEB entry, registration fee payment, examiner review, and release of new TCT/CCT. Adverse denial triggers 5-day Consulta under P.D. 1529 § 117.', 'Property Registration Decree (P.D. 1529) Sec. 57, Sec. 117'),
  ('sec_corporate_amendment', '2026-v1', 'SEC', 'SEC Corporate Filing (GIS / Articles / Amendment)', 'eFAST / SEC Express submission, payment assessment form (PAF) settlement, and Certificate of Filing release.', 'Revised Corporation Code (R.A. 11232)'),
  ('lgu_business_permit', '2026-v1', 'LGU', 'LGU Mayor''s / Business Permit Renewal', 'Barangay clearance, BPLO assessment, sanitary/fire safety inspection clearances, and Mayor''s Permit release.', 'Local Government Code (R.A. 7160); R.A. 11032 (EODB)'),
  ('court_filing_litigation', '2026-v1', 'COURT', 'Court Filing & Service of Pleadings', 'Pleading verification, docket fee payment, personal/registered/electronic filing, and proof of service archiving.', '2019 Amendments to the 1997 Rules of Civil Procedure; A.M. No. 19-10-20-SC')
ON CONFLICT (template_key) DO UPDATE
SET title = EXCLUDED.title, description = EXCLUDED.description, statutory_basis = EXCLUDED.statutory_basis, version_code = EXCLUDED.version_code;

WITH step_seed(tkey, sorder, skey, stitle, sdesc, ev_req, ev_type, days) AS (
  VALUES
    ('bir_ecar_transfer', 1, 'onett_sheet', 'Submit ONETT Computation Sheet & Documentary Requirements', 'File notarized Deed, TCT/CCT, Tax Dec, TINs, and IDs at RDO ONETT counter.', true, 'receiving_copy', 3),
    ('bir_ecar_transfer', 2, 'cgt_dst_payment', 'Pay CGT (BIR Form 1706) & DST (BIR Form 2000-OT)', 'Settle assessed taxes via AAB / ePayment within statutory deadline (30 days CGT; 5th day of following month DST).', true, 'official_receipt_or_bank_validated_form', 2),
    ('bir_ecar_transfer', 3, 'ecar_claim_stub', 'Submit Proof of Payment & Claim eCAR Stub', 'Present bank-validated forms to RDO and obtain official eCAR claim slip.', true, 'claim_stub', 5),
    ('bir_ecar_transfer', 4, 'ecar_release', 'Receive & Verify Released BIR eCAR', 'Verify TINs, title number, area, and consideration on printed eCAR before leaving RDO.', true, 'ecar_certificate', 10),
    ('lgu_transfer_tax_td', 1, 'rpt_clearance', 'Obtain Real Property Tax (RPT) Clearance', 'Verify zero RPT arrears at City/Municipal Treasurer.', true, 'tax_clearance', 2),
    ('lgu_transfer_tax_td', 2, 'transfer_tax_pay', 'Pay Local Transfer Tax', 'Settle Transfer Tax within 60 days from deed execution/notarization.', true, 'official_receipt', 2),
    ('lgu_transfer_tax_td', 3, 'new_tax_dec', 'File for Cancellation & Issuance of New Tax Declaration', 'Submit new TCT/CCT, eCAR, Transfer Tax OR, and RPT clearance to City Assessor.', true, 'tax_declaration', 10),
    ('rd_title_transfer', 1, 'rd_entry_epeb', 'Present Deed, Owner''s Duplicate Title & eCAR at RD Entry', 'Obtain Electronic Primary Entry Book (EPEB) number and payment assessment.', true, 'epeb_entry_receipt', 1),
    ('rd_title_transfer', 2, 'rd_reg_fee', 'Pay RD Registration & IT Fees', 'Settle LRA/RD registration fees and archive Official Receipt.', true, 'official_receipt', 1),
    ('rd_title_transfer', 3, 'rd_examiner_review', 'Monitor Examiner & Registrar Review (Check for Denial/Consulta)', 'Track status; if denied/elevated, immediately log P.D. 1529 § 117 5-day Consulta exception.', false, 'status_slip', 15),
    ('rd_title_transfer', 4, 'rd_title_release', 'Claim New Owner''s Duplicate TCT/CCT & Inspect Annotations', 'Verify technical description, names, and carried-over encumbrances.', true, 'owners_duplicate_title', 5),
    ('sec_corporate_amendment', 1, 'sec_efast_upload', 'Upload Signed & Notarized Filing via SEC eFAST', 'Submit GIS/Articles/Amendment and record eFAST reference number.', true, 'efast_acknowledgment', 1),
    ('sec_corporate_amendment', 2, 'sec_paf_pay', 'Settle SEC Payment Assessment Form (PAF)', 'Pay assessed SEC filing fee and attach Official Receipt.', true, 'official_receipt', 2),
    ('sec_corporate_amendment', 3, 'sec_cert_release', 'Download / Claim SEC Certificate of Filing', 'Verify corporate name, amendment date, and QR/digital signature.', true, 'sec_certificate', 10),
    ('lgu_business_permit', 1, 'brgy_clearance', 'Secure Barangay Business Clearance', 'Obtain signed Barangay Clearance for current year.', true, 'barangay_clearance', 2),
    ('lgu_business_permit', 2, 'bplo_assess_pay', 'Complete BPLO Assessment & Pay Business Tax', 'Settle LGU business tax and obtain Official Receipt.', true, 'official_receipt', 3),
    ('lgu_business_permit', 3, 'mayors_permit_release', 'Claim Mayor''s Permit & Ancillary Clearances (FSIC/Sanitary)', 'Verify permit validity dates and line of business.', true, 'mayors_permit', 5),
    ('court_filing_litigation', 1, 'serve_counsel', 'Serve Copy on Opposing Counsel / Parties', 'Complete personal, registered mail, or accredited courier service with Affidavit of Service.', true, 'proof_of_service', 1),
    ('court_filing_litigation', 2, 'docket_and_file', 'Pay Docket/Filing Fees & File with Clerk of Court', 'Obtain stamped receiving copy and Judiciary OR (if applicable).', true, 'stamped_receiving_copy', 1),
    ('court_filing_litigation', 3, 'archive_conformed', 'Upload Conformed Receiving Copy to Folder 02', 'Verify legibility of court stamp, date, time, and receiving clerk signature.', true, 'scanned_receiving_copy', 1)
)
INSERT INTO nomothea_portal.agency_workflow_template_steps (template_id, step_order, step_key, title, description, evidence_required, expected_evidence_type, typical_working_days)
SELECT t.id, s.sorder, s.skey, s.stitle, s.sdesc, s.ev_req, s.ev_type, s.days
FROM step_seed s
JOIN nomothea_portal.agency_workflow_templates t ON t.template_key = s.tkey
ON CONFLICT (template_id, step_key) DO UPDATE
SET title = EXCLUDED.title, description = EXCLUDED.description, evidence_required = EXCLUDED.evidence_required;

CREATE OR REPLACE FUNCTION nomothea_portal.agency_templates_list()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(
    to_jsonb(t) || jsonb_build_object(
      'steps', coalesce((
        SELECT jsonb_agg(to_jsonb(st) ORDER BY st.step_order ASC)
        FROM nomothea_portal.agency_workflow_template_steps st
        WHERE st.template_id = t.id
      ), '[]'::jsonb)
    ) ORDER BY t.agency_code, t.title
  ), '[]'::jsonb)
  FROM nomothea_portal.agency_workflow_templates t
  WHERE t.is_active = true AND nomothea_portal.mfa();
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.workstream_apply_template(s text, target_workstream uuid, p_template_key text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_ws nomothea_portal.agency_workstreams%ROWTYPE;
  v_tpl nomothea_portal.agency_workflow_templates%ROWTYPE;
  v_count integer;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_ws FROM nomothea_portal.agency_workstreams WHERE id = target_workstream AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workstream not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_ws.owner_id, v_ws.case_id) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_tpl FROM nomothea_portal.agency_workflow_templates WHERE template_key = p_template_key AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Agency template not found' USING ERRCODE='P0002'; END IF;

  UPDATE nomothea_portal.agency_workstreams SET template_id = v_tpl.id, template_version = v_tpl.version_code, updated_at = clock_timestamp() WHERE id = v_ws.id;

  INSERT INTO nomothea_portal.workstream_checklist_items (scope, owner_id, case_id, workstream_id, template_step_id, step_order, title, description, evidence_required, expected_evidence_type)
  SELECT v_ws.scope, v_ws.owner_id, v_ws.case_id, v_ws.id, st.id, st.step_order, st.title, st.description, st.evidence_required, st.expected_evidence_type
  FROM nomothea_portal.agency_workflow_template_steps st
  WHERE st.template_id = v_tpl.id
    AND NOT EXISTS (SELECT 1 FROM nomothea_portal.workstream_checklist_items ex WHERE ex.workstream_id = v_ws.id AND ex.template_step_id = st.id);

  GET DIAGNOSTICS v_count = ROW_COUNT;

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_kind, summary, detail)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, auth.uid(), 'template_applied', 'Applied template ' || v_tpl.template_key || ' (' || v_tpl.version_code || ')', jsonb_build_object('template_key', v_tpl.template_key, 'steps_added', v_count));

  RETURN jsonb_build_object('workstream_id', v_ws.id, 'template_key', v_tpl.template_key, 'template_version', v_tpl.version_code, 'steps_added', v_count,
    'checklist', coalesce((SELECT jsonb_agg(to_jsonb(ci) ORDER BY ci.step_order ASC) FROM nomothea_portal.workstream_checklist_items ci WHERE ci.workstream_id = v_ws.id), '[]'::jsonb));
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.workstream_checklist_update(s text, b jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_item_id uuid := (b->>'item_id')::uuid;
  v_item nomothea_portal.workstream_checklist_items%ROWTYPE;
  v_status text := coalesce(nullif(b->>'status', ''), 'pending');
  v_ev_ref text := nullif(btrim(coalesce(b->>'evidence_ref', '')), '');
  v_ev_file uuid := nullif(b->>'evidence_file_id', '')::uuid;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_item FROM nomothea_portal.workstream_checklist_items WHERE id = v_item_id AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Checklist item not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_item.owner_id, v_item.case_id) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;

  IF v_status = 'completed' AND v_item.evidence_required
     AND coalesce(v_ev_ref, v_item.evidence_ref) IS NULL
     AND coalesce(v_ev_file, v_item.evidence_file_id) IS NULL THEN
    RAISE EXCEPTION 'Evidence reference or uploaded receipt file is required before completing this step' USING ERRCODE='22023';
  END IF;

  UPDATE nomothea_portal.workstream_checklist_items
  SET status = v_status, evidence_ref = coalesce(v_ev_ref, evidence_ref), evidence_file_id = coalesce(v_ev_file, evidence_file_id),
      notes = coalesce(b->>'notes', notes),
      completed_by = CASE WHEN v_status = 'completed' THEN auth.uid() ELSE completed_by END,
      completed_at = CASE WHEN v_status = 'completed' THEN coalesce(completed_at, clock_timestamp()) ELSE completed_at END,
      updated_at = clock_timestamp()
  WHERE id = v_item_id RETURNING * INTO v_item;

  RETURN to_jsonb(v_item);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.workstream_payment_add(s text, b jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_ws_id uuid := (b->>'workstream_id')::uuid;
  v_ws nomothea_portal.agency_workstreams%ROWTYPE;
  v_pay nomothea_portal.workstream_payments%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_ws FROM nomothea_portal.agency_workstreams WHERE id = v_ws_id AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workstream not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_ws.owner_id, v_ws.case_id) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;

  INSERT INTO nomothea_portal.workstream_payments (scope, owner_id, case_id, workstream_id, fee_category, agency_name, amount_centavos, or_number, paid_on, evidence_file_id, notes, recorded_by)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, coalesce(nullif(b->>'fee_category', ''), 'other_gov_fee'), coalesce(nullif(btrim(b->>'agency_name'), ''), v_ws.agency_name), (b->>'amount_centavos')::bigint, btrim(b->>'or_number'), (b->>'paid_on')::date, nullif(b->>'evidence_file_id', '')::uuid, coalesce(b->>'notes', ''), auth.uid())
  RETURNING * INTO v_pay;

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_kind, summary, detail)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, auth.uid(), 'payment_recorded', 'Recorded OR #' || v_pay.or_number, jsonb_build_object('payment_id', v_pay.id, 'amount_centavos', v_pay.amount_centavos, 'fee_category', v_pay.fee_category));

  RETURN to_jsonb(v_pay);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.workstream_payment_list(s text, target_case uuid DEFAULT NULL, target_workstream uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.paid_on DESC, p.created_at DESC), '[]'::jsonb)
  FROM nomothea_portal.workstream_payments p
  WHERE p.scope = s AND nomothea_portal.can_access_matter(s, p.owner_id, p.case_id)
    AND (target_case IS NULL OR p.case_id = target_case)
    AND (target_workstream IS NULL OR p.workstream_id = target_workstream);
$function$;

CREATE OR REPLACE FUNCTION nomothea_portal.workstream_log_exception(s text, b jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_ws_id uuid := (b->>'workstream_id')::uuid;
  v_ws nomothea_portal.agency_workstreams%ROWTYPE;
  v_ex_type text := coalesce(nullif(b->>'exception_type', ''), 'other');
  v_sev text := coalesce(nullif(b->>'severity', ''), 'high');
  v_notice_date date := coalesce(nullif(b->>'notice_date', '')::date, CURRENT_DATE);
  v_consulta_due date := NULL;
  v_warning text := NULL;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_ws FROM nomothea_portal.agency_workstreams WHERE id = v_ws_id AND scope = s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workstream not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_ws.owner_id, v_ws.case_id) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;

  IF v_ex_type = 'rd_denial_consulta' THEN
    v_consulta_due := v_notice_date + 5;
    v_sev := 'critical';
    v_warning := 'P.D. 1529 Sec. 117 CRITICAL WARNING: Registry of Deeds denial/refusal must be elevated en consulta to the LRA Administrator within 5 days from notice (' || v_consulta_due::text || '). Supervising lawyer verification required immediately.';
  END IF;

  UPDATE nomothea_portal.agency_workstreams
  SET status = 'escalated', is_escalated = true, is_blocked = true, exception_type = v_ex_type, exception_severity = v_sev,
      consulta_deadline_at = coalesce(v_consulta_due, consulta_deadline_at), updated_at = clock_timestamp()
  WHERE id = v_ws.id RETURNING * INTO v_ws;

  INSERT INTO nomothea_portal.agency_workstream_events (scope, owner_id, case_id, workstream_id, actor_id, event_kind, summary, detail)
  VALUES (s, v_ws.owner_id, v_ws.case_id, v_ws.id, auth.uid(), 'exception_escalated',
    coalesce(nullif(btrim(b->>'summary'), ''), 'Exception escalated: ' || v_ex_type),
    jsonb_build_object('exception_type', v_ex_type, 'severity', v_sev, 'notice_date', v_notice_date, 'consulta_deadline_at', v_consulta_due, 'warning', v_warning));

  RETURN to_jsonb(v_ws) || jsonb_build_object('statutory_warning', v_warning);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.activity_log_add(s text, b jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_case uuid := (b->>'case_id')::uuid;
  v_owner uuid;
  v_cat text := coalesce(nullif(b->>'entry_category', ''), 'note');
  v_vis text := coalesce(nullif(b->>'visibility', ''), 'internal');
  v_row nomothea_portal.office_entries%ROWTYPE;
BEGIN
  IF NOT nomothea_portal.mfa() THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501'; END IF;
  SELECT owner_id INTO v_owner FROM nomothea_portal.office_cases WHERE id = v_case AND scope = s;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'Matter not found' USING ERRCODE='P0002'; END IF;
  IF NOT nomothea_portal.can_access_matter(s, v_owner, v_case) THEN RAISE EXCEPTION 'Matter access denied' USING ERRCODE='42501'; END IF;
  IF v_vis = 'client_released' AND NOT nomothea_portal.can_publish_release(s, v_owner, v_case) THEN
    RAISE EXCEPTION 'Only supervising lawyers may mark an activity log as client_released' USING ERRCODE='42501';
  END IF;

  INSERT INTO nomothea_portal.office_entries (id, scope, owner_id, case_id, kind, title, body, amount, entry_category, visibility, author_id, workstream_id)
  VALUES (coalesce(nullif(b->>'id', '')::uuid, gen_random_uuid()), s, v_owner, v_case, coalesce(nullif(b->>'kind', ''), 'note'), btrim(b->>'title'), btrim(b->>'body'), nullif(b->>'amount', '')::bigint, v_cat, v_vis, auth.uid(), nullif(b->>'workstream_id', '')::uuid)
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END $function$;

CREATE OR REPLACE FUNCTION nomothea_portal.activity_log_list(s text, target_case uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object('author_name', m.display_name) ORDER BY e.created_at DESC), '[]'::jsonb)
  FROM nomothea_portal.office_entries e
  LEFT JOIN nomothea_portal.memberships m ON m.scope = e.scope AND m.user_id = e.author_id
  WHERE e.scope = s AND e.case_id = target_case AND nomothea_portal.can_access_matter(s, e.owner_id, e.case_id);
$function$;

CREATE OR REPLACE FUNCTION public.nomothea_agency_templates_list()
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.agency_templates_list(); $$;

CREATE OR REPLACE FUNCTION public.nomothea_workstream_apply_template(s text, target_workstream uuid, p_template_key text)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.workstream_apply_template(s, target_workstream, p_template_key); $$;

CREATE OR REPLACE FUNCTION public.nomothea_workstream_checklist_update(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.workstream_checklist_update(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_workstream_payment_add(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.workstream_payment_add(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_workstream_payment_list(s text, target_case uuid DEFAULT NULL, target_workstream uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.workstream_payment_list(s, target_case, target_workstream); $$;

CREATE OR REPLACE FUNCTION public.nomothea_workstream_log_exception(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.workstream_log_exception(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_activity_log_add(s text, b jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.activity_log_add(s, b); $$;

CREATE OR REPLACE FUNCTION public.nomothea_activity_log_list(s text, target_case uuid)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
 AS $$ SELECT nomothea_portal.activity_log_list(s, target_case); $$;

DO $$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.nomothea_agency_templates_list()',
    'public.nomothea_workstream_apply_template(text, uuid, text)',
    'public.nomothea_workstream_checklist_update(text, jsonb)',
    'public.nomothea_workstream_payment_add(text, jsonb)',
    'public.nomothea_workstream_payment_list(text, uuid, uuid)',
    'public.nomothea_workstream_log_exception(text, jsonb)',
    'public.nomothea_activity_log_add(text, jsonb)',
    'public.nomothea_activity_log_list(text, uuid)'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated';
  END LOOP;
END $$;
