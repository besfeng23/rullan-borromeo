// Production Readiness Remediation & Security Regression Suite (Defects A–I + Scan Verdict + Migrations)
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createPortalService } from "../app/portal-service.mjs";
import { roleCapabilities } from "../app/portal-operations.mjs";
import { documentAction } from "../app/portal-documents.mjs";
import { dmsAction } from "../app/portal-dms.mjs";
import { normalizeOffice, renderOffice } from "../preview/portal-office.js";
import { renderParalegalWorkspace } from "../preview/portal-paralegal.js";
import { renderFieldLogsWorkspace } from "../preview/portal-field-logs.js";
import { renderWorkstreamsWorkspace } from "../preview/portal-workstreams.js";
import { renderWorkProductsWorkspace } from "../preview/portal-work-products.js";
import { renderIntakeDesk } from "../preview/portal-secretary.js";
import { formatManilaDateTime } from "../preview/portal-pickers.js";

const CASE_ID = "a4844596-980f-4329-b4fe-e713597ae1fa";
const FILE_ID = "11111111-1111-4111-8111-111111111111";
const ORDER_ID = "934d27a7-2c95-4dad-9723-81c788e647e1";
const USER_ID = "03fd3197-a6af-4ca4-b9c4-978ae1c79991";
const SHA256_OK = "a".repeat(64);

class FakeEl {
  constructor(tag = "div") {
    this.tag = tag;
    this.dataset = {};
    this.children = [];
    this.listeners = {};
    this.nodes = new Map();
    this.html = "";
    this.textContent = "";
    this.value = "";
    this.disabled = false;
    this.attrs = {};
  }
  set innerHTML(v) { this.html = String(v); }
  get innerHTML() { return this.html; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  querySelector(selector) {
    if (!this.nodes.has(selector)) this.nodes.set(selector, new FakeEl(selector));
    return this.nodes.get(selector);
  }
  querySelectorAll() { return []; }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  replaceChildren() { this.children = []; this.value = ""; }
  append(...items) { this.children.push(...items); }
  remove() {}
  contains() { return true; }
}

async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

function makeService(role, rpcResult = () => ({ ok: true, status: 200, data: [] })) {
  const calls = [];
  const cfg = {
    origin: "https://rullan-borromeo.vercel.app",
    authUrl: "https://upvrrdllwmcrpugwwibi.supabase.co",
    authKey: "anon-key",
    encryption: randomBytes(32),
    emailReady: false,
  };
  const auth = {
    async identify() {
      return {
        id: USER_ID,
        email: `${role}@rnb.com`,
        displayName: role,
        access: "jwt",
        aal: "aal2",
        factors: [{ id: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb", factor_type: "totp", status: "verified" }],
      };
    },
  };
  const provider = async (url, init) => {
    const fn = url.split("/rest/v1/rpc/")[1];
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ fn, body });
    if (fn === "nomothea_portal_enrolled") return { ok: true, status: 200, data: true };
    if (fn === "nomothea_portal_access") {
      return { ok: true, status: 200, data: [{ scope: "live", role, name: role, client_access: false, capabilities: roleCapabilities({ scope: "live", role }) }] };
    }
    return rpcResult(fn, body);
  };
  const svc = createPortalService(cfg, { auth, provider });
  const req = new Request(cfg.origin + "/api/client-portal", { method: "POST" });
  return { svc, req, calls };
}

test("Security: ops.dms.scan_verdict is hard-blocked for all interactive roles and register forces pending_scan", async () => {
  for (const role of ["paralegal", "attorney", "managing_partner", "admin", "secretary", "client"]) {
    let called = 0;
    await assert.rejects(
      () => dmsAction("ops.dms.scan_verdict", { scope: "live", fileId: FILE_ID, status: "clean" }, {
        membership: { scope: "live", role },
        rawRpc: async () => { called++; return {}; },
      }),
      (err) => err.status === 403
    );
    assert.equal(called, 0, `${role} must never reach scan_verdict RPC`);
  }

  // Registering storage file must ignore caller-supplied scan_status="clean" and force pending_scan
  const regCalls = [];
  await dmsAction("ops.dms.register", {
    scope: "live",
    caseId: CASE_ID,
    name: "deed.pdf",
    mime: "application/pdf",
    byteCount: 1024,
    contentSha256: SHA256_OK,
    folderTab: "08_working_drafts",
    storagePath: "live/case/deed.pdf",
    scanStatus: "clean",
  }, {
    membership: { scope: "live", role: "paralegal" },
    rawRpc: async (name, args) => { regCalls.push({ name, args }); return { id: FILE_ID }; },
  });
  assert.equal(regCalls[0].args.b.scan_status, "pending_scan");

  // Paralegal blocked from registering into 09_client_releases
  await assert.rejects(
    () => dmsAction("ops.dms.register", {
      scope: "live",
      caseId: CASE_ID,
      name: "deed.pdf",
      mime: "application/pdf",
      byteCount: 1024,
      contentSha256: SHA256_OK,
      folderTab: "09_client_releases",
      storagePath: "live/case/deed.pdf",
    }, {
      membership: { scope: "live", role: "paralegal" },
      rawRpc: async () => ({}),
    }),
    (err) => err.status === 403
  );
});

test("Defect B & C & D & E backend: Paralegal DMS access, order completion guard, nullable activity list, workstream agency_type & P0002 -> 404", async () => {
  // Paralegal can begin chunked upload to working drafts but NOT 09_client_releases
  const upCalls = [];
  await documentAction("office.upload.begin", {
    scope: "live", id: FILE_ID, caseId: CASE_ID, name: "checklist.pdf",
    mime: "application/pdf", size: 1200, sha256: SHA256_OK, folderTab: "08_working_drafts",
  }, {
    membership: { scope: "live", role: "paralegal" },
    rpc: async (name, args) => { upCalls.push({ name, args }); return { id: FILE_ID, state: "uploading" }; },
  });
  assert.equal(upCalls[0].args.p.folderTab, "08_working_drafts");

  await assert.rejects(
    () => documentAction("office.upload.begin", {
      scope: "live", id: FILE_ID, caseId: CASE_ID, name: "release.pdf",
      mime: "application/pdf", size: 1200, sha256: SHA256_OK, folderTab: "09_client_releases",
    }, {
      membership: { scope: "live", role: "paralegal" },
      rpc: async () => ({}),
    }),
    (err) => err.status === 403
  );

  // Secretary remains blocked from document uploads and office.file
  const sec = makeService("secretary");
  await assert.rejects(
    () => sec.svc.api(sec.req, { op: "office.file", scope: "live", id: FILE_ID }),
    (err) => err.status === 403
  );

  // Paralegal can call office.file (DB enforces can_access_matter + scan_status='clean')
  const para = makeService("paralegal", (fn) => {
    if (fn === "nomothea_portal_file") return { ok: true, status: 200, data: { name: "checklist.pdf", mime: "application/pdf", base64: "JVBERi0xLjQKJUVPRgo=" } };
    if (fn === "nomothea_workstream_payment_add") return { ok: false, status: 400, data: { code: "P0002", message: "Workstream not found" } };
    return { ok: true, status: 200, data: [] };
  });
  const fileRes = await para.svc.api(para.req, { op: "office.file", scope: "live", id: FILE_ID });
  assert.equal(fileRes.result.name, "checklist.pdf");

  // Workstream creation normalizes shorthand aliases to DB CHECK constraint values & rejects invalid types
  await para.svc.api(para.req, {
    op: "ops.workstream.create", scope: "live", caseId: CASE_ID,
    title: "BIR eCAR", agencyName: "BIR RDO 39", agencyType: "bir",
  });
  const wsCreateCall = para.calls.find((c) => c.fn === "nomothea_workstream_create");
  assert.equal(wsCreateCall.body.b.agency_type, "national_agency");

  await assert.rejects(
    () => para.svc.api(para.req, {
      op: "ops.workstream.create", scope: "live", caseId: CASE_ID,
      title: "Bad", agencyName: "Bad", agencyType: "invalid_type",
    }),
    (err) => err.status === 400
  );

  // Workstream event maps to event_type + metadata matching DB schema
  await para.svc.api(para.req, {
    op: "ops.workstream.event", scope: "live", workstreamId: FILE_ID,
    eventKind: "follow_up", summary: "Checked status", detail: { window: 3 },
  });
  const wsEventCall = para.calls.find((c) => c.fn === "nomothea_workstream_add_event");
  assert.equal(wsEventCall.body.b.event_type, "follow_up");
  assert.deepEqual(wsEventCall.body.b.metadata, { window: 3 });

  // Paralegal blocked from completing or requesting revision on daily order
  await assert.rejects(
    () => para.svc.api(para.req, { op: "ops.order.update", scope: "live", orderId: ORDER_ID, status: "completed", note: "Done" }),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => para.svc.api(para.req, { op: "ops.order.update", scope: "live", orderId: ORDER_ID, status: "revision_requested", note: "Revise" }),
    (err) => err.status === 403
  );

  // Nullable caseId on ops.activity.list passes target_case: null
  await para.svc.api(para.req, { op: "ops.activity.list", scope: "live" });
  const actCall = para.calls.find((c) => c.fn === "nomothea_activity_log_list");
  assert.deepEqual(actCall.body, { s: "live", target_case: null });

  // P0002 maps to 404 (not 503)
  await assert.rejects(
    () => para.svc.api(para.req, {
      op: "ops.workstream.payment_add", scope: "live", workstreamId: FILE_ID,
      feeCategory: "cgt", agencyName: "BIR", amount: "100.00", orNumber: "OR-1", paidOn: "2027-01-02",
    }),
    (err) => err.status === 404
  );
});

test("Defect C, D, E, F, G, H UI rendering checks", async () => {
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: (t) => new FakeEl(t) };
  try {
    // Defect C: Daily Order shows assignee name+email, Manila due date, ack status, history, and hides Mark Completed for paralegal
    const paraEl = new FakeEl();
    renderParalegalWorkspace(paraEl, {
      scope: "live",
      membership: { scope: "live", role: "paralegal" },
      apiCall: async ({ op }) => {
        if (op === "ops.paralegal.today") {
          return {
            result: {
              my_orders: [{
                id: ORDER_ID,
                file_ref: "RB-UAT2-6A53F13A",
                case_title: "UAT2 — Property Boundary & Deed Review",
                title: "UAT2 — Prepare Property Records Checklist",
                status: "in_progress",
                deadline_at: "2027-01-09T09:00:00+00:00",
                instruction_text: "Prepare property checklist",
                assignees: [{ display_name: "Paralegal", email: "paralegal@rnb.com", acknowledged_at: "2027-01-02T05:00:00+00:00" }],
                updates: [{ update_type: "issued", actor_name: "Lawyer", note: "Issued", created_at: "2027-01-02T04:33:39+00:00" }],
              }],
              deadlines: [],
            },
          };
        }
        return { result: [] };
      },
      getMatters: async () => [{ id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", title: "UAT2" }],
    });
    await settle();
    const ordersHtml = paraEl.querySelector('[data-role="orders-list"]').innerHTML;
    assert.match(ordersHtml, /paralegal@rnb\.com/);
    assert.match(ordersHtml, /Jan 9, 2027.*5:00 PM PHT/);
    assert.match(ordersHtml, /Order activity history \(1\)/);
    assert.match(ordersHtml, /data-submit-review=/);
    assert.doesNotMatch(ordersHtml, /data-complete=/, "Paralegal must not see Mark Completed");

    // Partial failure isolation: client_draft_list failure must not blank Assigned Daily Orders
    const partialEl = new FakeEl();
    renderParalegalWorkspace(partialEl, {
      scope: "live",
      membership: { scope: "live", role: "paralegal" },
      apiCall: async ({ op }) => {
        if (op === "ops.paralegal.today") {
          return {
            result: {
              my_orders: [{
                id: ORDER_ID,
                file_ref: "RB-UAT2-6A53F13A",
                case_title: "UAT2 — Property Boundary & Deed Review",
                title: "UAT2 — Prepare Property Records Checklist",
                status: "issued",
                instruction_text: "Prepare property checklist",
                assignees: [],
                updates: [],
              }],
              deadlines: [],
            },
          };
        }
        if (op === "ops.client_draft.list") {
          throw new Error("permission denied for function client_draft_list");
        }
        return { result: [] };
      },
      getMatters: async () => [{ id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", title: "UAT2" }],
    });
    await settle();
    assert.match(partialEl.querySelector('[data-role="orders-list"]').innerHTML, /Prepare Property Records Checklist/);
    assert.match(partialEl.querySelector('[data-role="drafts-list"]').innerHTML, /permission denied for function client_draft_list/);

    // Defect D: Unified Activity & Comms Entries loaded and displayed
    const flEl = new FakeEl();
    renderFieldLogsWorkspace(flEl, {
      scope: "live",
      apiCall: async ({ op }) => {
        if (op === "ops.activity.list") {
          return {
            result: [{
              id: "act-1",
              file_ref: "RB-UAT2-6A53F13A",
              case_title: "UAT2 — Property Boundary & Deed Review",
              title: "[UAT] Browser verification",
              body: "[UAT] Browser verification entry",
              entry_category: "note",
              visibility: "internal",
              author_name: "Paralegal",
              created_at: "2027-01-02T04:59:43+00:00",
            }],
          };
        }
        return { result: [] };
      },
      getMatters: async () => [{ id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", title: "UAT2" }],
    });
    await settle();
    const actHtml = flEl.querySelector('[data-role="act-list"]').innerHTML;
    assert.match(actHtml, /\[UAT\] Browser verification/);
    assert.match(actHtml, /RB-UAT2-6A53F13A/);
    assert.match(actHtml, /PHT/);

    // Defect E: Record Official Receipt disabled when no workstream exists & agency_type options match DB CHECK
    const wsEl = new FakeEl();
    renderWorkstreamsWorkspace(wsEl, {
      scope: "live",
      apiCall: async () => ({ result: [] }),
      getMatters: async () => [{ id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", title: "UAT2" }],
    });
    await settle();
    assert.match(wsEl.innerHTML, /data-action="submit-payment" disabled/);
    assert.equal(wsEl.querySelector('[data-action="submit-payment"]').disabled, true);
    assert.match(wsEl.innerHTML, /value="national_agency"/);
    assert.doesNotMatch(wsEl.innerHTML, /value="bir"/);

    // Defect F: Approved work product uses neutral/success callout (NOT error-callout) and Manila timestamps
    const wpEl = new FakeEl();
    renderWorkProductsWorkspace(wpEl, {
      scope: "live",
      membership: { scope: "live", role: "paralegal" },
      apiCall: async ({ op }) => {
        if (op === "ops.work_product.list") {
          return {
            result: [{
              id: "wp-1",
              case_id: CASE_ID,
              file_ref: "RB-UAT2-6A53F13A",
              case_title: "UAT2",
              title: "UAT2 — Property Records Intake Report (Revised)",
              body: "Report body",
              status: "approved_internal",
              drafted_by_name: "Paralegal",
              reviewed_by_name: "Lawyer",
              review_note: "Accepted as internal operational record only.",
              is_author: true,
              events: [{ event_type: "approved_internal", created_at: "2027-01-02T04:40:00+00:00", note: "Approved" }],
            }],
          };
        }
        return { result: [] };
      },
      getMatters: async () => [{ id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", title: "UAT2" }],
    });
    await settle();
    const wpHtml = wpEl.querySelector('[data-role="wp-list"]').innerHTML;
    assert.match(wpHtml, /class="success-callout"/);
    assert.doesNotMatch(wpHtml, /error-callout/);
    assert.doesNotMatch(wpHtml, /data-edit-product=/);
    assert.match(wpHtml, /PHT/);

    // Defect G: Secretary dropdown displays actual "Matter created" status instead of falling back to "New"
    const secEl = new FakeEl();
    renderIntakeDesk(secEl, {
      scope: "live",
      membership: { scope: "live", role: "secretary" },
      apiCall: async ({ op }) => {
        if (op === "intake.list") {
          return {
            result: {
              counts: { matter_created: 1 },
              items: [{ id: "inq-1", reference: "QI-6A53F13ABA79", workflow_status: "matter_created", urgency: "normal", payload: { name: "Elena Santos (UAT2)", email: "elena.santos.uat2@example.com", category: "Property" }, created_at: "2027-01-02T03:53:26Z" }],
              email_transport: { configured: false, limitation: "Manual log" },
            },
          };
        }
        if (op === "intake.detail") {
          return {
            result: {
              inquiry: { id: "inq-1", reference: "QI-6A53F13ABA79", workflow_status: "matter_created", urgency: "normal", payload: { name: "Elena Santos (UAT2)", email: "elena.santos.uat2@example.com", category: "Property", summary: "UAT2" }, created_at: "2027-01-02T03:53:26Z" },
              notes: [], communications: [], consultations: [], events: [], possible_duplicates: [],
            },
          };
        }
        return { result: [] };
      },
    });
    await settle();
    const detailHtml = secEl.querySelector('[data-role="intake-detail"]').innerHTML;
    assert.match(detailHtml, /<option value="matter_created" selected>Matter created<\/option>/);

    // Defect H: Lawyer matter file shows clearly labeled Assigned Paralegal field with email
    const officeHtml = renderOffice(normalizeOffice({
      cases: [{ id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", title: "UAT2", category: "Property", parties: "Elena", summary: "UAT", stage: "engaged" }],
      assignments: [{ case_id: CASE_ID, name: "Paralegal", email: "paralegal@rnb.com", assignment_role: "paralegal", active: true }],
      work: [], entries: [], recipients: [],
    }), "matter", CASE_ID, "");
    assert.match(officeHtml, /<dt>Assigned Paralegal<\/dt><dd data-testid="matter-assigned-paralegal">Paralegal \(paralegal@rnb\.com\)<\/dd>/);
    assert.match(formatManilaDateTime("2027-01-09T09:00:00+00:00"), /Jan 9, 2027.*5:00 PM PHT/);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("Migration reconciliation: repository migrations match production versions without duplicate 20270102000100", async () => {
  const files = (await readdir("supabase/migrations")).sort();
  assert.ok(files.includes("20270101235421_nomothea_legal_ops_workflow.sql"));
  assert.ok(!files.includes("20270102000100_nomothea_legal_ops_workflow.sql"));
  assert.ok(files.includes("20270102042846_nomothea_paralegal_work_products.sql"));
  assert.ok(files.includes("20270102054006_restrict_file_scan_verdict_to_service_role.sql"));
  assert.ok(files.includes("20270102054013_harden_file_scan_verdict_authorization.sql"));
  assert.ok(files.includes("20270102055149_nomothea_prod_readiness_remediation.sql"));
  assert.ok(files.includes("20270102062258_nomothea_fix_workstream_events_and_types.sql"));
  assert.ok(files.includes("20270103001500_nomothea_restore_authenticated_rpc_grants.sql"));
  const remediationSql = await readFile("supabase/migrations/20270102055149_nomothea_prod_readiness_remediation.sql", "utf8");
  assert.match(remediationSql, /REVOKE ALL ON FUNCTION nomothea_portal\.file_scan_verdict/);
  assert.match(remediationSql, /REVOKE ALL ON FUNCTION public\.nomothea_file_scan_verdict/);
  assert.match(remediationSql, /'pending_scan'/);
  const restoreSql = await readFile("supabase/migrations/20270103001500_nomothea_restore_authenticated_rpc_grants.sql", "utf8");
  assert.match(restoreSql, /GRANT EXECUTE ON FUNCTION ' \|\| r\.sig \|\| ' TO authenticated, service_role/);
  assert.match(restoreSql, /np\.proname <> 'file_scan_verdict'/);
  assert.match(restoreSql, /REVOKE ALL ON FUNCTION nomothea_portal\.file_scan_verdict/);
});
