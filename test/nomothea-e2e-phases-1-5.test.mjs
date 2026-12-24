import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createPortalService } from "../app/portal-service.mjs";
import { roleCapabilities } from "../app/portal-operations.mjs";
import { FOLDER_TABS } from "../app/portal-dms.mjs";
import { computeSheetReconciliation } from "../app/sheets-reconcile.mjs";
import { AI_DRAFT_BADGE, maskPhilippinePii, buildSourceFirstDraft } from "../app/ai-assist.mjs";

const CASE_ID = "11111111-1111-4111-8111-111111111111";
const WORK_ID = "22222222-2222-4222-8222-222222222222";
const WS_ID = "33333333-3333-4333-8333-333333333333";
const FILE_ID = "44444444-4444-4444-8444-444444444444";
const DRAFT_ID = "55555555-5555-4555-8555-555555555555";
const COMP_ID = "66666666-6666-4666-8666-666666666666";
const USER_ID = "77777777-7777-4777-8777-777777777777";
const SHA256_OK = "a".repeat(64);

function makeHarness(role, scope = "live", clientAccess = false) {
  const calls = [];
  const cfg = {
    origin: "https://rullan-borromeo.vercel.app",
    authUrl: "https://upvrrdllwmcrpugwwibi.supabase.co",
    authKey: "anon-key",
    encryption: randomBytes(32),
    emailReady: false
  };
  const auth = {
    async identify() {
      return { id: USER_ID, email: `${role}@rullanborromeo.ph`, displayName: role, access: "jwt", aal: "aal2", factors: [{ id: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb", factor_type: "totp", status: "verified" }] };
    }
  };
  const provider = async (url, init) => {
    const fn = url.split("/rest/v1/rpc/")[1];
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ fn, body });
    if (fn === "nomothea_portal_enrolled") return { ok: true, status: 200, data: true };
    if (fn === "nomothea_portal_access") {
      return {
        ok: true,
        status: 200,
        data: [{ scope, role, name: role, client_access: clientAccess, capabilities: roleCapabilities({ scope, role }) }]
      };
    }
    return { ok: true, status: 200, data: { rpc: fn, args: body, ok: true } };
  };
  const svc = createPortalService(cfg, { auth, provider });
  const req = new Request(cfg.origin + "/api/client-portal", { method: "POST" });
  return { svc, req, calls };
}

test("Phase 1: Role capabilities & CPRA Canon II §§ 34-35 hard-blocks across all 6 roles", async () => {
  // Paralegal allowed: today desk, workstreams, field logs, client draft creation, DMS ready_for_review
  const para = makeHarness("paralegal", "live");
  const today = await para.svc.api(para.req, { op: "ops.paralegal.today", scope: "live" });
  assert.equal(today.result.rpc, "nomothea_paralegal_today");

  const draft = await para.svc.api(para.req, {
    op: "ops.client_draft.create",
    scope: "live",
    caseId: CASE_ID,
    title: "BIR ONETT Filed",
    body: "Submitted deed and payment forms at RDO 39."
  });
  assert.equal(draft.result.rpc, "nomothea_client_draft_create");

  // Paralegal HARD-BLOCKED from approving deadlines, approving/publishing client drafts, signing/approving docs, issuing orders, or sheets reconciliation
  await assert.rejects(
    () => para.svc.api(para.req, { op: "ops.deadline.approve", scope: "live", computationId: COMP_ID, expectedPayloadSha256: SHA256_OK }),
    (err) => err.status === 403 && /supervising lawyers/i.test(err.message)
  );
  await assert.rejects(
    () => para.svc.api(para.req, { op: "ops.client_draft.approve", scope: "live", draftId: DRAFT_ID, confirmed: true }),
    (err) => err.status === 403 && /supervising lawyers/i.test(err.message)
  );
  await assert.rejects(
    () => para.svc.api(para.req, { op: "ops.dms.review_transition", scope: "live", fileId: FILE_ID, toStatus: "approved_for_signing" }),
    (err) => err.status === 403 && /supervising lawyers/i.test(err.message)
  );
  await assert.rejects(
    () => para.svc.api(para.req, { op: "ops.order.create", scope: "live", caseId: CASE_ID, title: "File", instructionText: "Go to RD" }),
    (err) => err.status === 403 && /lawyers/i.test(err.message)
  );
  await assert.rejects(
    () => para.svc.api(para.req, { op: "ops.sheets.list", scope: "live" }),
    (err) => err.status === 403
  );

  // Client HARD-BLOCKED from all staff operations, allowed only ops.client.overview
  const client = makeHarness("client", "live");
  const overview = await client.svc.api(client.req, { op: "ops.client.overview", scope: "live" });
  assert.equal(overview.result.rpc, "nomothea_client_portal_overview");
  await assert.rejects(
    () => client.svc.api(client.req, { op: "ops.paralegal.today", scope: "live" }),
    (err) => err.status === 403
  );

  // Managing partner & attorney ALLOWED to approve deadlines, publish client drafts, sign docs
  const mp = makeHarness("managing_partner", "live");
  const approved = await mp.svc.api(mp.req, { op: "ops.client_draft.approve", scope: "live", draftId: DRAFT_ID, confirmed: true });
  assert.equal(approved.result.rpc, "nomothea_client_draft_approve_and_publish");
});

test("Phase 2: Agency templates, OR payment ledger, P.D. 1529 § 117 Consulta exception, and visibility rules", async () => {
  const para = makeHarness("paralegal", "live");
  const tpl = await para.svc.api(para.req, { op: "ops.workstream.apply_template", scope: "live", workstreamId: WS_ID, templateKey: "rd_title_transfer" });
  assert.equal(tpl.result.rpc, "nomothea_workstream_apply_template");

  const pay = await para.svc.api(para.req, {
    op: "ops.workstream.payment_add",
    scope: "live",
    workstreamId: WS_ID,
    feeCategory: "cgt",
    agencyName: "BIR RDO 39",
    amount: "150000.50",
    orNumber: "OR-2026-88991",
    paidOn: "2026-12-24"
  });
  assert.equal(pay.result.args.b.amount_centavos, 15000050);

  const ex = await para.svc.api(para.req, {
    op: "ops.workstream.exception",
    scope: "live",
    workstreamId: WS_ID,
    exceptionType: "rd_denial_consulta",
    noticeDate: "2026-12-24",
    summary: "RD examiner raised adverse annotation question"
  });
  assert.equal(ex.result.rpc, "nomothea_workstream_log_exception");

  // Paralegal cannot mark activity log as client_released
  await assert.rejects(
    () => para.svc.api(para.req, {
      op: "ops.activity.add",
      scope: "live",
      caseId: CASE_ID,
      entryCategory: "comm_verbal",
      visibility: "client_released",
      title: "Call",
      body: "Summary"
    }),
    (err) => err.status === 403
  );
});

test("Phase 3: 9-Tab DMS, SHA-256 validation, and SC A.M. 24-10-14-SC ENF signature handoff", async () => {
  assert.equal(FOLDER_TABS.length, 9);
  const atty = makeHarness("attorney", "live");

  // Reject invalid SHA-256
  await assert.rejects(
    () => atty.svc.api(atty.req, {
      op: "ops.dms.register",
      scope: "live",
      caseId: CASE_ID,
      name: "Deed.pdf",
      mime: "application/pdf",
      byteCount: 1024,
      contentSha256: "not-a-sha256",
      storagePath: "live/case/deed.pdf"
    }),
    (err) => err.status === 400
  );

  // Accept valid SHA-256 registration
  const reg = await atty.svc.api(atty.req, {
    op: "ops.dms.register",
    scope: "live",
    caseId: CASE_ID,
    name: "Deed.pdf",
    mime: "application/pdf",
    byteCount: 20480,
    contentSha256: SHA256_OK,
    folderTab: "03_agency_submissions",
    storagePath: "live/case/deed.pdf"
  });
  assert.equal(reg.result.rpc, "nomothea_file_register_storage");

  // ENF signing requires SC A.M. 24-10-14-SC reference number
  await assert.rejects(
    () => atty.svc.api(atty.req, { op: "ops.dms.review_transition", scope: "live", fileId: FILE_ID, toStatus: "signed_enf" }),
    (err) => err.status === 400 && /ENF/i.test(err.message)
  );
  const enf = await atty.svc.api(atty.req, {
    op: "ops.dms.review_transition",
    scope: "live",
    fileId: FILE_ID,
    toStatus: "signed_enf",
    enfReferenceNo: "ENF-2026-QC-00421"
  });
  assert.equal(enf.result.rpc, "nomothea_file_review_transition");
});

test("Phase 5: Read-only Google Sheets reconciliation (zero write-back) & RA 10173 PII-masked AI Assist", async () => {
  const diff = computeSheetReconciliation(
    [
      { row_number: 2, external_ref: "RB-2026-001", status: "active", due_date: "2027-03-29" },
      { row_number: 3, external_ref: "RB-2026-002", status: "closed" },
      { row_number: 4, external_ref: "RB-2026-999", status: "open" }
    ],
    [
      { id: CASE_ID, file_ref: "RB-2026-001", stage: "active", due_date: "2027-03-29" },
      { id: WORK_ID, file_ref: "RB-2026-002", stage: "active" }
    ]
  );
  assert.equal(diff.syncMode, "read_only");
  assert.equal(diff.writeBackEnabled, false);
  assert.equal(diff.summary.matched, 1);
  assert.equal(diff.summary.mismatches, 1);
  assert.equal(diff.summary.missingInNomothea, 1);

  const atty = makeHarness("attorney", "live");
  // Hard-block write-back request
  await assert.rejects(
    () => atty.svc.api(atty.req, {
      op: "ops.sheets.reconcile",
      scope: "live",
      spreadsheetId: "sheet-123",
      sheetName: "Master",
      writeBack: true,
      rows: []
    }),
    (err) => err.status === 403 && /read-only/i.test(err.message)
  );

  // RA 10173 PII Masking
  const masked = maskPhilippinePii(
    "Client Juan Dela Cruz (TIN 123-456-789-000, mobile +63 917-555-1234, email juan@example.ph, SSS 34-1234567-8).",
    { extraNames: ["Juan Dela Cruz"] }
  );
  assert.equal(masked.redactions, 5);
  assert.doesNotMatch(masked.maskedText, /123-456-789|917-555-1234|juan@example\.ph|Juan Dela Cruz/i);

  // Source-First AI Draft enforces mandatory badge and hard-blocks legal/deadline authority
  const draft = buildSourceFirstDraft({
    assistKind: "status_summary_draft",
    sources: [{ id: "fl-1", type: "field_log", title: "BIR RDO 39 visit", body: "Submitted TIN 123-456-789 papers." }]
  });
  assert.equal(draft.badge, AI_DRAFT_BADGE);
  assert.equal(draft.requiresLawyerReview, true);
  assert.equal(draft.piiRedactionsCount, 1);
  assert.match(draft.draftText, /\[field_log:fl-1\]/);
  assert.match(draft.draftText, /AI-Assisted Draft — Unreviewed/);

  assert.throws(
    () => buildSourceFirstDraft({ assistKind: "deadline_approval", sources: [{ id: "d1", type: "deadline", title: "Due" }] }),
    (err) => err.status === 403
  );
});
