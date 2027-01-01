// Server-side Email-First Client Communication Helper for Nomothea (Rullan-Borromeo Law).
// Zero secrets in browser code, zero AWS dependencies, honest delivery status reporting.
// Never marks an email as 'sent' unless an authorized server-side transport confirms acceptance.
import { createHash } from "node:crypto";
import { email as normalizeEmail, requireThat, value } from "./common.mjs";

export const COMM_TEMPLATES = Object.freeze([
  {
    key: "acknowledgment",
    label: "Inquiry Acknowledgment",
    subjectPrefix: "Rullan-Borromeo Law — Consultation Inquiry Received",
    body: (ctx) =>
      `Dear ${ctx.clientName || "Prospective Client"},\n\nThank you for contacting Rullan-Borromeo Law regarding your inquiry (${ctx.reference || "Ref pending"}).\n\nOur administrative intake desk has received your submission and will review the initial details before coordinating with counsel. Please note that this acknowledgment does not establish a lawyer-client relationship or confirm a consultation appointment.\n\nRespectfully,\nAdministrative Intake Desk\nRullan-Borromeo Law · Quezon City`,
  },
  {
    key: "missing_info_request",
    label: "Request Missing Information",
    subjectPrefix: "Rullan-Borromeo Law — Additional Information Requested",
    body: (ctx) =>
      `Dear ${ctx.clientName || "Prospective Client"},\n\nRegarding your inquiry (${ctx.reference || "Ref pending"}), please reply with the following administrative details so our office can complete intake preparation for counsel review:\n\n- [List missing documents or information]\n\nPlease do not send sensitive original identifiers until counsel confirms an appropriate channel.\n\nRespectfully,\nAdministrative Intake Desk\nRullan-Borromeo Law`,
  },
  {
    key: "receipt_confirmation",
    label: "Document / Reply Receipt Confirmation",
    subjectPrefix: "Rullan-Borromeo Law — Receipt Confirmed",
    body: (ctx) =>
      `Dear ${ctx.clientName || "Prospective Client"},\n\nWe confirm receipt of your latest reply for inquiry ${ctx.reference || ""}. Your file is being prepared for review by our supervising lawyer.\n\nRespectfully,\nAdministrative Intake Desk\nRullan-Borromeo Law`,
  },
  {
    key: "consultation_proposal",
    label: "Consultation Time Proposal",
    subjectPrefix: "Rullan-Borromeo Law — Proposed Consultation Schedule",
    body: (ctx) =>
      `Dear ${ctx.clientName || "Prospective Client"},\n\nRegarding your inquiry (${ctx.reference || ""}), counsel has the following available consultation slot(s) (Manila time):\n\n- [Proposed date, time, and video/in-person mode]\n\nPlease reply to confirm your preferred slot or request an alternative schedule.\n\nRespectfully,\nAdministrative Intake Desk\nRullan-Borromeo Law`,
  },
  {
    key: "appointment_confirmation",
    label: "Appointment Confirmation",
    subjectPrefix: "Rullan-Borromeo Law — Consultation Confirmed",
    body: (ctx) =>
      `Dear ${ctx.clientName || "Prospective Client"},\n\nYour initial consultation for inquiry ${ctx.reference || ""} is confirmed.\n\nSchedule: [Date & Time, Manila]\nMode / Location: [Mode / Office Address or Meeting Link]\n\nPlease reply if you need to reschedule.\n\nRespectfully,\nAdministrative Intake Desk\nRullan-Borromeo Law`,
  },
  {
    key: "reschedule",
    label: "Consultation Rescheduling",
    subjectPrefix: "Rullan-Borromeo Law — Updated Consultation Schedule",
    body: (ctx) =>
      `Dear ${ctx.clientName || "Prospective Client"},\n\nWe have updated your consultation schedule for inquiry ${ctx.reference || ""}.\n\nNew Schedule: [Updated Date & Time, Manila]\n\nPlease reply to confirm this adjustment.\n\nRespectfully,\nAdministrative Intake Desk\nRullan-Borromeo Law`,
  },
  {
    key: "follow_up",
    label: "Administrative Follow-Up",
    subjectPrefix: "Rullan-Borromeo Law — Following Up on Your Inquiry",
    body: (ctx) =>
      `Dear ${ctx.clientName || "Prospective Client"},\n\nWe are following up regarding your inquiry (${ctx.reference || ""}). Please let us know if you would like to proceed with providing the requested information or scheduling a consultation.\n\nRespectfully,\nAdministrative Intake Desk\nRullan-Borromeo Law`,
  },
]);

export function emailTransportStatus(cfg = {}, env = process.env) {
  const emailReady = cfg.emailReady === true || env.NOMOTHEA_EMAIL_READY === "true";
  const sender = String(env.NOMOTHEA_EMAIL_SENDER || "").trim();
  const webhookUrl = String(env.NOMOTHEA_EMAIL_WEBHOOK_URL || "").trim();
  const hasWebhook = /^https:\/\/[a-z0-9.-]+(?::\d+)?\/.+/i.test(webhookUrl);
  const configured = Boolean(emailReady && sender && hasWebhook);
  return {
    configured,
    mode: configured ? "authorized_server_transport" : "manual_recording_only",
    senderConfigured: Boolean(sender),
    senderAddress: configured ? sender : null,
    limitation: configured
      ? null
      : "Outbound email delivery is not activated yet (NOMOTHEA_EMAIL_READY is false or firm sender credentials are not configured). Correspondence is recorded in Nomothea history without sending an external email.",
  };
}

export function normalizeOutboundEmail(input) {
  requireThat(input && typeof input === "object" && !Array.isArray(input), 400, "Invalid communication payload.");
  const to = normalizeEmail(input.recipientEmail || input.recipient_email);
  const subject = value(input.subject, 240, 2);
  const body = value(input.body, 20000, 5);
  requireThat(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(subject), 400, "Remove unsupported characters from the subject.");
  requireThat(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body), 400, "Remove unsupported characters from the message.");
  const commType = value(input.commType || input.comm_type || "general", 40);
  const allowedTypes = [
    "acknowledgment",
    "missing_info_request",
    "receipt_confirmation",
    "follow_up",
    "consultation_proposal",
    "appointment_confirmation",
    "reschedule",
    "general",
  ];
  requireThat(allowedTypes.includes(commType), 400, "Select a valid communication type.");
  const recipientName = typeof (input.recipientName ?? input.recipient_name) === "string"
    ? (input.recipientName ?? input.recipient_name).trim().slice(0, 160)
    : "";
  const idempotencyKey =
    typeof (input.idempotencyKey || input.idempotency_key) === "string" &&
    (input.idempotencyKey || input.idempotency_key).trim().length >= 8
      ? (input.idempotencyKey || input.idempotency_key).trim().slice(0, 160)
      : "comm-" +
        createHash("sha256")
          .update(JSON.stringify([input.inquiryId || input.inquiry_id || "", to, commType, subject, body]))
          .digest("hex")
          .slice(0, 32);

  return {
    recipientEmail: to,
    recipientName,
    commType,
    subject,
    body,
    idempotencyKey,
    dryRun: input.dryRun === true || input.dry_run === true || input.isUatTest === true || input.is_uat_test === true,
  };
}

/**
 * Dispatch an outbound email ONLY when explicitly configured, authorized, and not in UAT/dry-run mode.
 * Never invents delivery confirmation. Returns honest status: 'sent', 'failed', or 'recorded_manual'.
 */
export async function dispatchFirmEmail(payload, { cfg = {}, env = process.env, fetcher = globalThis.fetch } = {}) {
  const status = emailTransportStatus(cfg, env);
  if (payload.dryRun || !status.configured) {
    return {
      deliveryStatus: "recorded_manual",
      providerName: payload.dryRun ? "uat_dry_run" : "manual_log_only",
      providerMessageId: null,
      deliveryError: null,
      senderIdentity: status.senderAddress || "Rullan-Borromeo Law Intake (manual record)",
      externalEmailSent: false,
      note: payload.dryRun
        ? "UAT dry-run mode: recorded in history without sending an external email."
        : status.limitation,
    };
  }

  const webhookUrl = String(env.NOMOTHEA_EMAIL_WEBHOOK_URL || "").trim();
  const webhookToken = String(env.NOMOTHEA_EMAIL_WEBHOOK_TOKEN || "").trim();
  try {
    const res = await fetcher(webhookUrl, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(webhookToken ? { Authorization: `Bearer ${webhookToken}` } : {}),
        "Idempotency-Key": payload.idempotencyKey,
      },
      body: JSON.stringify({
        from: status.senderAddress,
        to: payload.recipientEmail,
        subject: payload.subject,
        text: payload.body,
        idempotency_key: payload.idempotencyKey,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        deliveryStatus: "failed",
        providerName: "authorized_webhook",
        providerMessageId: null,
        deliveryError: `Email provider rejected request (HTTP ${res.status}).`,
        senderIdentity: status.senderAddress,
        externalEmailSent: false,
      };
    }
    const msgId = typeof data?.id === "string" && data.id.trim() ? data.id.trim().slice(0, 160) : null;
    if (!msgId && data?.accepted !== true) {
      return {
        deliveryStatus: "failed",
        providerName: "authorized_webhook",
        providerMessageId: null,
        deliveryError: "Email provider did not confirm message acceptance.",
        senderIdentity: status.senderAddress,
        externalEmailSent: false,
      };
    }
    return {
      deliveryStatus: "sent",
      providerName: "authorized_webhook",
      providerMessageId: msgId || "accepted",
      deliveryError: null,
      senderIdentity: status.senderAddress,
      externalEmailSent: true,
    };
  } catch (err) {
    return {
      deliveryStatus: "failed",
      providerName: "authorized_webhook",
      providerMessageId: null,
      deliveryError: err?.name === "TimeoutError" ? "Email provider timed out." : "Email delivery failed before confirmation.",
      senderIdentity: status.senderAddress,
      externalEmailSent: false,
    };
  }
}
