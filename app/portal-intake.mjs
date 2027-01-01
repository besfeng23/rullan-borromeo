// Backend Intake, Secretary Workspace, Consultation Scheduling, and Lawyer Review Service
// Enforces strict role separation (defense-in-depth alongside PostgreSQL SECURITY DEFINER RPCs).
import { Problem, email as normalizeEmail, requireThat, uuid, value } from "./common.mjs";
import { COMM_TEMPLATES, dispatchFirmEmail, emailTransportStatus, normalizeOutboundEmail } from "./intake-email.mjs";

const SUPERVISING_LAWYER_ROLES = new Set([
  "review_operator",
  "managing_partner",
  "admin",
  "attorney",
]);

const INTAKE_ROLES = new Set([
  "review_operator",
  "managing_partner",
  "admin",
  "attorney",
  "secretary",
]);

const STAFF_TIMELINE_ROLES = new Set([
  "review_operator",
  "managing_partner",
  "admin",
  "attorney",
  "associate",
  "paralegal",
  "coordinator",
]);

export const INTAKE_ACTIONS = new Set([
  "intake.list",
  "intake.detail",
  "intake.update_admin",
  "intake.note.add",
  "intake.comm.templates",
  "intake.comm.send",
  "intake.comm.log_inbound",
  "intake.availability.list",
  "intake.availability.manage",
  "intake.consultation.propose",
  "intake.consultation.confirm",
  "intake.consultation.reschedule",
  "intake.consultation.cancel",
  "intake.forward_to_lawyer",
  "intake.lawyer.decision",
  "intake.lawyer.authorize_matter",
  "ops.matter.timeline",
]);

function isSupervisingLawyer(scope, role) {
  return scope === "review" ? role === "review_operator" : SUPERVISING_LAWYER_ROLES.has(role);
}

function canManageIntake(scope, role) {
  if (scope === "review") return role === "review_operator" || role === "secretary";
  return INTAKE_ROLES.has(role);
}

function isoTimestamp(raw, fieldName = "timestamp") {
  requireThat(typeof raw === "string" && raw.trim().length >= 10 && raw.trim().length <= 64, 400, `Enter a valid ${fieldName}.`);
  const parsed = Date.parse(raw.trim());
  requireThat(Number.isFinite(parsed), 400, `Enter a valid ${fieldName}.`);
  return new Date(parsed).toISOString();
}

export async function intakeAction(op, b, { membership, rawRpc, user, cfg = {}, env = process.env, fetcher = globalThis.fetch }) {
  const s = b.scope;
  const role = membership?.role;
  const p = b.payload && typeof b.payload === "object" && !Array.isArray(b.payload) ? b.payload : b;

  // Unified matter timeline (supervising lawyers + assigned paralegals/staff; clients blocked)
  if (op === "ops.matter.timeline") {
    requireThat(STAFF_TIMELINE_ROLES.has(role), 403, "Matter staff access is required for matter activity history.");
    return rawRpc("nomothea_matter_unified_timeline", { s, target_case: uuid(p.caseId || p.case_id) });
  }

  // All remaining intake actions require Secretary or Supervising Lawyer (paralegal & client hard-blocked)
  requireThat(
    canManageIntake(s, role),
    403,
    "Only the administrative intake desk (secretary) or supervising lawyers may access inquiries."
  );

  const lawyer = isSupervisingLawyer(s, role);

  if (op === "intake.comm.templates") {
    return {
      transport: emailTransportStatus(cfg, env),
      templates: COMM_TEMPLATES.map((t) => ({
        key: t.key,
        label: t.label,
        subjectPrefix: t.subjectPrefix,
        body: t.body({
          clientName: typeof p.clientName === "string" ? p.clientName.slice(0, 120) : "",
          reference: typeof p.reference === "string" ? p.reference.slice(0, 40) : "",
        }),
      })),
    };
  }

  if (op === "intake.list") {
    const filters = {};
    if (p.workflowStatus || p.workflow_status) filters.workflow_status = value(p.workflowStatus || p.workflow_status, 40);
    if (p.urgency) filters.urgency = value(p.urgency, 20);
    if (p.search) filters.search = value(p.search, 120);
    const data = await rawRpc("nomothea_intake_list", { s, filters });
    return { ...data, email_transport: emailTransportStatus(cfg, env) };
  }

  if (op === "intake.detail") {
    const data = await rawRpc("nomothea_intake_detail", { s, target_inquiry: uuid(p.inquiryId || p.inquiry_id || p.id) });
    return { ...data, email_transport: emailTransportStatus(cfg, env) };
  }

  if (op === "intake.update_admin") {
    const inquiryId = uuid(p.inquiryId || p.inquiry_id || p.id);
    const payload = { inquiry_id: inquiryId };
    if (p.workflowStatus || p.workflow_status) {
      const st = value(p.workflowStatus || p.workflow_status, 40);
      const allowed = [
        "new",
        "awaiting_review",
        "awaiting_client_info",
        "follow_up_required",
        "consultation_pending",
        "ready_for_lawyer_review",
        "closed",
      ];
      requireThat(
        allowed.includes(st),
        403,
        "Legal decisions and matter creation require supervising lawyer authority."
      );
      payload.workflow_status = st;
    }
    if (p.urgency) {
      const u = value(p.urgency, 20);
      requireThat(["low", "normal", "high", "urgent"].includes(u), 400, "Choose a valid urgency level.");
      payload.urgency = u;
    }
    if (p.claimSelf === true || p.claim_self === true) payload.claim_self = true;
    if (p.duplicateOfInquiryId !== undefined || p.duplicate_of_inquiry_id !== undefined) {
      const dup = p.duplicateOfInquiryId ?? p.duplicate_of_inquiry_id;
      payload.duplicate_of_inquiry_id = dup ? uuid(dup) : null;
    }
    if (typeof (p.duplicateWarning ?? p.duplicate_warning) === "string") {
      payload.duplicate_warning = (p.duplicateWarning ?? p.duplicate_warning).trim().slice(0, 400);
    }
    if (Array.isArray(p.missingInfoItems || p.missing_info_items)) {
      const items = (p.missingInfoItems || p.missing_info_items).slice(0, 30).map((item, idx) => ({
        id: typeof item?.id === "string" && item.id.trim() ? item.id.trim().slice(0, 64) : `req-${idx + 1}`,
        label: value(item?.label, 240),
        status: item?.status === "received" ? "received" : "requested",
        requested_at: typeof item?.requested_at === "string" ? item.requested_at.slice(0, 40) : new Date().toISOString(),
        received_at: item?.status === "received"
          ? typeof item?.received_at === "string"
            ? item.received_at.slice(0, 40)
            : new Date().toISOString()
          : null,
      }));
      payload.missing_info_items = items;
    }
    if (p.nextFollowUpAt !== undefined || p.next_follow_up_at !== undefined) {
      const rawFollowUp = p.nextFollowUpAt ?? p.next_follow_up_at;
      payload.next_follow_up_at = rawFollowUp ? isoTimestamp(rawFollowUp, "follow-up date") : null;
    }
    if (typeof (p.intakeSummary ?? p.intake_summary) === "string") {
      payload.intake_summary = (p.intakeSummary ?? p.intake_summary).slice(0, 4000);
    }
    if (typeof (p.isUatTest ?? p.is_uat_test) === "boolean") {
      payload.is_uat_test = Boolean(p.isUatTest ?? p.is_uat_test);
    }
    if (typeof (p.auditSummary ?? p.audit_summary) === "string") {
      payload.audit_summary = (p.auditSummary ?? p.audit_summary).trim().slice(0, 300);
    }
    return rawRpc("nomothea_intake_update_admin", { s, b: payload });
  }

  if (op === "intake.note.add") {
    const noteType = value(p.noteType || p.note_type || "administrative", 40);
    requireThat(
      ["administrative", "call_log", "follow_up", "privileged_legal"].includes(noteType),
      400,
      "Choose a valid note type."
    );
    if (noteType === "privileged_legal") {
      requireThat(lawyer, 403, "Only supervising lawyers may record privileged legal notes.");
    }
    return rawRpc("nomothea_intake_note_add", {
      s,
      b: {
        inquiry_id: uuid(p.inquiryId || p.inquiry_id),
        note_type: noteType,
        body: value(p.body, 8000, 1),
      },
    });
  }

  if (op === "intake.comm.send") {
    const inquiryId = uuid(p.inquiryId || p.inquiry_id);
    const normalized = normalizeOutboundEmail({ ...p, inquiryId });
    const confirmed = p.confirmed === true || b.confirmed === true;
    requireThat(confirmed, 400, "Confirm the recipient and message before recording or sending.");

    // Step 1: Record atomically with idempotency_key BEFORE dispatch to prevent duplicate sends.
    const transport = emailTransportStatus(cfg, env);
    const initialStatus = normalized.dryRun || !transport.configured ? "recorded_manual" : "queued";
    const recorded = await rawRpc("nomothea_intake_comm_record", {
      s,
      b: {
        inquiry_id: inquiryId,
        direction: "outbound",
        channel: "email",
        comm_type: normalized.commType,
        sender_identity: transport.senderAddress || (user?.email ? `${user.email} (recorded via Nomothea)` : "Rullan-Borromeo Law Intake"),
        recipient_email: normalized.recipientEmail,
        recipient_name: normalized.recipientName,
        subject: normalized.subject,
        body: normalized.body,
        delivery_status: initialStatus,
        provider_name: normalized.dryRun ? "uat_dry_run" : transport.configured ? "authorized_webhook" : "manual_log_only",
        idempotency_key: normalized.idempotencyKey,
        is_uat_test: normalized.dryRun,
      },
    });

    if (recorded?.duplicate_replayed === true) {
      return {
        ...recorded,
        external_email_sent: false,
        duplicate_prevented: true,
        notice: "Duplicate send prevented; returning the previously recorded communication.",
      };
    }

    if (initialStatus === "recorded_manual") {
      return {
        ...recorded,
        external_email_sent: false,
        notice: normalized.dryRun
          ? "Recorded in UAT dry-run mode (no external email sent)."
          : transport.limitation,
      };
    }

    // Step 2: Attempt authorized server-side delivery and record honest outcome.
    const outcome = await dispatchFirmEmail(normalized, { cfg, env, fetcher });
    const updated = await rawRpc("nomothea_intake_comm_update_delivery", {
      s,
      b: {
        communication_id: recorded.id,
        delivery_status: outcome.deliveryStatus,
        provider_name: outcome.providerName,
        provider_message_id: outcome.providerMessageId,
        delivery_error: outcome.deliveryError,
      },
    });
    return {
      ...updated,
      external_email_sent: outcome.externalEmailSent,
      notice: outcome.deliveryError || outcome.note || "Email accepted by authorized mail provider.",
    };
  }

  if (op === "intake.comm.log_inbound") {
    const inquiryId = uuid(p.inquiryId || p.inquiry_id);
    const channel = value(p.channel || "email", 20);
    requireThat(["email", "phone", "in_person"].includes(channel), 400, "Choose a valid inbound channel.");
    const sender = channel === "email"
      ? normalizeEmail(p.senderIdentity || p.sender_identity || p.fromEmail || p.from_email)
      : value(p.senderIdentity || p.sender_identity || "Prospective client", 254);
    const recipient = normalizeEmail(p.recipientEmail || p.recipient_email || user?.email || "intake@borromeo-rullan-law.com");
    const subject = value(p.subject || (channel === "phone" ? "Inbound client call" : "Client email reply"), 240);
    const body = value(p.body, 20000, 1);
    const idempotencyKey =
      typeof (p.idempotencyKey || p.idempotency_key) === "string" &&
      (p.idempotencyKey || p.idempotency_key).trim().length >= 8
        ? (p.idempotencyKey || p.idempotency_key).trim().slice(0, 160)
        : "inb-" + Date.now() + "-" + Math.random().toString(16).slice(2, 10);

    return rawRpc("nomothea_intake_comm_record", {
      s,
      b: {
        inquiry_id: inquiryId,
        direction: "inbound",
        channel,
        comm_type: "client_reply",
        sender_identity: sender,
        recipient_email: recipient,
        recipient_name: typeof (p.recipientName ?? p.recipient_name) === "string" ? (p.recipientName ?? p.recipient_name).slice(0, 160) : "",
        subject,
        body,
        delivery_status: "recorded_manual",
        provider_name: "manual_inbound_log",
        idempotency_key: idempotencyKey,
        is_uat_test: Boolean(p.isUatTest ?? p.is_uat_test),
      },
    });
  }

  if (op === "intake.availability.list") {
    const filters = {};
    if (p.status) filters.status = value(p.status, 20);
    return rawRpc("nomothea_consultation_availability_list", { s, filters });
  }

  if (op === "intake.availability.manage") {
    requireThat(lawyer, 403, "Only supervising lawyers may define or change consultation availability.");
    const action = value(p.action || "create", 20);
    requireThat(["create", "block", "unblock", "delete"].includes(action), 400, "Invalid availability action.");
    const payload = { action };
    if (action === "create") {
      payload.slot_start_at = isoTimestamp(p.slotStartAt || p.slot_start_at, "start time");
      payload.slot_end_at = isoTimestamp(p.slotEndAt || p.slot_end_at, "end time");
      requireThat(Date.parse(payload.slot_end_at) > Date.parse(payload.slot_start_at), 400, "End time must be after start time.");
      const mode = value(p.mode || "video", 20);
      requireThat(["in_person", "video", "phone"].includes(mode), 400, "Choose a valid consultation mode.");
      payload.mode = mode;
      payload.timezone = value(p.timezone || "Asia/Manila", 64);
      payload.notes = typeof p.notes === "string" ? p.notes.slice(0, 500) : "";
    } else {
      payload.availability_id = uuid(p.availabilityId || p.availability_id || p.id);
    }
    return rawRpc("nomothea_consultation_availability_manage", { s, b: payload });
  }

  if (op === "intake.consultation.propose") {
    const payload = { inquiry_id: uuid(p.inquiryId || p.inquiry_id) };
    if (p.availabilityId || p.availability_id) {
      payload.availability_id = uuid(p.availabilityId || p.availability_id);
    } else {
      payload.proposed_start_at = isoTimestamp(p.proposedStartAt || p.proposed_start_at, "start time");
      payload.proposed_end_at = isoTimestamp(p.proposedEndAt || p.proposed_end_at, "end time");
      requireThat(Date.parse(payload.proposed_end_at) > Date.parse(payload.proposed_start_at), 400, "End time must be after start time.");
    }
    if (p.lawyerId || p.lawyer_id) payload.lawyer_id = uuid(p.lawyerId || p.lawyer_id);
    if (p.mode) {
      const mode = value(p.mode, 20);
      requireThat(["in_person", "video", "phone"].includes(mode), 400, "Choose a valid consultation mode.");
      payload.mode = mode;
    }
    payload.location_or_link = typeof (p.locationOrLink ?? p.location_or_link) === "string"
      ? (p.locationOrLink ?? p.location_or_link).slice(0, 500)
      : "";
    payload.admin_notes = typeof (p.adminNotes ?? p.admin_notes) === "string"
      ? (p.adminNotes ?? p.admin_notes).slice(0, 2000)
      : "";
    return rawRpc("nomothea_consultation_booking_action", { s, op: "propose", b: payload });
  }

  if (op === "intake.consultation.confirm") {
    return rawRpc("nomothea_consultation_booking_action", {
      s,
      op: "confirm",
      b: {
        booking_id: uuid(p.bookingId || p.booking_id || p.id),
        location_or_link: typeof (p.locationOrLink ?? p.location_or_link) === "string"
          ? (p.locationOrLink ?? p.location_or_link).slice(0, 500)
          : "",
        admin_notes: typeof (p.adminNotes ?? p.admin_notes) === "string"
          ? (p.adminNotes ?? p.admin_notes).slice(0, 2000)
          : "",
      },
    });
  }

  if (op === "intake.consultation.reschedule") {
    const payload = {
      booking_id: uuid(p.bookingId || p.booking_id || p.id),
      admin_notes: typeof (p.adminNotes ?? p.admin_notes) === "string"
        ? (p.adminNotes ?? p.admin_notes).slice(0, 2000)
        : "",
    };
    if (p.availabilityId || p.availability_id) {
      payload.availability_id = uuid(p.availabilityId || p.availability_id);
    } else {
      payload.proposed_start_at = isoTimestamp(p.proposedStartAt || p.proposed_start_at, "new start time");
      payload.proposed_end_at = isoTimestamp(p.proposedEndAt || p.proposed_end_at, "new end time");
      requireThat(Date.parse(payload.proposed_end_at) > Date.parse(payload.proposed_start_at), 400, "End time must be after start time.");
    }
    return rawRpc("nomothea_consultation_booking_action", { s, op: "reschedule", b: payload });
  }

  if (op === "intake.consultation.cancel") {
    return rawRpc("nomothea_consultation_booking_action", {
      s,
      op: "cancel",
      b: {
        booking_id: uuid(p.bookingId || p.booking_id || p.id),
        admin_notes: typeof (p.adminNotes ?? p.admin_notes) === "string"
          ? (p.adminNotes ?? p.admin_notes).slice(0, 2000)
          : "",
      },
    });
  }

  if (op === "intake.forward_to_lawyer") {
    return rawRpc("nomothea_intake_forward_to_lawyer", {
      s,
      target_inquiry: uuid(p.inquiryId || p.inquiry_id || p.id),
      p_handoff_summary: typeof (p.handoffSummary ?? p.handoff_summary) === "string"
        ? (p.handoffSummary ?? p.handoff_summary).trim().slice(0, 4000)
        : "",
    });
  }

  if (op === "intake.lawyer.decision") {
    requireThat(lawyer, 403, "Only supervising lawyers may make legal review and engagement decisions.");
    const decision = value(p.decision, 40);
    requireThat(
      ["mark_under_review", "return_to_secretary", "accept", "decline"].includes(decision),
      400,
      "Select a valid lawyer decision."
    );
    const note = typeof p.note === "string" ? p.note.trim().slice(0, 2000) : "";
    if (decision !== "mark_under_review") {
      requireThat(note.length >= 3, 400, "Record a clear decision note or instruction.");
    }
    return rawRpc("nomothea_intake_lawyer_decision", {
      s,
      b: {
        inquiry_id: uuid(p.inquiryId || p.inquiry_id || p.id),
        decision,
        note,
      },
    });
  }

  if (op === "intake.lawyer.authorize_matter") {
    requireThat(lawyer, 403, "Only supervising lawyers may authorize matter creation.");
    const initialStage = p.initialStage || p.initial_stage || "engaged";
    requireThat(["conflict_cleared", "engaged"].includes(initialStage), 400, "Invalid initial matter stage.");
    const payload = {
      inquiry_id: uuid(p.inquiryId || p.inquiry_id || p.id),
      initial_stage: initialStage,
    };
    if (p.caseId || p.case_id) payload.case_id = uuid(p.caseId || p.case_id);
    if (p.reference) payload.reference = value(p.reference, 40);
    if (p.title) payload.title = value(p.title, 140);
    if (p.category) payload.category = value(p.category, 100);
    if (p.parties) payload.parties = value(p.parties, 1000);
    if (p.summary) payload.summary = value(p.summary, 4000);
    if (p.conflictReason || p.conflict_reason) payload.conflict_reason = value(p.conflictReason || p.conflict_reason, 2000);
    if (p.engagementReason || p.engagement_reason) payload.engagement_reason = value(p.engagementReason || p.engagement_reason, 2000);
    return rawRpc("nomothea_intake_authorize_matter", { s, b: payload });
  }

  throw new Problem(404, "Unknown intake action.");
}
