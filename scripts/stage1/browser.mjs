// Runs only inside the disposable PostgreSQL migration rehearsal. Browser sessions
// have fictional identities. Every portal read and write uses the candidate RPCs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, mkdir } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { createPortalService } from "../../app/portal-service.mjs";

const argv = JSON.parse(process.env.CALIBUGAN_QA_PSQL_JSON || "null");
assert.ok(
  Array.isArray(argv) &&
    ((argv[0].endsWith("/psql") && argv.includes("127.0.0.1")) ||
      (argv[0] === "docker" &&
        /^calibugan-rehearsal-[0-9a-f]{32}$/.test(argv[3]))),
  "Run via the disposable Stage 1 rehearsal",
);
function sql(statement, variables = {}) {
  const params = Object.entries(variables).flatMap(([key, v]) => [
    "-v",
    key + "=" + (typeof v === "object" ? JSON.stringify(v) : v),
  ]);
  const result = spawnSync(
    argv[0],
    [
      ...argv.slice(1),
      "-XqAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-v",
      "VERBOSITY=verbose",
      ...params,
    ],
    { input: statement, encoding: "utf8" },
  );
  if (result.status !== 0) {
    const error = new Error(
      "Disposable SQL operation failed: " + result.stderr.split("\n")[0],
    );
    error.code = /ERROR:\s+([0-9A-Z]{5}):/.exec(result.stderr)?.[1];
    throw error;
  }
  return result.stdout.trim();
}

sql(`
INSERT INTO auth.users(id,email,email_confirmed_at)
VALUES ('00000000-0000-4000-8000-000000000004','delegate@example.test',now());
INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name)
SELECT 'live',id,'paralegal','Fictional delegate' FROM auth.users WHERE email='delegate@example.test';
INSERT INTO auth.mfa_factors(id,user_id,factor_type,status)
SELECT gen_random_uuid(),id,'totp','verified' FROM auth.users WHERE email='delegate@example.test';
INSERT INTO auth.sessions(id,user_id,aal,factor_id,not_after)
SELECT gen_random_uuid(),f.user_id,'aal2',f.id,now()+interval '1 hour' FROM auth.mfa_factors f
JOIN auth.users u ON u.id=f.user_id WHERE u.email='delegate@example.test';`);
const accounts = JSON.parse(
  sql(`SELECT jsonb_object_agg(email,jsonb_build_object('actor',u.id,'sid',s.id,'email',email,'factor',s.factor_id))
FROM auth.users u JOIN auth.sessions s ON s.user_id=u.id`),
);
const cfg = {
  origin: "https://calibugan.test",
  authUrl: "https://fixture.invalid",
  authKey: "fixture",
  emailReady: false,
};
const request = new Request(cfg.origin + "/api/client-portal");
const unexpected = [];
function service(account) {
  const actor = {
    ...account,
    aal: "aal2",
    access: account.actor,
    factors: [{ id: account.factor, status: "verified", factor_type: "totp" }],
  };
  const claims = {
    sub: actor.actor,
    role: "authenticated",
    aal: "aal2",
    is_anonymous: false,
    session_id: actor.sid,
  };
  const provider = async (url, opts) => {
    assert.equal(opts.headers.Authorization, "Bearer " + actor.actor);
    const prefix = cfg.authUrl + "/rest/v1/rpc/";
    assert.ok(url.startsWith(prefix));
    const name = url.slice(prefix.length);
    assert.match(name, /^calibugan_portal_[a-z_]+$/);
    const args = JSON.parse(opts.body),
      entries = Object.entries(args);
    const params = { claims };
    const bindings = entries.map(([k, v], i) => {
      assert.match(k, /^[a-z_0-9]+$/);
      if (v === null) return '"' + k + '" => NULL';
      params["v" + i] = v;
      return '"' + k + `" => :'v${i}'`;
    });
    try {
      const row = sql(
        `BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims TO :'claims';
        SELECT coalesce(to_jsonb(public.${name}(${bindings.join(",")})),'null'::jsonb); COMMIT;`,
        params,
      );
      return { ok: true, status: 200, data: JSON.parse(row) };
    } catch (error) {
      if (
        !["42501", "22023", "40001", "23505", "PDI01", "P0002"].includes(
          error.code,
        )
      )
        unexpected.push(name + " " + error.message);
      return {
        ok: false,
        status: error.code === "42501" ? 403 : 400,
        data: { code: error.code },
      };
    }
  };
  return createPortalService(cfg, {
    auth: { identify: async () => actor },
    provider,
  }).api;
}
const { chromium, webkit } = await import(
  process.env.CALIBUGAN_PLAYWRIGHT_MODULE || "playwright"
);
const engine = process.env.CALIBUGAN_QA_BROWSER || "chromium";
const browser = await { chromium, webkit }[engine].launch({
  headless: true,
  ...(engine === "chromium" && process.env.CALIBUGAN_CHROMIUM
    ? { executablePath: process.env.CALIBUGAN_CHROMIUM }
    : {}),
});
const dist = resolve("dist"),
  shotDir = resolve(
    process.env.CALIBUGAN_QA_OUTPUT || "screenshots",
    "stage1",
    engine,
  );
await mkdir(shotDir, { recursive: true });
const mime = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
};
const caseId = "00000000-0000-4000-8000-000000000011",
  route = "matter/" + caseId;
const clients = [];
async function open(email, width, hash) {
  const api = service(accounts[email]),
    ctx = await browser.newContext({
      viewport: { width, height: width < 600 ? 844 : 950 },
      serviceWorkers: "block",
      acceptDownloads: true,
    });
  clients.push(ctx);
  await ctx.route("**/*", async (r) => {
    const req = r.request(),
      url = new URL(req.url());
    if (url.origin !== cfg.origin) return r.abort();
    if (url.pathname === "/api/client-portal") {
      try {
        return await r.fulfill({
          json: await api(request, req.postDataJSON()),
        });
      } catch (e) {
        if (!e.status) unexpected.push(e.message);
        return r.fulfill({
          status: e.status || 500,
          json: { error: e.message },
        });
      }
    }
    const path = resolve(dist, "." + decodeURIComponent(url.pathname));
    if (!path.startsWith(dist + sep)) return r.abort();
    try {
      return await r.fulfill({
        body: await readFile(path),
        contentType: mime[extname(path)] || "application/octet-stream",
      });
    } catch {
      return r.fulfill({ status: 404, body: "" });
    }
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => unexpected.push(e.message));
  await page.goto(cfg.origin + "/portal.html#" + hash);
  return page;
}
async function capture(page, label) {
  await page.evaluate(() => document.fonts.ready);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "Horizontal overflow in " + label,
  );
  await page.screenshot({
    path: resolve(shotDir, label + ".png"),
    animations: "disabled",
  });
}
async function grant(page, role, email, instruction) {
  await page.locator('[data-office="access.grant"]').click();
  const form = page.locator("#office-form");
  await form.locator('[name="role"]').selectOption(role);
  await form.locator('[name="email"]').fill(email);
  if (instruction) await form.locator('[name="instruction"]').fill(instruction);
  await form.locator('[name="confirmed"]').check();
  await page.locator("#office-submit").click();
  await page.locator("#office-dialog").waitFor({ state: "hidden" });
}
try {
  const owner = await open("lawyer@example.test", 1440, route);
  await owner
    .getByRole("heading", { name: "Matter access", exact: true })
    .waitFor();
  await grant(owner, "lawyer", "other@example.test");
  await grant(
    owner,
    "paralegal",
    "delegate@example.test",
    "Record receipt of the fictional packet.",
  );
  await capture(owner, "desktop-matter-access");
  const lawyer = await open("other@example.test", 390, route);
  await lawyer
    .getByRole("heading", { name: "Matter workflow", exact: true })
    .waitFor();
  assert.equal(await lawyer.locator('[data-office="access.grant"]').count(), 0);
  const template = owner.locator('[data-office="workflow.define"]');
  await template.click();
  const form = owner.locator("#office-form");
  await form.locator('[name="title"]').fill("Fictional intake");
  await form.locator('[name="steps"]').fill("Counsel checks the packet");
  await form.locator('[name="confirmed"]').check();
  await owner.locator("#office-submit").click();
  await owner.locator("#office-dialog").waitFor({ state: "hidden" });
  await lawyer.reload();
  await lawyer.locator('[data-office="workflow.pin"]').click();
  const pin = lawyer.locator("#office-form");
  const options = pin.locator('select[name="version"] option');
  const version = await options.last().getAttribute("value");
  await pin.locator('select[name="version"]').selectOption(version);
  await pin.locator('[name="reason"]').fill("Fictional matter acceptance");
  await pin.locator('[name="confirmed"]').check();
  await lawyer.locator("#office-submit").click();
  await lawyer
    .getByText("Counsel checks the packet", { exact: true })
    .waitFor();
  await lawyer
    .getByRole("heading", { name: "Matter workflow", exact: true })
    .scrollIntoViewIfNeeded();
  await capture(lawyer, "mobile-lawyer-workflow");
  const delegate = await open("delegate@example.test", 390, "assignments");
  await delegate
    .getByText("Record receipt of the fictional packet.", { exact: true })
    .waitFor();
  assert.equal(
    await delegate.getByText("Private summary", { exact: true }).count(),
    0,
  );
  await delegate.locator('[name="report"]').fill("Fictional packet received.");
  await delegate.getByRole("button", { name: "Submit report" }).click();
  await delegate
    .getByText("Reported · Fictional packet received.", { exact: true })
    .waitFor();
  await capture(delegate, "mobile-delegated-report");
  const client = await open("recipient@example.test", 390, "client");
  const row = client
    .locator("article.release-row")
    .filter({ hasText: "chunked.pdf" });
  await row.getByRole("button", { name: "Download document" }).waitFor();
  const downloading = client.waitForEvent("download");
  await row.getByRole("button", { name: "Download document" }).click();
  const download = await downloading;
  const actual = await readFile(await download.path());
  assert.equal(
    createHash("sha256").update(actual).digest("hex"),
    createHash("sha256")
      .update("%PDF-1.4 legacy chunked original")
      .digest("hex"),
  );
  await capture(client, "mobile-client-publications");
  await owner.reload();
  const recipient = owner.locator("article.office-row").filter({
    has: owner.getByRole("heading", { name: "recipient", exact: true }),
  });
  await recipient.getByRole("button", { name: "Revoke access" }).click();
  await form.locator('[name="confirmed"]').check();
  await owner.locator("#office-submit").click();
  await owner.locator("#office-dialog").waitFor({ state: "hidden" });
  await client.reload();
  await client
    .getByRole("heading", { name: "No updates shared yet.", exact: true })
    .waitFor();
  assert.equal(await client.locator(".release-row").count(), 0);
  assert.equal(await client.locator('[data-op="download"]').count(), 0);
  assert.equal(
    sql(
      "SELECT count(*) FROM calibugan_portal.releases WHERE case_id='" +
        caseId +
        "' AND revoked_at IS NULL;",
    ),
    "0",
  );
  assert.equal(
    sql(
      "SELECT count(*) FROM calibugan_portal.matter_grants WHERE case_id='" +
        caseId +
        "' AND role='lawyer' AND revoked_at IS NULL;",
    ),
    "1",
  );
  assert.deepEqual(unexpected, []);
  console.log(
    "PASS",
    engine,
    "desktop owner, mobile lawyer approval, delegated report, client original-byte download and individual revocation on disposable PostgreSQL 17",
  );
} catch (e) {
  console.error("Browser diagnostics:", unexpected.slice(0, 3));
  throw e;
} finally {
  await Promise.all(clients.map((ctx) => ctx.close()));
  await browser.close();
}
