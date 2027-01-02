// Browser acceptance for Secretary, Lawyer, and Paralegal roles across Desktop & Mobile viewports.
// Uses intercepted API responses (no live credentials or production mutations).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";

const { chromium, webkit } = await import(process.env.RULLAN_BORROMEO_PLAYWRIGHT_MODULE || "playwright");
const engine = process.env.RULLAN_BORROMEO_QA_BROWSER || "chromium";
assert.ok(["chromium", "webkit"].includes(engine), "Select chromium or webkit");

const root = resolve("preview");
const output = process.env.RULLAN_BORROMEO_QA_OUTPUT || "screenshots";
const server = createServer(async (req, res) => {
  try {
    const path = resolve(root, "." + new URL(req.url, "http://localhost").pathname);
    if (!path.startsWith(root + sep)) throw Error("Invalid path");
    const bytes = await readFile(path);
    const mime = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".woff2": "font/woff2" }[extname(path)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-store" });
    res.end(bytes);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await ({ chromium, webkit }[engine]).launch({
  headless: true,
  ...(engine === "chromium" ? { args: ["--no-sandbox"] } : {}),
});

const CASE_ID = "a4844596-980f-4329-b4fe-e713597ae1fa";
const ORDER_ID = "934d27a7-2c95-4dad-9723-81c788e647e1";
const INQ_ID = "6a53f13a-ba79-4050-8ec3-b374f6064325";
const VIEWPORTS = [
  [1280, 937],
  [1265, 937],
  [390, 844],
  [360, 800],
];

const receipts = [];
const errors = [];

async function openRole(role, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
  let signedIn = true;
  const email = role === "attorney" ? "lawyer@rnb.com" : role === "secretary" ? "secretary@rnb.com" : "paralegal@rnb.com";
  const name = role === "attorney" ? "Lawyer" : role === "secretary" ? "Secretary" : "Paralegal";

  await context.route("**/api/client-portal", async (route) => {
    const b = route.request().postDataJSON();
    let data = { result: [] };
    if (b.op === "state") {
      data = signedIn
        ? { state: "ready", account: { email, name }, memberships: [{ scope: "live", role, name, client_access: role === "attorney" }] }
        : { state: "signed_out" };
    } else if (b.op === "auth.logout") {
      signedIn = false;
      data = { state: "signed_out" };
    } else if (b.op === "ops.matter.list") {
      data = { result: [{ id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", title: "UAT2 — Property Boundary & Deed Review", stage: "engaged", client_name: "Elena Santos (UAT2)" }] };
    } else if (b.op === "ops.paralegal.today") {
      data = {
        result: {
          my_orders: [{
            id: ORDER_ID, case_id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", case_title: "UAT2 — Property Boundary & Deed Review",
            title: "UAT2 — Prepare Property Records Checklist", status: "issued", deadline_at: "2027-01-09T09:00:00+00:00",
            instruction_text: "Prepare property records checklist.",
            assignees: [{ user_id: "u1", display_name: "Paralegal", email: "paralegal@rnb.com", acknowledged_at: null }],
            updates: [{ id: "upd1", update_type: "issued", actor_name: "Lawyer", note: "Issued", created_at: "2027-01-02T04:33:39+00:00" }],
          }],
          deadlines: [],
        },
      };
    } else if (b.op === "ops.activity.list") {
      data = {
        result: [{
          id: "act1", case_id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", case_title: "UAT2 — Property Boundary & Deed Review",
          title: "[UAT] Browser verification", body: "Reviewed checklist.", entry_category: "note", visibility: "internal",
          author_name: "Paralegal", created_at: "2027-01-02T04:59:43+00:00",
        }],
      };
    } else if (b.op === "ops.work_product.list") {
      data = {
        result: [{
          id: "wp1", case_id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", case_title: "UAT2 — Property Boundary & Deed Review",
          product_type: "field_report", title: "UAT2 — Property Records Intake Report (Revised)", body: "Revised report.",
          status: "approved_internal", drafted_by_name: "Paralegal", reviewed_by_name: "Lawyer",
          review_note: "Accepted as internal operational record only.", is_author: role === "paralegal",
          updated_at: "2027-01-02T04:40:00+00:00",
          events: [
            { event_type: "created", created_at: "2027-01-02T04:35:00+00:00", note: "" },
            { event_type: "approved_internal", created_at: "2027-01-02T04:40:00+00:00", note: "Approved" },
          ],
        }],
      };
    } else if (b.op === "ops.dms.folders") {
      data = { result: { tabs: [], files: [] } };
    } else if (b.op === "intake.list") {
      data = {
        result: {
          counts: { new: 0, matter_created: 1 },
          items: [{ id: INQ_ID, reference: "QI-6A53F13ABA79", workflow_status: "matter_created", urgency: "normal", payload: { name: "Elena Santos (UAT2)", email: "elena.santos.uat2@example.com", category: "Property" }, created_at: "2027-01-02T03:53:26Z" }],
          email_transport: { configured: false, limitation: "Manual correspondence recording only." },
        },
      };
    } else if (b.op === "intake.detail") {
      data = {
        result: {
          inquiry: { id: INQ_ID, reference: "QI-6A53F13ABA79", workflow_status: "matter_created", urgency: "normal", payload: { name: "Elena Santos (UAT2)", email: "elena.santos.uat2@example.com", category: "Property", summary: "[UAT2-PARALEGAL-20270102]" }, created_at: "2027-01-02T03:53:26Z" },
          notes: [], communications: [], consultations: [], events: [], possible_duplicates: [],
          email_transport: { configured: false, limitation: "Manual correspondence recording only." },
        },
      };
    } else if (b.op === "office" || b.op === "office.detail") {
      data = {
        result: {
          cases: [{ id: CASE_ID, file_ref: "RB-UAT2-6A53F13A", title: "UAT2 — Property Boundary & Deed Review", category: "Property", parties: "Elena Santos (UAT2)", summary: "UAT2", stage: "engaged", created_at: "2027-01-02T04:33:39Z", updated_at: "2027-01-02T04:33:39Z" }],
          assignments: [{ case_id: CASE_ID, name: "Paralegal", email: "paralegal@rnb.com", assignment_role: "paralegal", active: true }],
          work: [], entries: [], recipients: [], files: [], links: [], activity: [], inquiries: { enabled: true, items: [], count: 0 },
        },
      };
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
  });

  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${role}@${width}x${height}: ${e.message}`));
  return { context, page };
}

async function assertNoOverflow(page, label) {
  const box = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const content = document.documentElement.scrollWidth;
    let culprit = "";
    if (content > viewport + 1) {
      let maxRight = viewport;
      for (const el of document.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.right > maxRight + 1) {
          maxRight = r.right;
          culprit = `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).join(".") : ""}[right=${Math.round(r.right)},w=${Math.round(r.width)}]`;
        }
      }
    }
    return { viewport, content, culprit };
  });
  assert.ok(box.content <= box.viewport + 1, `${label}: horizontal overflow (${box.content} > ${box.viewport})${box.culprit ? " culprit=" + box.culprit : ""}`);
}

await mkdir(output, { recursive: true });
let stage = "startup";
try {
  for (const [width, height] of VIEWPORTS) {
    const isDesktop = width >= 1000;

    // 1. PARALEGAL ACCEPTANCE
    {
      stage = `paralegal@${width}x${height}`;
      const { context, page } = await openRole("paralegal", width, height);
      try {
        await page.goto(origin + "/portal.html#operations");
        await page.locator('[data-testid="ops-hub"]').waitFor();
        await page.locator('[data-role="orders-list"] [data-order-id]').waitFor();
        await assertNoOverflow(page, `paralegal-ops-${width}`);
        if (isDesktop) {
          assert.equal(await page.locator("#portal-context").textContent(), "Paralegal workspace");
          assert.equal(await page.locator("#practice-nav").isVisible(), true, "Paralegal desktop rail must be visible");
          assert.equal(await page.locator("#logout").isVisible(), true, "Paralegal desktop Sign out must be visible");
          assert.equal(await page.locator("#office-nav").isVisible(), false, "Lawyer Desk link must be hidden for Paralegal");
        } else {
          assert.equal(await page.locator("#practice-menu-trigger").isVisible(), true, "Paralegal mobile nav trigger must be visible");
          await page.locator("#practice-menu-trigger").click();
          await page.locator("#practice-nav").waitFor({ state: "visible" });
          assert.equal(await page.locator("#logout").isVisible(), true, "Paralegal mobile Sign out must be visible");
          await page.locator("#practice-nav-close").click();
          await page.locator("#practice-nav").waitFor({ state: "hidden" });
        }

        // Daily Order checks
        const ordersText = await page.locator('[data-role="orders-list"]').innerText();
        assert.ok(ordersText.includes("paralegal@rnb.com"), "Daily order shows assignee email");
        assert.ok(ordersText.includes("PHT"), "Daily order shows Asia/Manila due date");
        assert.ok(ordersText.includes("Order activity history"), "Daily order shows history");
        assert.equal(await page.locator("[data-complete]").count(), 0, "Paralegal cannot see Mark Completed");

        // Field & Activity Logs readback
        await page.locator('[data-hub-tab="field_logs"]').click();
        await page.locator('[data-role="act-list"]').getByText("[UAT] Browser verification").waitFor();
        await assertNoOverflow(page, `paralegal-activity-${width}`);

        // Agency Workstreams OR button disabled when empty
        await page.locator('[data-hub-tab="workstreams"]').click();
        await page.locator('[data-role="ws-list"]').getByText("No agency workstreams yet.").waitFor();
        assert.equal(await page.locator('[data-action="submit-payment"]').isDisabled(), true);
        await assertNoOverflow(page, `paralegal-workstreams-${width}`);

        // Work Products approval note uses success-callout, not red error-callout
        await page.locator('[data-hub-tab="work_products"]').click();
        await page.locator('[data-role="wp-list"] .success-callout').waitFor();
        assert.equal(await page.locator('[data-role="wp-list"] .error-callout').count(), 0);
        await assertNoOverflow(page, `paralegal-work-products-${width}`);

        // Standalone #documents DMS route works (no redirect to #operations)
        await page.goto(origin + "/portal.html#documents");
        await page.locator('[data-testid="folders-workspace"]').waitFor();
        await page.locator('[data-role="folder-files"]').getByText(/No files in/i).waitFor();
        assert.equal(new URL(page.url()).hash, "#documents");
        await assertNoOverflow(page, `paralegal-documents-${width}`);

        // Sign out clears hash
        if (!isDesktop) {
          await page.locator("#practice-menu-trigger").click();
          await page.locator("#practice-nav").waitFor({ state: "visible" });
        }
        await page.locator("#logout").click();
        await page.locator("#login-form").waitFor();
        assert.equal(new URL(page.url()).hash, "", "Sign out must clear stale URL hash");
        receipts.push({ role: "paralegal", width, height, passed: true });
      } finally {
        await context.close();
      }
    }

    // 2. SECRETARY ACCEPTANCE
    {
      stage = `secretary@${width}x${height}`;
      const { context, page } = await openRole("secretary", width, height);
      try {
        await page.goto(origin + "/portal.html#intake-desk");
        await page.locator('[data-testid="intake-desk"]').waitFor();
        await page.locator('[data-form="intake-admin"] select[name="workflow_status"]').waitFor();
        const statusVal = await page.locator('[data-form="intake-admin"] select[name="workflow_status"]').inputValue();
        assert.equal(statusVal, "matter_created", "Secretary dropdown must show actual matter_created status");
        await assertNoOverflow(page, `secretary-intake-${width}`);
        if (isDesktop) {
          assert.equal(await page.locator("#office-nav").isVisible(), false, "Secretary must not see Attorney Desk link");
          assert.equal(await page.locator("#logout").isVisible(), true);
        } else {
          assert.equal(await page.locator("#practice-menu-trigger").isVisible(), true, "Secretary mobile nav trigger must be visible");
          await page.locator("#practice-menu-trigger").click();
          await page.locator("#practice-nav").waitFor({ state: "visible" });
        }
        await page.locator("#logout").click();
        await page.locator("#login-form").waitFor();
        assert.equal(new URL(page.url()).hash, "", "Secretary sign out must clear hash");
        receipts.push({ role: "secretary", width, height, passed: true });
      } finally {
        await context.close();
      }
    }

    // 3. LAWYER ACCEPTANCE
    {
      stage = `attorney@${width}x${height}`;
      const { context, page } = await openRole("attorney", width, height);
      try {
        await page.goto(origin + "/portal.html#matter/" + CASE_ID);
        await page.locator('[data-testid="matter-assigned-paralegal"]').waitFor();
        const assignedText = await page.locator('[data-testid="matter-assigned-paralegal"]').textContent();
        assert.ok(assignedText.includes("paralegal@rnb.com"), "Lawyer matter view must show assigned paralegal email");
        await assertNoOverflow(page, `lawyer-matter-${width}`);
        receipts.push({ role: "attorney", width, height, passed: true });
      } finally {
        await context.close();
      }
    }
  }

  assert.deepEqual(errors, []);
  await writeFile(resolve(output, `portal-roles-${engine}-acceptance.json`), JSON.stringify({ passed: true, browser: engine, receipts, errors }, null, 2) + "\n");
  console.log(`Portal role & responsive acceptance passed: ${engine}, ${receipts.length} viewport-role checks.`);
} catch (err) {
  console.error(`Portal role acceptance FAILED (${engine}) at ${stage}:`, err?.message || err);
  await writeFile(resolve(output, `portal-roles-${engine}-acceptance.json`), JSON.stringify({ passed: false, browser: engine, stage, error: err?.message || String(err), receipts, errors }, null, 2) + "\n");
  throw err;
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
