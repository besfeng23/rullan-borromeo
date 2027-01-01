import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createPortalService } from "../app/portal-service.mjs";
import { roleCapabilities } from "../app/portal-operations.mjs";
import { BRAND } from "../preview/brand.js";
import { publicPage } from "../preview/ui/pages.js";
import { brand as kitBrand } from "../preview/ui/kit.js";
import {
  resolveCapabilities,
  formatMatterOption,
  formatWorkstreamOption,
  extractSpreadsheetId,
  parseCsvForReconciliation,
} from "../preview/portal-pickers.js";

const CASE_ID = "11111111-1111-4111-8111-111111111111";
const RECIPIENT_ID = "88888888-8888-4888-8888-888888888888";
const USER_ID = "77777777-7777-4777-8777-777777777777";

function makeHarness(role, scope = "live", clientAccess = false) {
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
        email: `${role}@rullanborromeo.ph`,
        displayName: role,
        access: "jwt",
        aal: "aal2",
        factors: [
          {
            id: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",
            factor_type: "totp",
            status: "verified",
          },
        ],
      };
    },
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
        data: [
          {
            scope,
            role,
            name: role,
            client_access: clientAccess,
            capabilities: roleCapabilities({ scope, role }),
          },
        ],
      };
    }
    if (fn === "nomothea_portal_office") {
      return {
        ok: true,
        status: 200,
        data: {
          cases: [
            {
              id: CASE_ID,
              file_ref: "RB-2026-001",
              title: "Estate of Dela Cruz",
              stage: "engaged",
              recipient_id: RECIPIENT_ID,
            },
          ],
          recipients: [{ id: RECIPIENT_ID, name: "Maria Dela Cruz" }],
          work: [],
          entries: [],
        },
      };
    }
    if (fn === "nomothea_matter_list_accessible") {
      // Simulate a deployment where the additive migration has not been applied yet.
      return { ok: false, status: 404, data: { code: "PGRST202" } };
    }
    if (fn === "nomothea_paralegal_today") {
      return {
        ok: true,
        status: 200,
        data: {
          my_orders: [
            {
              id: "99999999-9999-4999-8999-999999999999",
              case_id: CASE_ID,
              file_ref: "RB-2026-001",
              case_title: "Estate of Dela Cruz",
              title: "File BIR ONETT",
              status: "issued",
              instruction_text: "Submit forms",
            },
          ],
          all_assigned_orders: [],
          workstreams: [],
          recent_field_logs: [],
          deadlines: [],
        },
      };
    }
    if (fn === "nomothea_client_portal_overview") {
      return {
        ok: true,
        status: 200,
        data: {
          milestones: [],
          approved_activity: [],
          pending_requirements: [],
          released_documents: [],
        },
      };
    }
    return { ok: true, status: 200, data: [] };
  };
  const svc = createPortalService(cfg, { auth, provider });
  const req = new Request(cfg.origin + "/api/client-portal", { method: "POST" });
  return { svc, req, calls };
}

test("all 5 #operations tabs and #client progress overview resolve without Unknown portal action", async () => {
  const attorney = makeHarness("managing_partner", "live", true);
  for (const body of [
    { op: "ops.matter.list", scope: "live" },
    { op: "ops.paralegal.today", scope: "live" },
    { op: "ops.client_draft.list", scope: "live" },
    { op: "ops.workstream.list", scope: "live" },
    { op: "ops.workstream.templates", scope: "live" },
    { op: "ops.workstream.payment_list", scope: "live" },
    { op: "ops.field_log.list", scope: "live" },
    { op: "ops.dms.folders", scope: "live", caseId: CASE_ID, folderTab: "01_intake_engagement" },
    { op: "ops.sheets.list", scope: "live" },
    { op: "ops.client.overview", scope: "live" },
  ]) {
    const res = await attorney.svc.api(attorney.req, body);
    assert.ok(res && "result" in res, `Expected result for ${body.op}`);
  }

  // ops.matter.list returns client_name for lawyers and deduplicated assigned matters for paralegals
  const lawyerMatters = await attorney.svc.api(attorney.req, { op: "ops.matter.list", scope: "live" });
  assert.deepEqual(lawyerMatters.result, [
    {
      id: CASE_ID,
      file_ref: "RB-2026-001",
      title: "Estate of Dela Cruz",
      stage: "engaged",
      client_name: "Maria Dela Cruz",
    },
  ]);

  const paralegal = makeHarness("paralegal", "live");
  const paraMatters = await paralegal.svc.api(paralegal.req, { op: "ops.matter.list", scope: "live" });
  assert.equal(paraMatters.result.length, 1);
  assert.equal(paraMatters.result[0].file_ref, "RB-2026-001");
});

test("ops.sheets.preview compares CSV rows against live matters strictly read-only", async () => {
  const attorney = makeHarness("attorney", "live");
  const preview = await attorney.svc.api(attorney.req, {
    op: "ops.sheets.preview",
    scope: "live",
    rows: [
      { row_number: 2, external_ref: "RB-2026-001", status: "engaged" },
      { row_number: 3, external_ref: "RB-2026-999", status: "open" },
    ],
  });
  assert.equal(preview.result.syncMode, "read_only");
  assert.equal(preview.result.writeBackEnabled, false);
  assert.equal(preview.result.summary.matched, 1);
  assert.equal(preview.result.summary.missingInNomothea, 1);

  await assert.rejects(
    () =>
      attorney.svc.api(attorney.req, {
        op: "ops.sheets.preview",
        scope: "live",
        writeBack: true,
        rows: [],
      }),
    (err) => err.status === 403 && /read-only/i.test(err.message)
  );
});

test("zero firm-facing NOMOTHEA strings remain across public and portal surfaces, with standardized header lockup and trust details", async () => {
  const homeHtml = publicPage();
  assert.doesNotMatch(homeHtml, /nomothea/i);
  assert.match(homeHtml, /id="site"/);
  assert.match(homeHtml, /RULLAN-BORROMEO LAW<span>\.<\/span><\/strong><small>LEGAL PRACTICE · QUEZON CITY<\/small>/);
  assert.match(homeHtml, /RULLAN-BORROMEO \/ LEGAL DESK/);
  assert.match(homeHtml, /Geraldine Rullan-Borromeo/);
  assert.match(homeHtml, /2008/);
  assert.match(homeHtml, /info@borromeo-rullan-law\.com/);
  assert.match(homeHtml, /\+63 917 597 0381/);
  assert.match(homeHtml, /\/privacy\.html/);
  for (const area of BRAND.practiceAreas) {
    assert.ok(homeHtml.includes(area), `Missing practice area: ${area}`);
  }
  assert.doesNotMatch(kitBrand(), /nomothea/i);

  for (const path of [
    "preview/index.html",
    "preview/consultation.html",
    "preview/portal.html",
    "preview/privacy.html",
    "preview/product.html",
    "preview/portal-paralegal.js",
    "preview/portal-ops-hub.js",
  ]) {
    const content = (await readFile(path, "utf8"))
      .replace(/\b(missing_in_nomothea|missingInNomothea|nomothea_status)\b/g, "");
    assert.doesNotMatch(
      content,
      /nomothea|calibugan|rudeza|sheena/i,
      `Found leftover legacy branding string in ${path}`
    );
  }

  for (const htmlPath of ["preview/consultation.html", "preview/portal.html"]) {
    const html = await readFile(htmlPath, "utf8");
    assert.match(
      html,
      /RULLAN-BORROMEO LAW<span>\.<\/span><\/strong><small>LEGAL PRACTICE · QUEZON CITY<\/small>/,
      `Missing standardized header wordmark in ${htmlPath}`
    );
    assert.match(html, /\/tokens\.css/, `Missing tokens.css import in ${htmlPath}`);
    assert.match(html, /\/privacy\.html/, `Missing RA 10173 privacy notice link in ${htmlPath}`);
  }
});

test("picker, capability fallback, and CSV reconciliation helpers behave deterministically", () => {
  assert.equal(
    formatMatterOption({ file_ref: "RB-2026-001", client_name: "Maria Dela Cruz", title: "Estate" }),
    "RB-2026-001 — Maria Dela Cruz (Estate)"
  );
  assert.equal(
    formatWorkstreamOption({ file_ref: "RB-2026-001", title: "eCAR", agency_name: "BIR RDO 39" }),
    "RB-2026-001 — eCAR — BIR RDO 39"
  );
  assert.equal(resolveCapabilities({ scope: "live", role: "managing_partner" }).can_author, true);
  assert.equal(resolveCapabilities({ scope: "live", role: "paralegal" }).can_author, false);
  assert.equal(resolveCapabilities({ scope: "live", role: "paralegal" }).can_manage_workstreams, true);
  assert.equal(
    extractSpreadsheetId("https://docs.google.com/spreadsheets/d/1AbCDefGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0"),
    "1AbCDefGhIjKlMnOpQrStUvWxYz0123456789"
  );
  const rows = parseCsvForReconciliation("external_ref,status,due_date\nRB-2026-001,engaged,2027-03-29\nRB-2026-002,closed,\n");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].external_ref, "RB-2026-001");
  assert.equal(rows[0].status, "engaged");
  assert.equal(rows[0].due_date, "2027-03-29");
});
