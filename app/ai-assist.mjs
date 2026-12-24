import { createHash } from "node:crypto";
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

export const AI_DRAFT_BADGE = "AI-Assisted Draft — Unreviewed";

const ALLOWED_ASSIST_KINDS = new Set([
  "status_summary_draft",
  "field_log_digest",
  "client_update_draft",
  "checklist_gap_check"
]);

const FORBIDDEN_AUTHORITY_KINDS = new Set([
  "deadline_approval",
  "legal_opinion",
  "client_release",
  "signature_approval",
  "calendar_auto_save"
]);

export const AI_OPERATIONS = new Set([
  "ops.ai.mask_preview",
  "ops.ai.draft_summary"
]);

/**
 * RA 10173 (Philippine Data Privacy Act) deterministic PII masker.
 * Masks Philippine TINs, SSS/PhilHealth/Pag-IBIG/UMID IDs, email addresses,
 * Philippine mobile numbers (+63 / 09xx), and optional party names before any
 * AI-assisted drafting pass.
 */
export function maskPhilippinePii(inputText, { extraNames = [] } = {}) {
  let text = String(inputText || "");
  let redactions = 0;

  const replaceWithCount = (regex, token) => {
    text = text.replace(regex, () => {
      redactions++;
      return token;
    });
  };

  // Emails
  replaceWithCount(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED_EMAIL]");
  // Philippine mobile numbers (+63 9xx / 09xx-xxx-xxxx)
  replaceWithCount(/(?:\+?63[\s-]?9\d{2}|\b09\d{2})[\s-]?\d{3}[\s-]?\d{4}\b/g, "[REDACTED_PHONE]");
  // Philippine TIN (XXX-XXX-XXX or XXX-XXX-XXX-XXX)
  replaceWithCount(/\b\d{3}-\d{3}-\d{3}(?:-\d{3,5})?\b/g, "[REDACTED_TIN]");
  // SSS / UMID / PhilHealth (XX-XXXXXXX-X or XXXX-XXXXXXX-X)
  replaceWithCount(/\b\d{2,4}-\d{7,9}-\d\b/g, "[REDACTED_GOV_ID]");

  for (const name of extraNames) {
    const clean = String(name || "").trim();
    if (clean.length < 3) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    replaceWithCount(new RegExp(escaped, "gi"), "[REDACTED_PARTY]");
  }

  return { maskedText: text, redactions };
}

/**
 * Source-first deterministic summary drafter.
 * Every statement cites its exact source record ID; never fabricates dates,
 * deadlines, or legal conclusions; always returns the mandatory unreviewed badge.
 */
export function buildSourceFirstDraft({ assistKind, sources = [], partyNames = [] }) {
  requireThat(!FORBIDDEN_AUTHORITY_KINDS.has(assistKind), 403, "AI Assist is prohibited from legal opinions, deadline approvals, signatures, or client releases (CPRA).");
  requireThat(ALLOWED_ASSIST_KINDS.has(assistKind), 400, "Unsupported AI assist kind.");
  requireThat(Array.isArray(sources) && sources.length > 0 && sources.length <= 50, 400, "Provide 1 to 50 source records for source-first drafting.");

  let totalRedactions = 0;
  const citations = [];
  const lines = [];

  for (const src of sources) {
    const srcId = String(src.id || "").trim();
    const srcType = String(src.type || "record").trim();
    const srcTitle = String(src.title || src.summary || "Record").trim();
    const rawBody = String(src.body || src.outcome || src.notes || "").trim();
    if (!srcId) continue;

    const maskedTitle = maskPhilippinePii(srcTitle, { extraNames: partyNames });
    const maskedBody = maskPhilippinePii(rawBody, { extraNames: partyNames });
    totalRedactions += maskedTitle.redactions + maskedBody.redactions;

    citations.push({ id: srcId, type: srcType });
    lines.push(`- [${srcType}:${srcId}] ${maskedTitle.maskedText}${maskedBody.maskedText ? ` — ${maskedBody.maskedText.slice(0, 280)}` : ""}`);
  }

  const header =
    assistKind === "client_update_draft"
      ? "Proposed Client Progress Update (Requires Supervising Lawyer Review):"
      : assistKind === "field_log_digest"
        ? "Field Activity Digest (Source-Cited):"
        : assistKind === "checklist_gap_check"
          ? "Checklist Evidence Review Summary:"
          : "Matter Status Summary Draft (Source-Cited):";

  const draftText = `${header}\n${lines.join("\n")}\n\nNote: ${AI_DRAFT_BADGE}. Verify all dates, statutory deadlines, and legal statements against primary documents before action.`;
  const outputSha256 = createHash("sha256").update(draftText).digest("hex");

  return {
    badge: AI_DRAFT_BADGE,
    assistKind,
    piiRedactionsCount: totalRedactions,
    sourceCitations: citations,
    draftText,
    outputSha256,
    requiresLawyerReview: true
  };
}

export async function aiAssistAction(op, b, { membership, rawRpc }) {
  const s = b.scope;
  const role = membership?.role;
  const p = b.payload && typeof b.payload === "object" && !Array.isArray(b.payload) ? b.payload : b;

  requireThat(STAFF_ROLES.has(role), 403, "Staff access is required for AI-assisted drafting.");

  if (op === "ops.ai.mask_preview") {
    const text = value(p.text, 20000);
    const partyNames = Array.isArray(p.partyNames) ? p.partyNames : [];
    const result = maskPhilippinePii(text, { extraNames: partyNames });
    return { ...result, badge: AI_DRAFT_BADGE };
  }

  if (op === "ops.ai.draft_summary") {
    requireThat(p.optIn === true || p.opt_in === true, 400, "Explicit opt-in confirmation is required to generate an AI-assisted draft.");
    const caseId = uuid(p.caseId || p.case_id);
    const assistKind = value(p.assistKind || p.assist_kind, 60);
    const draft = buildSourceFirstDraft({
      assistKind,
      sources: p.sources,
      partyNames: Array.isArray(p.partyNames) ? p.partyNames : []
    });

    const audit = await rawRpc("nomothea_ai_assist_log", {
      s,
      b: {
        case_id: caseId,
        assist_kind: assistKind,
        pii_redactions_count: draft.piiRedactionsCount,
        source_citations: draft.sourceCitations,
        output_sha256: draft.outputSha256
      }
    });

    return { ...draft, audit };
  }

  throw new Problem(404, "Unknown AI assist action.");
}
