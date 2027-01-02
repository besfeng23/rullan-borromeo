import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { operationsAction, OPERATIONS_ACTIONS } from "../app/portal-operations.mjs";
import { Problem } from "../app/common.mjs";

const CASE_ID = "6f45cc2c-4bae-41bd-af11-5a87b0df6368";
const PRODUCT_ID = "7f45cc2c-4bae-41bd-af11-5a87b0df6368";

function harness(role = "paralegal") {
  const calls = [];
  const rawRpc = async (name, args) => {
    calls.push({ name, args });
    if (name === "nomothea_paralegal_work_product_list") return [];
    return { id: PRODUCT_ID, status: "draft" };
  };
  return {
    calls,
    run: (op, body = {}) => operationsAction(op, { scope: "live", ...body }, {
      membership: { scope: "live", role, user_id: "11111111-1111-4111-8111-111111111111" },
      rawRpc,
    }),
  };
}

test("internal work-product actions are registered and list is matter-scoped", async () => {
  for (const op of ["ops.work_product.list","ops.work_product.save","ops.work_product.submit","ops.work_product.review"]) {
    assert.equal(OPERATIONS_ACTIONS.has(op), true);
  }
  const h = harness();
  assert.deepEqual(await h.run("ops.work_product.list", { caseId: CASE_ID }), []);
  assert.deepEqual(h.calls[0], {
    name: "nomothea_paralegal_work_product_list",
    args: { s: "live", target_case: CASE_ID },
  });
});

test("paralegal can save and submit internal work without a client recipient", async () => {
  const h = harness();
  await h.run("ops.work_product.save", {
    caseId: CASE_ID, productType: "field_report", title: "Agency visit report", body: "Fictional UAT report.",
  });
  await h.run("ops.work_product.submit", { productId: PRODUCT_ID });
  assert.equal(h.calls[0].name, "nomothea_paralegal_work_product_save");
  assert.equal(h.calls[0].args.b.case_id, CASE_ID);
  assert.equal(h.calls[0].args.b.product_type, "field_report");
  assert.deepEqual(h.calls[1], {
    name: "nomothea_paralegal_work_product_submit",
    args: { s: "live", target_product: PRODUCT_ID },
  });
});

test("paralegal cannot invoke Lawyer review through the service", async () => {
  const h = harness("paralegal");
  await assert.rejects(
    h.run("ops.work_product.review", { productId: PRODUCT_ID, action: "approve_internal" }),
    (error) => error instanceof Problem && error.status === 403,
  );
  assert.equal(h.calls.length, 0);
});

test("only supervising Lawyers may review and only with supported actions", async () => {
  const lawyer = harness("attorney");
  await lawyer.run("ops.work_product.review", {
    productId: PRODUCT_ID, action: "request_revision", note: "Please add the official receipt reference.",
  });
  assert.deepEqual(lawyer.calls[0], {
    name: "nomothea_paralegal_work_product_review",
    args: {
      s: "live", target_product: PRODUCT_ID,
      p_action: "request_revision", p_note: "Please add the official receipt reference.",
    },
  });
  const associate = harness("associate");
  await assert.rejects(
    associate.run("ops.work_product.review", { productId: PRODUCT_ID, action: "approve_internal" }),
    (error) => error instanceof Problem && error.status === 403,
  );
  const invalid = harness("attorney");
  await assert.rejects(
    invalid.run("ops.work_product.review", { productId: PRODUCT_ID, action: "publish_client" }),
    (error) => error instanceof Problem && error.status === 400,
  );
});

test("DMS and all four existing operational workspaces remain wired for paralegals", async () => {
  const hub = await readFile(new URL("../preview/portal-ops-hub.js", import.meta.url), "utf8");
  for (const key of ["paralegal","workstreams","field_logs","folders","sheets","assignments","work_products"]) {
    assert.match(hub, new RegExp(`data-hub-tab="${key}"`));
    assert.match(hub, new RegExp(`tab === "${key}"`));
  }
  const paralegalDesk = await readFile(new URL("../preview/portal-paralegal.js", import.meta.url), "utf8");
  assert.match(paralegalDesk, /data-action="submit-client-draft".*disabled/);
  assert.match(paralegalDesk, /draftSubmit\.disabled = !Array\.isArray\(liveMatters\) \|\| liveMatters\.length === 0/);
  assert.match(paralegalDesk, /no enrolled client recipient/);
  assert.match(paralegalDesk, /completionEvidence: status === "completed" \? note\.slice\(0, 500\) : null/);
  assert.match(paralegalDesk, /"submitted_for_review", "completed"/);
  for (const action of ["data-ack", "data-start", "data-clarify", "data-submit-review", "data-complete"]) {
    assert.ok(paralegalDesk.includes(action), `Missing daily-order execution action: ${action}`);
  }
  const module = await readFile(new URL("../preview/portal-work-products.js", import.meta.url), "utf8");
  for (const text of ["Field Report","Agency Submission","Research Memo","Working Document Draft","Save Internal Draft","Submit for Lawyer Review","Approved Internally","data-review-note"]) {
    assert.ok(module.includes(text), `Missing UI capability: ${text}`);
  }
  assert.match(module, /No assigned matters/);
  assert.match(module, /never sent to clients/);
});

test("new database migration isolates internal work products from client recipients and releases", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20270102120000_nomothea_paralegal_work_products.sql", import.meta.url), "utf8");
  assert.match(sql, /paralegal_work_products/);
  assert.match(sql, /can_access_matter\(s/);
  assert.match(sql, /can_author\(s\)/);
  assert.match(sql, /MFA required/);
  assert.match(sql, /approved_internal/);
  assert.doesNotMatch(sql, /recipient_id/);
  assert.doesNotMatch(sql, /client_update_drafts/);
});
