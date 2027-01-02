import { Problem, requireThat, value, uuid } from "./common.mjs";

const STAFF_ROLES = new Set([
  "review_operator",
  "managing_partner",
  "admin",
  "attorney",
  "associate",
  "paralegal",
  "coordinator"
]);

const LAWYER_ROLES = new Set([
  "review_operator",
  "managing_partner",
  "admin",
  "attorney",
  "associate"
]);

const SUPERVISING_LAWYER_ROLES = new Set([
  "review_operator",
  "managing_partner",
  "admin",
  "attorney"
]);

const AGENCY_TYPE_ALIASES = {
  bir: "national_agency",
  rd: "office",
  sec: "regulatory_body"
};

const VALID_AGENCY_TYPES = new Set([
  "national_agency",
  "lgu",
  "regulatory_body",
  "court",
  "office",
  "private_counterparty",
  "other"
]);

const isoDate = (v) =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;

const centavos = (v) => {
  if (Number.isSafeInteger(v) && v > 0) return v;
  requireThat(
    typeof v === "string" && /^\d{1,9}(\.\d{1,2})?$/.test(v),
    400,
    "Enter a valid peso amount."
  );
  const [whole, fraction = ""] = v.split(".");
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  requireThat(Number.isSafeInteger(n) && n > 0, 400, "Enter a positive amount.");
  return n;
};

export const OPERATIONS_ACTIONS = new Set([
  "ops.paralegal.today",
  "ops.lawyer.overview",
  "ops.matter.list",
  "ops.matter.status",
  "ops.matter.assign",
  "ops.matter.assignments",
  "ops.workstream.list",
  "ops.workstream.create",
  "ops.workstream.update",
  "ops.workstream.event",
  "ops.workstream.templates",
  "ops.workstream.apply_template",
  "ops.workstream.checklist_update",
  "ops.workstream.payment_add",
  "ops.workstream.payment_list",
  "ops.workstream.exception",
  "ops.order.list",
  "ops.order.create",
  "ops.order.update",
  "ops.order.acknowledge",
  "ops.field_log.list",
  "ops.field_log.submit",
  "ops.field_log.amend",
  "ops.deadline.list",
  "ops.deadline.propose",
  "ops.deadline.approve",
  "ops.deadline.reject",
  "ops.deadline.calendar_sync",
  "ops.activity.list",
  "ops.activity.add",
  "ops.client_draft.list",
  "ops.client_draft.create",
  "ops.client_draft.approve",
  "ops.client_draft.reject",
  "ops.client.overview",
  "ops.work_product.list",
  "ops.work_product.save",
  "ops.work_product.submit",
  "ops.work_product.review"
]);

export function roleCapabilities(membership) {
  const scope = membership?.scope;
  const role = membership?.role;
  const isReviewOp = scope === "review" && role === "review_operator";
  const isSupervising = isReviewOp || (scope === "live" && SUPERVISING_LAWYER_ROLES.has(role));
  const isLawyer = isReviewOp || (scope === "live" && LAWYER_ROLES.has(role));
  const isStaff = STAFF_ROLES.has(role);
  const isSecretary = role === "secretary";
  return {
    can_author: isSupervising,
    can_approve_deadlines: isLawyer,
    can_publish_client_releases: isSupervising,
    can_sign_or_approve_docs: isSupervising,
    can_issue_daily_orders: isLawyer,
    can_manage_workstreams: isStaff,
    can_submit_field_logs: isStaff,
    can_draft_client_updates: isStaff,
    can_manage_intake: isSupervising || isSecretary,
    can_decide_inquiries: isSupervising,
    can_manage_availability: isSupervising,
    can_create_matters: isSupervising,
    is_secretary: isSecretary,
    is_client_only: role === "client"
  };
}

export async function operationsAction(op, b, { membership, rawRpc }) {
  const s = b.scope;
  const role = membership?.role;
  const p = b.payload && typeof b.payload === "object" && !Array.isArray(b.payload) ? b.payload : b;

  // Client-facing 4-panel progress portal
  if (op === "ops.client.overview") {
    const canReceive =
      ["client", "review_operator"].includes(role) ||
      (s === "live" && SUPERVISING_LAWYER_ROLES.has(role) && membership.client_access === true);
    requireThat(canReceive, 403, "This account has no client portal access.");
    return rawRpc("nomothea_client_portal_overview", { s });
  }

  // All remaining ops require staff membership (clients & secretaries hard-blocked)
  requireThat(STAFF_ROLES.has(role), 403, "Staff access is required for practice operations.");

  // --- Dashboards & Matter Assignment ---
  if (op === "ops.paralegal.today") {
    return rawRpc("nomothea_paralegal_today", { s });
  }
  if (op === "ops.lawyer.overview") {
    requireThat(LAWYER_ROLES.has(role), 403, "Lawyer access is required for the supervising overview.");
    return rawRpc("nomothea_lawyer_overview", { s });
  }
  if (op === "ops.matter.list") {
    if (SUPERVISING_LAWYER_ROLES.has(role)) {
      const office = await rawRpc("nomothea_portal_office", { s });
      const recipients = new Map(
        (Array.isArray(office?.recipients) ? office.recipients : []).map((r) => [r.id, r.name || ""])
      );
      const cases = Array.isArray(office?.cases) ? office.cases : [];
      return cases.map((c) => ({
        id: c.id,
        file_ref: c.file_ref || "",
        title: c.title || "",
        stage: c.stage || "",
        client_name: recipients.get(c.recipient_id) || c.title || ""
      }));
    }
    let accessible = null;
    try {
      accessible = await rawRpc("nomothea_matter_list_accessible", { s });
    } catch (err) {
      // Authorization and validation failures must not be bypassed by the fallback.
      if ([400, 401, 403, 409].includes(err?.status)) throw err;
    }
    if (Array.isArray(accessible)) {
      const accessibleSeen = new Map();
      for (const c of accessible) {
        if (!c?.id || accessibleSeen.has(c.id)) continue;
        accessibleSeen.set(c.id, {
          id: c.id,
          file_ref: c.file_ref || "",
          title: c.title || "",
          stage: c.stage || "",
          client_name: c.title || ""
        });
      }
      return [...accessibleSeen.values()];
    }

    const [todayResult, draftsResult] = await Promise.allSettled([
      Promise.resolve().then(() => rawRpc("nomothea_paralegal_today", { s })),
      Promise.resolve().then(() => rawRpc("nomothea_client_draft_list", { s, target_case: null }))
    ]);
    for (const result of [todayResult, draftsResult]) {
      if (result.status === "rejected" && [400, 401, 403, 409].includes(result.reason?.status)) {
        throw result.reason;
      }
    }
    const today = todayResult.status === "fulfilled" ? todayResult.value : null;
    const seen = new Map();
    const collect = (list) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        const id = item?.case_id;
        if (!id || seen.has(id)) continue;
        seen.set(id, {
          id,
          file_ref: item.file_ref || "",
          title: item.case_title || item.title || "",
          stage: item.case_stage || "",
          client_name: item.client_name || item.case_title || item.title || ""
        });
      }
    };
    collect(today?.my_orders);
    collect(today?.all_assigned_orders);
    collect(today?.workstreams);
    collect(today?.recent_field_logs);
    collect(today?.deadlines);
    if (draftsResult.status === "fulfilled") collect(draftsResult.value);
    const failures = [todayResult, draftsResult].filter((result) => result.status === "rejected");
    if (failures.length && seen.size === 0) throw failures[0].reason;
    return [...seen.values()];
  }
  if (op === "ops.matter.status") {
    return rawRpc("nomothea_matter_status", { s, target_case: uuid(p.caseId || p.case_id) });
  }
  if (op === "ops.matter.assignments") {
    requireThat(
      SUPERVISING_LAWYER_ROLES.has(role) && (s === "review" ? role === "review_operator" : true),
      403,
      "Only supervising lawyers may view matter assignments."
    );
    return rawRpc("nomothea_matter_assignment_board", { s });
  }
  if (op === "ops.matter.assign") {
    requireThat(SUPERVISING_LAWYER_ROLES.has(role), 403, "Only supervising lawyers may assign matter staff.");
    const assignRole = value(p.role, 40);
    // The database stores attorney assignments as 'lawyer'.
    const storedRole = assignRole === "attorney" ? "lawyer" : assignRole;
    requireThat(
      ["attorney", "lawyer", "associate", "paralegal", "coordinator"].includes(assignRole),
      400,
      "Select a valid staff assignment role."
    );
    if (p.active === false) {
      return rawRpc("nomothea_matter_assign_staff", {
        s,
        target_case: uuid(p.caseId || p.case_id),
        target_user: uuid(p.userId || p.user_id),
        p_role: storedRole,
        p_can_approve_deadlines: false,
        p_active: false
      });
    }
    const canApprove = p.canApproveDeadlines === true && ["attorney", "associate"].includes(assignRole);
    return rawRpc("nomothea_matter_assign_staff", {
      s,
      target_case: uuid(p.caseId || p.case_id),
      target_user: uuid(p.userId || p.user_id),
      p_role: storedRole,
      p_can_approve_deadlines: canApprove,
      p_active: p.active !== false
    });
  }

  // --- Multi-Agency Workstreams & PH Templates ---
  if (op === "ops.workstream.templates") {
    return rawRpc("nomothea_agency_templates_list", {});
  }
  if (op === "ops.workstream.list") {
    const filters = {};
    if (p.caseId || p.case_id) filters.case_id = uuid(p.caseId || p.case_id);
    if (p.status) filters.status = value(p.status, 40);
    return rawRpc("nomothea_workstream_list", { s, filters });
  }
  if (op === "ops.workstream.create") {
    const rawAgencyType = value(p.agencyType || p.agency_type || "other", 40).toLowerCase();
    const normalizedAgencyType = AGENCY_TYPE_ALIASES[rawAgencyType] || rawAgencyType;
    requireThat(VALID_AGENCY_TYPES.has(normalizedAgencyType), 400, "Select a valid agency type.");
    const payload = {
      case_id: uuid(p.caseId || p.case_id),
      title: value(p.title, 180),
      agency_name: value(p.agencyName || p.agency_name, 140),
      agency_type: normalizedAgencyType,
      responsible_lawyer_id: p.responsibleLawyerId || p.responsible_lawyer_id ? uuid(p.responsibleLawyerId || p.responsible_lawyer_id) : null,
      assigned_paralegal_id: p.assignedParalegalId || p.assigned_paralegal_id ? uuid(p.assignedParalegalId || p.assigned_paralegal_id) : null,
      official_reference_no: p.officialReferenceNo || p.official_reference_no ? value(p.officialReferenceNo || p.official_reference_no, 120) : null,
      due_date: p.dueDate || p.due_date ? (requireThat(isoDate(p.dueDate || p.due_date), 400, "Enter a valid due date."), p.dueDate || p.due_date) : null,
      requirements_summary: typeof (p.requirementsSummary ?? p.requirements_summary) === "string"
        ? (p.requirementsSummary ?? p.requirements_summary).slice(0, 4000)
        : ""
    };
    return rawRpc("nomothea_workstream_create", { s, b: payload });
  }
  if (op === "ops.workstream.update") {
    const payload = { id: uuid(p.id || p.workstreamId || p.workstream_id) };
    if (p.status) payload.status = value(p.status, 40);
    if (typeof p.is_escalated === "boolean") payload.is_escalated = p.is_escalated;
    if (typeof p.isEscalated === "boolean") payload.is_escalated = p.isEscalated;
    if (typeof p.is_blocked === "boolean") payload.is_blocked = p.is_blocked;
    if (p.officialReferenceNo || p.official_reference_no) {
      payload.official_reference_no = value(p.officialReferenceNo || p.official_reference_no, 120);
    }
    if (p.dueDate || p.due_date) {
      const d = p.dueDate || p.due_date;
      requireThat(isoDate(d), 400, "Enter a valid due date.");
      payload.due_date = d;
    }
    if (p.eventSummary || p.event_summary) payload.event_summary = value(p.eventSummary || p.event_summary, 300);
    return rawRpc("nomothea_workstream_update", { s, b: payload });
  }
  if (op === "ops.workstream.event") {
    const eventType = value(p.eventType || p.event_type || p.eventKind || p.event_kind || "note", 40);
    return rawRpc("nomothea_workstream_add_event", {
      s,
      b: {
        workstream_id: uuid(p.workstreamId || p.workstream_id),
        event_type: eventType,
        summary: value(p.summary, 400),
        metadata: p.metadata && typeof p.metadata === "object"
          ? p.metadata
          : p.detail && typeof p.detail === "object"
            ? p.detail
            : {}
      }
    });
  }
  if (op === "ops.workstream.apply_template") {
    return rawRpc("nomothea_workstream_apply_template", {
      s,
      target_workstream: uuid(p.workstreamId || p.workstream_id),
      p_template_key: value(p.templateKey || p.template_key, 80)
    });
  }
  if (op === "ops.workstream.checklist_update") {
    const status = value(p.status, 40);
    requireThat(["pending", "in_progress", "blocked", "completed", "waived"].includes(status), 400, "Invalid checklist status.");
    const payload = {
      item_id: uuid(p.itemId || p.item_id),
      status,
      evidence_ref: p.evidenceRef || p.evidence_ref ? value(p.evidenceRef || p.evidence_ref, 240) : null,
      evidence_file_id: p.evidenceFileId || p.evidence_file_id ? uuid(p.evidenceFileId || p.evidence_file_id) : null,
      notes: typeof p.notes === "string" ? p.notes.slice(0, 2000) : ""
    };
    return rawRpc("nomothea_workstream_checklist_update", { s, b: payload });
  }
  if (op === "ops.workstream.payment_add") {
    const paidOn = p.paidOn || p.paid_on;
    requireThat(isoDate(paidOn), 400, "Enter a valid payment date.");
    return rawRpc("nomothea_workstream_payment_add", {
      s,
      b: {
        workstream_id: uuid(p.workstreamId || p.workstream_id),
        fee_category: value(p.feeCategory || p.fee_category || "other_gov_fee", 40),
        agency_name: value(p.agencyName || p.agency_name, 140),
        amount_centavos: centavos(p.amountCentavos ?? p.amount_centavos ?? p.amount),
        or_number: value(p.orNumber || p.or_number, 80),
        paid_on: paidOn,
        evidence_file_id: p.evidenceFileId || p.evidence_file_id ? uuid(p.evidenceFileId || p.evidence_file_id) : null,
        notes: typeof p.notes === "string" ? p.notes.slice(0, 1000) : ""
      }
    });
  }
  if (op === "ops.workstream.payment_list") {
    return rawRpc("nomothea_workstream_payment_list", {
      s,
      target_case: p.caseId || p.case_id ? uuid(p.caseId || p.case_id) : null,
      target_workstream: p.workstreamId || p.workstream_id ? uuid(p.workstreamId || p.workstream_id) : null
    });
  }
  if (op === "ops.workstream.exception") {
    const exType = value(p.exceptionType || p.exception_type, 40);
    requireThat(
      ["deficiency_notice", "rd_denial_consulta", "missing_client_doc", "agency_system_down", "discrepancy", "other"].includes(exType),
      400,
      "Select a valid exception type."
    );
    const noticeDate = p.noticeDate || p.notice_date || new Date().toISOString().slice(0, 10);
    requireThat(isoDate(noticeDate), 400, "Enter a valid notice date.");
    return rawRpc("nomothea_workstream_log_exception", {
      s,
      b: {
        workstream_id: uuid(p.workstreamId || p.workstream_id),
        exception_type: exType,
        severity: value(p.severity || "high", 20),
        notice_date: noticeDate,
        summary: value(p.summary, 1000)
      }
    });
  }

  // --- Daily Orders ---
  if (op === "ops.order.list") {
    const filters = {};
    if (p.caseId || p.case_id) filters.case_id = uuid(p.caseId || p.case_id);
    if (p.status) filters.status = value(p.status, 40);
    if (p.mineOnly === true || p.mine_only === true) filters.mine_only = true;
    return rawRpc("nomothea_daily_order_list", { s, filters });
  }
  if (op === "ops.order.create") {
    requireThat(LAWYER_ROLES.has(role), 403, "Only lawyers may issue daily orders.");
    const deadlineAt = p.deadlineAt || p.deadline_at || null;
    if (deadlineAt) {
      requireThat(typeof deadlineAt === "string" && Number.isFinite(Date.parse(deadlineAt)), 400, "Enter a valid deadline.");
    }
    return rawRpc("nomothea_daily_order_create", {
      s,
      b: {
        case_id: uuid(p.caseId || p.case_id),
        workstream_id: p.workstreamId || p.workstream_id ? uuid(p.workstreamId || p.workstream_id) : null,
        title: value(p.title, 180),
        instruction_text: value(p.instructionText || p.instruction_text, 4000),
        priority: value(p.priority || "normal", 20),
        ...(deadlineAt ? { deadline_at: new Date(deadlineAt).toISOString() } : {}),
        assignee_ids: Array.isArray(p.assigneeIds || p.assignee_ids) ? (p.assigneeIds || p.assignee_ids).map(uuid) : []
      }
    });
  }
  if (op === "ops.order.update") {
    const status = p.status ? value(p.status, 40) : null;
    if (["cancelled", "returned_for_correction", "revision_requested", "completed"].includes(status)) {
      requireThat(SUPERVISING_LAWYER_ROLES.has(role), 403, "Only supervising lawyers may return, cancel, or complete a daily order.");
    }
    return rawRpc("nomothea_daily_order_update", {
      s,
      b: {
        order_id: uuid(p.orderId || p.order_id),
        status,
        note: typeof p.note === "string" ? p.note.slice(0, 2000) : "",
        completion_evidence: p.completionEvidence || p.completion_evidence ? value(p.completionEvidence || p.completion_evidence, 500) : null
      }
    });
  }
  if (op === "ops.order.acknowledge") {
    return rawRpc("nomothea_daily_order_acknowledge", {
      s,
      target_order: uuid(p.orderId || p.order_id),
      p_note: typeof p.note === "string" ? p.note.slice(0, 1000) : ""
    });
  }

  // --- Field Logs ---
  if (op === "ops.field_log.list") {
    const filters = {};
    if (p.caseId || p.case_id) filters.case_id = uuid(p.caseId || p.case_id);
    if (p.workstreamId || p.workstream_id) filters.workstream_id = uuid(p.workstreamId || p.workstream_id);
    return rawRpc("nomothea_field_log_list", { s, filters });
  }
  if (op === "ops.field_log.submit") {
    return rawRpc("nomothea_field_log_submit", {
      s,
      b: {
        case_id: uuid(p.caseId || p.case_id),
        workstream_id: p.workstreamId || p.workstream_id ? uuid(p.workstreamId || p.workstream_id) : null,
        idempotency_key: value(p.idempotencyKey || p.idempotency_key, 120),
        visit_type: value(p.visitType || p.visit_type || "agency_filing", 40),
        device_recorded_at: p.deviceRecordedAt || p.device_recorded_at || new Date().toISOString(),
        location_description: value(p.locationDescription || p.location_description, 300),
        contacted_person_or_office: typeof (p.contactedPersonOrOffice ?? p.contacted_person_or_office) === "string"
          ? (p.contactedPersonOrOffice ?? p.contacted_person_or_office).slice(0, 200)
          : "",
        purpose: value(p.purpose, 500),
        outcome: typeof p.outcome === "string" ? p.outcome.slice(0, 1000) : "",
        official_receipt_or_ref: p.officialReceiptOrRef || p.official_receipt_or_ref ? value(p.officialReceiptOrRef || p.official_receipt_or_ref, 120) : null,
        follow_up_required: p.followUpRequired === true || p.follow_up_required === true,
        follow_up_date: p.followUpDate || p.follow_up_date ? (requireThat(isoDate(p.followUpDate || p.follow_up_date), 400, "Enter a valid follow-up date."), p.followUpDate || p.follow_up_date) : null,
        notes: typeof p.notes === "string" ? p.notes.slice(0, 4000) : ""
      }
    });
  }
  if (op === "ops.field_log.amend") {
    return rawRpc("nomothea_field_log_amend", {
      s,
      target_log: uuid(p.logId || p.log_id),
      p_reason: value(p.reason, 500),
      p_correction: value(p.correction, 2000)
    });
  }

  // --- Philippine Deadline Approval Gate (CPRA Hard-Block on Paralegals) ---
  if (op === "ops.deadline.list") {
    const filters = {};
    if (p.caseId || p.case_id) filters.case_id = uuid(p.caseId || p.case_id);
    if (p.state) filters.state = value(p.state, 40);
    return rawRpc("nomothea_deadline_list", { s, filters });
  }
  if (op === "ops.deadline.propose") {
    const srcDate = p.sourceDate || p.source_date;
    requireThat(isoDate(srcDate), 400, "Enter a valid source date.");
    return rawRpc("nomothea_deadline_propose", {
      s,
      b: {
        case_id: uuid(p.caseId || p.case_id),
        work_id: uuid(p.workId || p.work_id),
        deadline_type: value(p.deadlineType || p.deadline_type, 60),
        source_document_ref: value(p.sourceDocumentRef || p.source_document_ref, 240),
        source_date: srcDate,
        period_count: Number(p.periodCount ?? p.period_count),
        day_count_mode: value(p.dayCountMode || p.day_count_mode || "calendar_days", 40),
        governing_rule: value(p.governingRule || p.governing_rule, 240)
      }
    });
  }
  if (op === "ops.deadline.approve") {
    requireThat(LAWYER_ROLES.has(role), 403, "Only supervising lawyers may approve computed deadlines (CPRA).");
    const sha = value(p.expectedPayloadSha256 || p.expected_payload_sha256, 64, 64);
    requireThat(/^[a-f0-9]{64}$/i.test(sha), 400, "Valid SHA-256 computation hash is required for lawyer approval.");
    return rawRpc("nomothea_deadline_approve", {
      s,
      target_computation: uuid(p.computationId || p.computation_id),
      expected_payload_sha256: sha.toLowerCase(),
      p_note: typeof p.note === "string" ? p.note.slice(0, 1000) : ""
    });
  }
  if (op === "ops.deadline.reject") {
    requireThat(LAWYER_ROLES.has(role), 403, "Only supervising lawyers may reject computed deadlines.");
    return rawRpc("nomothea_deadline_reject", {
      s,
      target_computation: uuid(p.computationId || p.computation_id),
      p_reason: value(p.reason, 1000)
    });
  }
  if (op === "ops.deadline.calendar_sync") {
    requireThat(LAWYER_ROLES.has(role), 403, "Only supervising lawyers may sync approved deadlines to calendar.");
    return rawRpc("nomothea_deadline_begin_calendar_sync", {
      s,
      target_computation: uuid(p.computationId || p.computation_id),
      p_idempotency_key: value(p.idempotencyKey || p.idempotency_key, 120),
      p_google_calendar_id: value(p.googleCalendarId || p.google_calendar_id || "primary", 200)
    });
  }

  // --- Unified Activity & Comms Log ---
  if (op === "ops.activity.list") {
    return rawRpc("nomothea_activity_log_list", {
      s,
      target_case: p.caseId || p.case_id ? uuid(p.caseId || p.case_id) : null
    });
  }
  if (op === "ops.activity.add") {
    const category = value(p.entryCategory || p.entry_category || "note", 40);
    const visibility = value(p.visibility || "internal", 40);
    requireThat(
      ["note", "comm_verbal", "comm_email", "status_summary", "payment", "exception"].includes(category),
      400,
      "Invalid activity category."
    );
    requireThat(["internal", "client_candidate", "client_released"].includes(visibility), 400, "Invalid visibility.");
    if (visibility === "client_released") {
      requireThat(SUPERVISING_LAWYER_ROLES.has(role), 403, "Only supervising lawyers may mark activity as client_released.");
    }
    return rawRpc("nomothea_activity_log_add", {
      s,
      b: {
        case_id: uuid(p.caseId || p.case_id),
        workstream_id: p.workstreamId || p.workstream_id ? uuid(p.workstreamId || p.workstream_id) : null,
        kind: value(p.kind || "note", 40),
        entry_category: category,
        visibility,
        title: value(p.title, 160),
        body: value(p.body, 10000)
      }
    });
  }

  // --- Internal Paralegal Work Products (separate from client-facing releases) ---
  if (op === "ops.work_product.list") {
    return rawRpc("nomothea_paralegal_work_product_list", {
      s,
      target_case: p.caseId || p.case_id ? uuid(p.caseId || p.case_id) : null
    });
  }
  if (op === "ops.work_product.save") {
    const productType = value(p.productType || p.product_type || "other", 40);
    requireThat(
      ["field_report", "agency_submission", "research_memo", "document_draft", "internal_client_update", "other"].includes(productType),
      400,
      "Select a valid internal work-product type."
    );
    return rawRpc("nomothea_paralegal_work_product_save", {
      s,
      b: {
        id: p.id ? uuid(p.id) : null,
        case_id: uuid(p.caseId || p.case_id),
        product_type: productType,
        title: value(p.title, 160),
        body: value(p.body, 20000)
      }
    });
  }
  if (op === "ops.work_product.submit") {
    return rawRpc("nomothea_paralegal_work_product_submit", {
      s,
      target_product: uuid(p.productId || p.product_id)
    });
  }
  if (op === "ops.work_product.review") {
    requireThat(SUPERVISING_LAWYER_ROLES.has(role), 403, "Only supervising lawyers may review paralegal work products.");
    const action = value(p.action, 40);
    requireThat(["request_revision", "approve_internal"].includes(action), 400, "Select a valid Lawyer review action.");
    const note = typeof p.note === "string" ? p.note.slice(0, 2000) : "";
    if (action === "request_revision") requireThat(note.trim().length >= 3, 400, "Provide clear revision instructions.");
    return rawRpc("nomothea_paralegal_work_product_review", {
      s,
      target_product: uuid(p.productId || p.product_id),
      p_action: action,
      p_note: note
    });
  }

  // --- Phase 4: Capture Once, Promote Upward (Client Update Drafts) ---
  if (op === "ops.client_draft.list") {
    return rawRpc("nomothea_client_draft_list", {
      s,
      target_case: p.caseId || p.case_id ? uuid(p.caseId || p.case_id) : null
    });
  }
  if (op === "ops.client_draft.create") {
    const releaseKind = value(p.releaseKind || p.release_kind || "update", 40);
    requireThat(["update", "milestone", "fee", "document"].includes(releaseKind), 400, "Invalid release kind.");
    const dueDate = p.dueDate || p.due_date || null;
    if (dueDate) requireThat(isoDate(dueDate), 400, "Enter a valid due date.");
    return rawRpc("nomothea_client_draft_create", {
      s,
      b: {
        case_id: uuid(p.caseId || p.case_id),
        recipient_id: p.recipientId || p.recipient_id ? uuid(p.recipientId || p.recipient_id) : null,
        source_kind: value(p.sourceKind || p.source_kind || "manual", 40),
        source_id: p.sourceId || p.source_id ? uuid(p.sourceId || p.source_id) : null,
        release_kind: releaseKind,
        title: value(p.title, 160),
        body: value(p.body, 10000),
        client_action_required: p.clientActionRequired === true || p.client_action_required === true,
        due_date: dueDate
      }
    });
  }
  if (op === "ops.client_draft.approve") {
    requireThat(
      SUPERVISING_LAWYER_ROLES.has(role),
      403,
      "Only supervising lawyers may approve and publish client updates (CPRA)."
    );
    requireThat(b.confirmed === true || p.confirmed === true, 400, "Explicit lawyer confirmation is required before publishing to the client.");
    return rawRpc("nomothea_client_draft_approve_and_publish", {
      s,
      target_draft: uuid(p.draftId || p.draft_id),
      p_review_note: typeof (p.reviewNote ?? p.review_note) === "string" ? (p.reviewNote ?? p.review_note).slice(0, 1000) : ""
    });
  }
  if (op === "ops.client_draft.reject") {
    requireThat(SUPERVISING_LAWYER_ROLES.has(role), 403, "Only supervising lawyers may reject client update drafts.");
    return rawRpc("nomothea_client_draft_reject", {
      s,
      target_draft: uuid(p.draftId || p.draft_id),
      p_review_note: value(p.reviewNote || p.review_note, 1000)
    });
  }

  throw new Problem(404, "Unknown operations action.");
}
