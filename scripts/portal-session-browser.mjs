// Real browser exercise with intercepted API responses. No live accounts or mail.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
const { chromium, webkit } = await import(process.env.CALIBUGAN_PLAYWRIGHT_MODULE || "playwright");
const engine = process.env.CALIBUGAN_QA_BROWSER || "chromium";
assert.ok(["chromium", "webkit"].includes(engine), "Select chromium or webkit for session QA");
const root = resolve("preview"), output = process.env.CALIBUGAN_QA_OUTPUT || "screenshots";
const server = createServer(async (request, response) => {
  try {
    const path = resolve(root, "." + new URL(request.url, "http://localhost").pathname);
    if (!path.startsWith(root + sep)) throw Error("Invalid path");
    const bytes = await readFile(path);
    response.writeHead(200, { "Content-Type": ({ ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".woff2": "font/woff2" })[extname(path)] || "application/octet-stream",
      "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data:" });
    response.end(bytes);
  } catch { response.writeHead(404); response.end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await ({ chromium, webkit }[engine]).launch({ headless: true,
  ...(engine === "chromium" ? { args: ["--no-sandbox"],
    ...(process.env.CALIBUGAN_CHROMIUM ? { executablePath: process.env.CALIBUGAN_CHROMIUM } : {}) } : {}) });
const receipts = [], errors = [];
const matterId = "90000000-0000-4000-8000-000000000002", privateText = "SYNTHETIC PRIVATE MATTER — cross-tab sentinel", privateDraft = "SYNTHETIC PRIVATE DRAFT — dialog sentinel";
const ownerEmail = "synthetic-owner@privacy.invalid", password = "Synthetic password only 2026";
const documentBytes = Buffer.from("%PDF-1.7\nSynthetic private download fixture only\n");
const at = "2026-12-09T00:00:00.000Z";
const title = (page, name) => page.getByRole("heading", { level: 1, name, exact: true });
const settled = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function harness({ width = 1440, fallback = false, noSignals = false, signedIn = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: "block", acceptDownloads: true });
  if (fallback || noSignals) await context.addInitScript(() => { window.BroadcastChannel = undefined; });
  if (noSignals) await context.addInitScript(() => { Object.defineProperty(window, "localStorage", { get() { throw Error("Storage unavailable"); } }); });
  const m = { signedIn, returnTo: "client", flow: { state: "idle", flow: null }, failState: false, finishFail: false, calls: [], gates: [], downloads: [] };
  const state = () => m.signedIn ? { state: "ready", account: { email: ownerEmail, name: "Synthetic Owner" },
    memberships: [{ scope: "review", role: "review_operator", name: "Synthetic Owner", client_access: true }] } : { state: "signed_out" };
  const office = () => ({ cases: [{ id: matterId, file_ref: "SYNTHETIC-PRIVACY", title: "Synthetic matter", summary: privateText,
    parties: "Synthetic parties", category: "Synthetic", stage: "engaged", created_at: at, updated_at: at }],
    work: [], entries: [], recipients: [], files: [{ id: matterId, case_id: matterId, name: "synthetic-private.pdf", mime: "application/pdf", bytes: documentBytes.length, created_at: at }], links: [], activity: [] });
  const gate = op => {
    let arrive, release;
    const reached = new Promise(resolve => { arrive = resolve; }), done = new Promise(resolve => { release = resolve; });
    const g = { op, arrive, done, release, used: false, wait: () => Promise.race([reached, new Promise((_, reject) => { const t = setTimeout(() => reject(Error("Gate not reached: " + op)), 15000); t.unref(); })]) };
    m.gates.push(g);return g;
  };
  await context.route("**/api/client-portal", async route => {
    const body = route.request().postDataJSON();m.calls.push(body);
    let result, status = 200;
    if (body.op === "state") { result = state();if (m.failState) { status = 503;result = { error: "Synthetic state unavailable" }; } }
    else if (body.op === "office" || body.op === "office.detail") result = { result: office() };
    else if (body.op === "client") result = { result: [{ id: matterId, kind: "update", title: "Synthetic released update", body: privateText, created_at: at }] };
    else if (body.op === "invitation.list") result = { result: [] };
    else if (body.op === "auth.logout") {
      if (m.failLogout) { status = 503;result = { error: "Synthetic sign-out unavailable" }; }
      else { m.signedIn = false;m.flow = { state: "idle", flow: null };result = { state: "signed_out", ...(m.remoteUnavailable ? {remoteRevocation:"unconfirmed"} : {}) }; }
    }
    else if (body.op === "auth.password") { m.signedIn = true;result = { state: "signed_in" }; }
    else if (body.op === "auth.flow") result = { ...m.flow, emailReady: true };
    else if (body.op === "auth.recovery.request") { m.returnTo = body.returnTo;m.flow = { state: "email_requested", flow: "recovery", email: ownerEmail, returnTo: m.returnTo };result = m.flow; }
    else if (body.op === "auth.callback") { m.flow = { state: "set_password", flow: "recovery", email: ownerEmail, returnTo: m.returnTo };result = m.flow; }
    else if (body.op === "auth.recovery.finish") {
      if (m.finishFail) { status = 503;result = { error: "Synthetic uncertain password outcome", code: "PASSWORD_UPDATE_UNCERTAIN" }; }
      else { m.signedIn = true;result = { state: "signed_in", returnTo: m.returnTo };m.flow = { state: "idle", flow: null }; }
    }
    else if (body.op === "office.file" || body.op === "document") result = { result: { name: "synthetic-private.pdf", mime: "application/pdf", base64: documentBytes.toString("base64") } };
    else { status = 400;result = { error: "Unexpected synthetic operation " + body.op }; }
    const paused = m.gates.find(g => !g.used && g.op === body.op);
    if (paused) { paused.used = true;paused.arrive();await paused.done; }
    if (body.op === "auth.password") m.signedIn = true; // Model a late Set-Cookie on delivery.
    if (["auth.callback", "auth.recovery.request"].includes(body.op)) m.flow = result;
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(result), headers: { "Cache-Control": "no-store" } }).catch(() => {});
  });
  const page = async (route = "matter/" + matterId) => {
    const p = await context.newPage();p.on("pageerror", e => errors.push(e.message));p.on("download", d => m.downloads.push(d));
    await p.goto(origin + "/portal.html?scope=review#" + route);
    if (m.signedIn) await p.locator("[data-portal-access=private]").waitFor();else await p.locator("#login-form").waitFor();
    return p;
  };
  return { context, m, gate, page, close: async () => { for (const g of m.gates) g.release();await context.close(); } };
}
async function logout(page) {
  await page.bringToFront();
  const button = page.getByRole("button", { name: "Sign out", exact: true });
  if (!await button.isVisible()) await page.getByRole("button", { name: "Open navigation", exact: true }).click();
  await button.click();await page.locator("#login-form").waitFor();
}
async function cleared(page) {
  await page.locator("#login-form").waitFor();
  assert.equal(await page.locator("#office-dialog").evaluate(n => n.open), false);
  assert.equal(await page.locator("#office-fields").innerHTML(), "");
  assert.equal(await page.locator("#account-email").textContent(), "");
  const html = await page.locator("body").innerHTML();
  assert.ok(!html.includes(privateText) && !html.includes(privateDraft) && !html.includes(ownerEmail));
  assert.equal(await page.locator("#portal-main").isVisible(), true);
}

await mkdir(output, { recursive: true });
try {
  for (const width of [390, 1440]) for (const fallback of [false, true]) {
    const h = await harness({ width, fallback });
    try {
      const a = await h.page("office"), b = await h.page("client");
      await a.bringToFront();await a.getByRole("button", { name: "New inquiry", exact: true }).first().click();
      await a.locator('[name="summary"]').fill(privateDraft);
      await logout(b);await cleared(a);await cleared(b);
      assert.ok(!JSON.stringify(await a.evaluate(() => Object.entries(localStorage))).includes(ownerEmail));
      receipts.push({ scenario: "Cross-tab logout clears records, identity and unsaved dialog", width, channel: fallback ? "storage fallback" : "BroadcastChannel", passed: true });
    } finally { await h.close(); }
  }
  for (const op of ["office.detail", "client"]) {
    const h = await harness();
    try {
      const a = await h.page(), b = await h.page("client"), pending = h.gate(op);
      await a.bringToFront();await a.evaluate(route => { location.hash = route; }, op === "client" ? "client" : "matter/" + matterId);
      if (op === "office.detail") await a.getByRole("button", { name: "Refresh records", exact: true }).click();
      await pending.wait();await logout(b);await cleared(a);pending.release();await settled(a);await cleared(a);
      receipts.push({ scenario: "Delayed " + op + " response cannot restore private records after peer logout", passed: true });
    } finally { await h.close(); }
  }
  for (const peer of [false, true]) {
    const h = await harness();
    try {
      const a = await h.page("documents"), b = peer ? await h.page("client") : a, pending = h.gate("office.file");
      await a.bringToFront();await a.locator('[data-op="office-download"]').first().click();await pending.wait();
      await logout(b);await cleared(a);pending.release();await settled(a);await cleared(a);assert.equal(h.m.downloads.length, 0);
      receipts.push({ scenario: (peer ? "Peer" : "Same-tab") + " logout during active download cancels late file and remains available while busy", passed: true });
    } finally { await h.close(); }
  }
  {
    const h = await harness();
    try {
      const a = await h.page(), b = await h.page("client");h.m.failLogout = true;await logout(b);
      await b.getByRole("button", { name: "Retry sign out", exact: true }).waitFor();await cleared(a);await cleared(b);
      assert.equal(h.m.signedIn, true, "Fixture models an unsuccessful server logout");h.m.failLogout = false;
      await b.getByRole("button", { name: "Retry sign out", exact: true }).click();await b.getByText("Signed out.", { exact: true }).waitFor();assert.equal(h.m.signedIn, false);
      receipts.push({ scenario: "Failed server logout keeps every tab erased and provides a working retry", passed: true });
    } finally { await h.close(); }
  }
  {
    const h = await harness();
    try {
      const a = await h.page(), b = await h.page("client");
      h.m.remoteUnavailable = true;
      await logout(b);
      await b.getByText(/The server could not confirm that your session ended/).waitFor();
      await cleared(a);await cleared(b);
      assert.equal(await b.getByText("Signed out.",{exact:true}).count(),0);
      assert.equal(await b.getByRole("button",{name:"Retry sign out",exact:true}).count(),0);
      receipts.push({ scenario: "Local sign-out clears both tabs and warns when provider revocation is uncertain", passed: true });
    } finally { await h.close(); }
  }
  {
    const h = await harness();
    try {
      const a = await h.page();h.m.signedIn = false;const b = await h.page("office"), pending = h.gate("auth.password");
      await b.locator('#login-form [name="email"]').fill(ownerEmail);await b.locator('#login-form [name="password"]').fill(password);
      await b.getByRole("button", { name: "Sign in", exact: true }).click();await pending.wait();await logout(a);await cleared(b);
      const lateLogout = b.waitForResponse(response => response.url().endsWith("/api/client-portal") && response.request().postDataJSON().op === "auth.logout");
      pending.release();await lateLogout;await settled(b);await cleared(b);assert.equal(h.m.signedIn, false);
      await b.reload();await cleared(b);
      receipts.push({ scenario: "Delayed sign-in after peer logout clears late cookie and cannot repaint or survive reload", passed: true });
    } finally { await h.close(); }
  }
  for (const op of ["auth.callback", "auth.recovery.request"]) {
    const h = await harness();
    try {
      const a = await h.page(), b = await h.page("account"), pending = h.gate(op);h.m.returnTo = "office";
      let navigation;
      if (op === "auth.callback") navigation = b.goto(origin + "/portal.html?code=90000000-0000-4000-8000-000000000099");
      else {
        await b.getByRole("link", { name: "Reset password", exact: true }).click();await b.locator('#recovery-form [name="email"]').fill(ownerEmail);
        await b.getByRole("button", { name: "Send recovery email", exact: true }).click();
      }
      await pending.wait();await logout(a);await cleared(b);
      const cleanup = b.waitForResponse(response => response.url().endsWith("/api/client-portal") && response.request().postDataJSON().op === "auth.logout");
      pending.release();if (navigation) await navigation;await cleanup;await settled(b);await cleared(b);
      assert.equal(h.m.flow.state, "idle");await b.goto(origin + "/portal.html#recover/office");await b.locator("#recovery-form").waitFor();
      assert.equal(await b.locator("#password-setup-form").count(), 0);
      receipts.push({ scenario: "Delayed " + op + " after logout clears obsolete flow/proof cookie before it can be reused", passed: true });
    } finally { await h.close(); }
  }
  {
    const h = await harness();
    try {
      const a = await h.page("account");await a.getByRole("link", { name: "Reset password", exact: true }).click();await a.locator("#recovery-form").waitFor();
      await a.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });document.dispatchEvent(new Event("visibilitychange")); });
      assert.equal(await a.locator("#portal-main").isVisible(), false);
      await a.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });document.dispatchEvent(new Event("visibilitychange")); });
      await a.locator("#recovery-form").waitFor({ state: "visible" });assert.equal(await a.getByRole("link", { name: "Return to sign in", exact: true }).getAttribute("href"), "#office");
      h.m.failState = true;await a.evaluate(() => window.dispatchEvent(new Event("focus")));await title(a, "Attorney workspace").waitFor();await cleared(a);
      receipts.push({ scenario: "Signed-in account recovery unmasks safely after visibility change and returns to attorney sign-in on session failure", passed: true });
    } finally { await h.close(); }
  }
  {
    const h = await harness({ signedIn: false });
    try {
      const p = await h.page("office");h.m.flow = { state: "email_requested", flow: "recovery", returnTo: "office", email: ownerEmail };
      await p.goto(origin + "/portal.html?error=access_denied&error_description=synthetic");await p.locator("#recovery-form").waitFor();
      assert.equal(await p.getByRole("link", { name: "Return to sign in", exact: true }).getAttribute("href"), "#office");
      assert.equal(new URL(p.url()).search, "");await p.getByRole("link", { name: "Return to sign in", exact: true }).click();await title(p, "Attorney workspace").waitFor();
      receipts.push({ scenario: "Provider-error callback retains sealed attorney destination while clearing callback URL data", passed: true });
    } finally { await h.close(); }
  }
  {
    const h = await harness();
    try {
      const a = await h.page("office");await a.getByRole("button", { name: "New inquiry", exact: true }).first().click();await a.locator('[name="summary"]').fill(privateDraft);
      const pending = h.gate("state");await a.evaluate(() => window.dispatchEvent(new Event("focus")));await pending.wait();
      assert.equal(await a.locator("#portal-main").isVisible(), false);assert.equal(await a.locator("#office-dialog").isVisible(), false);
      pending.release();await a.locator("#office-dialog").waitFor({ state: "visible" });assert.equal(await a.locator('[name="summary"]').inputValue(), privateDraft);
      h.m.failState = true;await a.evaluate(() => window.dispatchEvent(new Event("focus")));await cleared(a);
      receipts.push({ scenario: "Foreground validation masks private surfaces, preserves valid draft and erases on failed verification", passed: true });
    } finally { await h.close(); }
  }
  {
    const h = await harness({ noSignals: true });
    try {
      const a = await h.page();h.m.signedIn = false;await a.evaluate(() => window.dispatchEvent(new Event("focus")));await cleared(a);
      receipts.push({ scenario: "Unavailable channel and storage still fail closed on foreground validation", passed: true });
    } finally { await h.close(); }
  }
  {
    const h = await harness();
    try {
      const a = await h.page();await a.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));await cleared(a);
      h.m.signedIn = false;await a.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));await settled(a);await cleared(a);
      receipts.push({ scenario: "BFCache lifecycle erases before caching and revalidates restored page", evidence: "Synthetic persisted page-transition events in " + engine, passed: true });
    } finally { await h.close(); }
  }
  for (const returnTo of ["office", "client"]) for (const fail of [false, true]) {
    const h = await harness({ signedIn: false });
    try {
      const p = await h.page(returnTo);await p.getByRole("link", { name: "Forgot your password?", exact: true }).click();
      await title(p, "Reset your password").waitFor();assert.equal(await p.getByRole("link", { name: "Return to sign in", exact: true }).getAttribute("href"), "#" + returnTo);
      await p.getByRole("link", { name: "Return to sign in", exact: true }).click();await title(p, returnTo === "office" ? "Attorney workspace" : "Client portal").waitFor();
      await p.getByRole("link", { name: "Forgot your password?", exact: true }).click();await p.locator('#recovery-form [name="email"]').fill(ownerEmail);await p.getByRole("button", { name: "Send recovery email", exact: true }).click();
      await title(p, "Check your email").waitFor();assert.equal(h.m.returnTo, returnTo);assert.equal(await p.getByRole("link", { name: "Back", exact: true }).getAttribute("href"), "#recover/" + returnTo);
      await p.goto(origin + "/portal.html?scope=review&code=90000000-0000-4000-8000-000000000099");await title(p, "Choose a new password").waitFor();
      await p.locator('[name="password"]').fill(password);await p.locator('[name="confirmation"]').fill(password);h.m.finishFail = fail;
      await p.getByRole("button", { name: "Save new password", exact: true }).click();
      if (fail) { const link = p.getByRole("link", { name: "Sign in", exact: true });await link.waitFor();assert.equal(await link.getAttribute("href"), "#" + returnTo);await link.click();await title(p, returnTo === "office" ? "Attorney workspace" : "Client portal").waitFor(); }
      else { await p.locator("[data-portal-access=private]").waitFor();assert.equal(new URL(p.url()).hash, "#" + returnTo);assert.equal(new URL(p.url()).searchParams.get("scope"), "review"); }
      receipts.push({ scenario: returnTo + " recovery preserves cancellation, request, email callback and " + (fail ? "uncertain finish" : "successful finish") + " destination", passed: true });
    } finally { await h.close(); }
  }
  assert.deepEqual(errors, []);
  await writeFile(resolve(output, `portal-session-${engine}-acceptance.json`), JSON.stringify({ passed: true, browser: engine, evidence: `Real ${engine} with intercepted synthetic API responses; no live auth, email or RLS proof`, receipts, errors }, null, 2) + "\n");
  console.log(`Portal session acceptance passed: ${engine}, ${receipts.length} synthetic browser scenarios.`);
} finally { await browser.close();await new Promise(resolve => server.close(resolve)); }
