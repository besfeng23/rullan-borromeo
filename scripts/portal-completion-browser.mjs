// Browser acceptance against intercepted API responses and synthetic records.
// This proves browser behavior, never live authentication, email delivery or RLS.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, webkit } from "playwright";
import { openRecoveryCopy, validateRecoverySnapshot } from "../preview/portal-backup.js";

const engine = process.env.CALIBUGAN_QA_BROWSER || "chromium";
assert.ok(["chromium", "webkit"].includes(engine), "Select chromium or webkit for completion QA");
const origin = new URL(process.env.CALIBUGAN_QA_ORIGIN || "http://127.0.0.1:4173").origin;
const output = process.env.CALIBUGAN_QA_OUTPUT || "screenshots";
const browser = await ({ chromium, webkit }[engine]).launch({ headless: true,
  ...(engine === "chromium" && process.env.CALIBUGAN_CHROMIUM ? { executablePath: process.env.CALIBUGAN_CHROMIUM } : {}) });
const evidence = "Mocked network and synthetic review records; no live account, email, database or deployment proof.";
const receipts = [], browserErrors = [], fixtureErrors = [];
const widths = [[320, 740], [390, 844], [1440, 1000]];
const at = "2026-12-08T00:00:00.000Z", scope = "review", chunkBytes = 1048576;
const ownerId = "90000000-0000-4000-8000-000000000001";
const caseId = "90000000-0000-4000-8000-000000000002";
const recipientId = "90000000-0000-4000-8000-000000000003";
const releaseId = "90000000-0000-4000-8000-000000000004";
const callbackCode = "90000000-0000-4000-8000-000000000005";
const ownerEmail = "synthetic-owner@completion.invalid", clientEmail = "synthetic-client@completion.invalid";
const password = "Synthetic browser password only 2026";
const recoveryPassphrase = "Synthetic local recovery phrase only 2026";
const profileName = 'Synthetic <b data-qa-injected>Owner</b> & "Partner"';
const tokens = { first: "A".repeat(43), second: "B".repeat(43), created: "C".repeat(43) };
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const clone = value => structuredClone(value);
const visible = locator => locator.filter({ visible: true }).first();
const button = (page, name) => visible(page.getByRole("button", { name, exact: typeof name === "string" }));
const title = (page, name) => page.getByRole("heading", { level: 1, name, exact: true });
const status = page => page.locator("#portal-message");
const officeDialog = page => page.locator("#office-dialog");
const field = (page, name) => page.locator(`[name="${name}"]`).filter({ visible: true }).first();
const count = (h, op) => h.calls.filter(x => x.op === op).length;
const settled = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

function syntheticScan() {
  // A valid, unencrypted one-page raster PDF, larger than the old 2 MiB limit.
  const pixels = Buffer.alloc(1024 * 768 * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = 220 + (i % 31);
  const stream = Buffer.from("q\n512 0 0 384 40 190 cm\n/Scan Do\nQ\n");
  const objects = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Scan 5 0 R >> >> /Contents 4 0 R >>"),
    Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`), stream, Buffer.from("endstream")]),
    Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1024 /Height 768 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`), pixels, Buffer.from("\nendstream")]),
  ];
  const pieces = [Buffer.from("%PDF-1.7\n% Synthetic completion browser raster; no case data\n")], offsets = [0];
  let length = pieces[0].length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(length); const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), objects[i], Buffer.from("\nendobj\n")]);
    pieces.push(part); length += part.length;
  }
  pieces.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(n => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(pieces);
}
const original = syntheticScan(), originalHash = digest(original), originalName = "synthetic-completion-scan.pdf";
assert.ok(original.length > 2 * chunkBytes && original.length < 3 * chunkBytes);

function model(signedIn = false) {
  const matter = { id: caseId, scope, owner_id: ownerId, recipient_id: null, file_ref: "SYNTHETIC-QA-1",
    title: "Synthetic completion matter", category: "Synthetic browser acceptance", parties: "Fictional parties only",
    summary: "Synthetic private narrative for browser acceptance. No real client or matter data.", stage: "engaged",
    conflict_reason: "Synthetic review recorded", engagement_reason: "Synthetic engagement recorded", created_at: at, updated_at: at };
  return { signedIn, actor: "owner", name: "Synthetic QA Owner", emailReady: false,
    flow: { state: "idle", flow: null, email: "" }, finishMode: "success", callbackFlow: "recovery",
    workflow: {current:null,versions:[],history:[],canApprove:true,canDefine:true},
    revokeResult: true, invitations: [], uploads: new Map(), files: [], matter, acceptedTokens: [] };
}
function accountState(m) {
  if (!m.signedIn) return { state: "signed_out" };
  const isOwner = m.actor === "owner", email = isOwner ? ownerEmail : clientEmail;
  return { state: "ready", account: { email, name: isOwner ? m.name : "Synthetic QA Client", displayName: isOwner ? m.name : "Synthetic QA Client" },
    memberships: [{ scope, role: isOwner ? "review_operator" : "client", name: isOwner ? "Synthetic membership label" : "Synthetic QA Client", client_access: false }] };
}
function officeState(m) {
  return { cases: [clone(m.matter)], work: [], entries: [], recipients: m.matter.recipient_id ? [{ id: recipientId, name: "Synthetic QA Client" }] : [],
    files: clone(m.files), links: [], activity: [], case_count: 1, work_count: 0, entry_count: 0,
    file_bytes: m.files.reduce((n, f) => n + f.bytes, 0), file_reserved_bytes: 0, file_limit: 104857600,
    file_max: 26214400, file_usage_scope: "account" };
}
function snapshot(m) {
  const files = m.files.map(f => ({ ...f, scope, owner_id: ownerId, sha256: originalHash, storage: "chunks" }));
  const releases = files.length ? [{ id: releaseId, scope, author_id: ownerId, recipient_id: recipientId, kind: "document",
    matter_label: m.matter.title, title: "Synthetic prior release", body: "Synthetic revoked history, retained only in this recovery copy.",
    release_date: null, fee_centavos: null, document_text: null, approved_at: at, revoked_at: at,
    case_id: caseId, work_id: null, request_id: "90000000-0000-4000-8000-000000000006", file_id: files[0].id }] : [];
  const releaseAudit = releases.length ? [
    { id: "1", release_id: releaseId, actor_id: ownerId, event: "release.approved", happened_at: at },
    { id: "2", release_id: releaseId, actor_id: ownerId, event: "release.revoked", happened_at: at },
  ] : [];
  return validateRecoverySnapshot({ schemaVersion: 1, kind: "calibugan-matter-recovery", exportedAt: at, scope, ownerId,
    case: clone(m.matter), work: [], entries: [], events: [], files, googleRefs: [], releases, releaseAudit,
    exclusions: ["authentication_and_permissions", "unfinished_uploads", "external_google_file_contents"],
    counts: { cases: 1, work: 0, entries: 0, events: 0, files: files.length, googleRefs: 0, releases: releases.length,
      releaseAudit: releaseAudit.length, fileBytes: files.reduce((n, f) => n + f.bytes, 0) } });
}

async function openHarness(width, height, signedIn = false) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
    isMobile: width < 1000, hasTouch: width < 1000, acceptDownloads: true, serviceWorkers: "block" });
  const h = { context, m: model(signedIn), calls: [], downloads: [], gates: [], pendingGate: null, unexpected: [] };
  h.pause = (op, predicate = () => true) => {
    assert.equal(h.pendingGate, null, "A fixture may pause only one request at a time");
    let arrive, release;
    const reached = new Promise(resolve => { arrive = resolve; }), done = new Promise(resolve => { release = resolve; });
    const wait = async () => {
      let timer;
      try { await Promise.race([reached, new Promise((_, reject) => { timer = setTimeout(() => reject(Error("Paused mocked request did not arrive: " + op)), 15000); })]); }
      finally { clearTimeout(timer); }
    };
    const gate = { op, predicate, wait, arrive, done, release }; h.pendingGate = gate; h.gates.push(gate); return gate;
  };
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) { h.unexpected.push("External request blocked"); await route.abort(); return; }
    if (url.pathname !== "/api/client-portal") {
      if (url.pathname.startsWith("/api/")) { h.unexpected.push("Unexpected API path blocked"); await route.abort(); }
      else await route.continue();
      return;
    }
    try {
      assert.equal(req.method(), "POST"); assert.equal(req.headers().authorization, undefined);
      const b = req.postDataJSON(), bytes = Buffer.byteLength(req.postData() || "");
      assert.ok(!JSON.stringify(b).includes(recoveryPassphrase), "Recovery passphrase must stay in the browser");
      h.calls.push({ op: b.op, body: clone(b), bytes });
      const gate = h.pendingGate;
      if (gate?.op === b.op && gate.predicate(b)) { h.pendingGate = null; gate.arrive(); await gate.done; }
      let data, code = 200;
      const m = h.m;
      switch (b.op) {
        case "state": data = accountState(m); break;
        case "auth.flow": data = { ...m.flow, emailReady: m.emailReady }; break;
        case "auth.logout": m.signedIn = false; m.flow = { state: "idle", flow: null, email: "" }; data = { state: "signed_out" }; break;
        case "auth.password":
          assert.equal(b.email, clientEmail); assert.equal(b.password, password); m.signedIn = true; m.actor = "client"; data = { state: "signed_in" }; break;
        case "auth.recovery.request":
          assert.equal(m.emailReady, true); assert.equal(b.email, clientEmail);
          m.flow = { state: "email_requested", flow: "recovery", email: clientEmail }; data = clone(m.flow); break;
        case "auth.callback":
          assert.equal(b.code, callbackCode); m.flow = { state: "set_password", flow: m.callbackFlow, email: clientEmail }; data = clone(m.flow); break;
        case "auth.recovery.finish": case "invitation.finish":
          assert.equal(b.password, password);
          if (b.op === "invitation.finish") { assert.equal(b.consent, true); assert.equal(b.displayName, "Synthetic QA Client"); }
          if (m.finishMode === "network") { await route.abort("failed"); return; }
          if (m.finishMode === "validation") { code = 400; data = { error: "Synthetic validation failure: choose a different password." }; break; }
          if (m.finishMode === "uncertain") { code = 503; data = { error: "Synthetic upstream completion could not be confirmed." }; break; }
          m.signedIn = true; m.actor = "client"; m.flow = { state: "idle", flow: null, email: "" }; data = { state: "signed_in", scope }; break;
        case "invitation.signin":
          assert.equal(b.email, clientEmail); assert.equal(b.password, password); assert.equal(b.consent, true);
          assert.equal(b.displayName, "Synthetic QA Client"); assert.ok(Object.values(tokens).includes(b.token));
          m.acceptedTokens.push(b.token); m.signedIn = true; m.actor = "client"; m.flow = { state: "idle", flow: null, email: "" };
          data = { state: "signed_in", scope }; break;
        case "profile.save": assert.equal(m.actor, "owner"); m.name = b.displayName; data = { ok: true, account: { email: ownerEmail, displayName: m.name } }; break;
        case "client": assert.equal(b.scope, scope); data = { result: [] }; break;
        case "office": case "office.detail":
          assert.equal(b.scope, scope); assert.equal(m.actor, "owner");
          if (b.op === "office.detail") assert.equal(b.id, caseId); data = { result: officeState(m) }; break;
        case "office.workflow": {
          assert.equal(m.actor, "owner"); assert.equal(b.scope, scope); assert.equal(b.payload.caseId, caseId);
          const w = m.workflow, x = b.payload;
          if (b.action === "read") data = {result: clone(w)};
          else if (b.action === "define") {
            assert.equal(x.confirmed,true);
            const prior = x.previous && w.versions.find(v => v.id === x.previous);
            if (prior) prior.latest = false;
            w.versions.push({id:x.id,title:x.title,revision:prior ? prior.revision + 1 : 1,steps:x.steps,latest:true});
            data = {result:{id:x.id}};
          } else {
            assert.equal(b.action,"pin"); assert.equal(x.confirmed,true); assert.equal(x.previous,w.current?.pin || null);
            w.current = {...w.versions.find(v => v.id === x.version),pin:x.id};
            w.history.unshift({...w.current,date:at,actor:m.name,reason:x.reason}); data = {result:{id:x.id}};
          }
          break;
        }
        case "invitation.list": assert.equal(b.scope, scope); assert.equal(b.caseId, caseId); data = { result: clone(m.invitations) }; break;
        case "invitation.create": {
          assert.equal(m.actor, "owner"); assert.equal(b.caseId, caseId); assert.equal(b.scope, scope); assert.equal(b.confirmed, true); assert.equal(b.email, clientEmail);
          const invite = { id: b.requestId, email: clientEmail, state: "pending", expiresAt: "2026-12-09T00:00:00.000Z", acceptedAt: null };
          m.invitations.push(invite); data = { result: { ...invite, url: origin + "/portal.html#activate/" + tokens.created } }; break;
        }
        case "invitation.revoke": {
          assert.equal(b.confirmed, true); assert.equal(b.scope, scope);
          const invite = m.invitations.find(x => x.id === b.id); assert.ok(invite);
          invite.state = m.revokeResult ? "revoked" : "accepted"; invite.acceptedAt = m.revokeResult ? null : at;
          if (!m.revokeResult) m.matter.recipient_id = recipientId;
          data = { ok: m.revokeResult }; break;
        }
        case "office.upload.begin": {
          assert.equal(b.scope, scope); assert.equal(b.caseId, caseId); assert.equal(b.size, original.length); assert.equal(b.sha256, originalHash);
          assert.equal(b.name, originalName); assert.equal(b.mime, "application/pdf");
          const upload = m.uploads.get(b.id) || { id: b.id, state: "uploading", parts: new Map() }; m.uploads.set(b.id, upload);
          data = { result: { id: b.id, state: upload.state, size: original.length, chunkSize: chunkBytes, received: [...upload.parts.keys()], expiresAt: "2026-12-09T00:00:00Z" } }; break;
        }
        case "office.upload.part": {
          assert.equal(b.scope, scope); assert.ok(bytes < 1500000, "Each request fits below the provider body limit");
          const upload = m.uploads.get(b.id), part = Buffer.from(b.base64, "base64"); assert.ok(upload);
          assert.equal(part.toString("base64"), b.base64); assert.deepEqual(part, original.subarray(b.index * chunkBytes, (b.index + 1) * chunkBytes));
          upload.parts.set(b.index, part); data = { result: { id: b.id, index: b.index, received: true } }; break;
        }
        case "office.upload.complete": {
          const upload = m.uploads.get(b.id); assert.ok(upload); assert.equal(b.scope, scope);
          const saved = Buffer.concat([...upload.parts].sort((a, z) => a[0] - z[0]).map(x => x[1])); assert.equal(digest(saved), originalHash);
          upload.state = "complete";
          if (!m.files.some(f => f.id === b.id)) m.files.push({ id: b.id, case_id: caseId, name: originalName, mime: "application/pdf", bytes: saved.length, created_at: at });
          data = { result: { id: b.id, state: "complete" } }; break;
        }
        case "office.upload.cancel":
          assert.equal(b.scope, scope); assert.ok(m.uploads.has(b.id)); m.uploads.get(b.id).state = "cancelled"; m.uploads.get(b.id).parts.clear();
          data = { result: { id: b.id, state: "cancelled" } }; break;
        case "office.file":
          assert.equal(b.scope, scope); assert.ok(m.files.some(f => f.id === b.id));
          data = { result: { name: originalName, mime: "application/pdf", transfer: "chunks", size: original.length, sha256: originalHash, chunkSize: chunkBytes, parts: Math.ceil(original.length / chunkBytes) } }; break;
        case "office.file.part": {
          assert.equal(b.scope, scope); assert.ok(m.files.some(f => f.id === b.id));
          const part = original.subarray(b.index * chunkBytes, (b.index + 1) * chunkBytes);
          data = { result: { index: b.index, base64: part.toString("base64"), sha256: digest(part), bytes: part.length } }; break;
        }
        case "office.export": assert.equal(b.scope, scope); assert.equal(b.id, caseId); data = { result: snapshot(m) }; break;
        default: throw Error("Unexpected mocked operation: " + b.op);
      }
      await route.fulfill({ status: code, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
    } catch (error) {
      fixtureErrors.push({ operation: h.calls.at(-1)?.op || "unknown", message: error.message });
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Synthetic fixture rejected the request." }) }).catch(() => {});
    }
  });
  h.page = await context.newPage(); h.page.setDefaultTimeout(15000);
  h.page.on("pageerror", error => browserErrors.push({ width, message: error.message }));
  h.page.on("download", download => h.downloads.push(download));
  h.close = async () => { for (const gate of h.gates) gate.release(); await context.close(); };
  return h;
}

async function checkWidth(page, width, step) {
  const box = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  assert.ok(box.content <= box.viewport + 1, `${step} overflows at ${width}px`);
  const dialog = officeDialog(page);
  if (await dialog.isVisible()) {
    const r = await dialog.boundingBox(), viewport = page.viewportSize();
    assert.ok(r && r.x >= -1 && r.y >= -1 && r.x + r.width <= viewport.width + 1 && r.y + r.height <= viewport.height + 1, "Form dialog stays within the viewport");
    const actions = await page.locator(".office-dialog-foot").boundingBox();
    assert.ok(actions && actions.y + actions.height <= viewport.height + 1, "Form actions stay reachable");
  }
}
async function capture(page, width, name) {
  await checkWidth(page, width, name); await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.screenshot({ path: `${output}/completion-${engine}-${width}-${name}.png`, animations: "disabled" });
}
async function cleanBrowser(h) {
  const state = await h.page.evaluate(() => ({ url: location.href, local: Object.keys(localStorage), session: Object.keys(sessionStorage) }));
  for (const value of [...Object.values(tokens), callbackCode, password, recoveryPassphrase]) assert.ok(!state.url.includes(value), "Private flow material removed from the current URL");
  assert.deepEqual(state.local, [], "No browser-local persistence of account, document or recovery material");
  assert.deepEqual(state.session, [], "No sessionStorage persistence of private material");
  assert.deepEqual(h.unexpected, [], "All API calls remained inside the intercepted application endpoint");
}
async function openNav(page) {
  if (await page.locator("#practice-nav").isVisible()) return;
  const more = button(page, "More navigation");
  await (await more.isVisible() ? more : button(page, "Open navigation")).click();
  await page.locator("#practice-nav").waitFor({ state: "visible" });
}
async function follow(page, name) {
  let link = visible(page.getByRole("link", { name, exact: true }));
  if (!await link.isVisible()) { await openNav(page); link = visible(page.getByRole("link", { name, exact: true })); }
  await link.click();
}
async function goMatter(page) {
  await follow(page, "Matters"); await title(page, "Matters").waitFor();
  await page.getByRole("link", { name: "Synthetic completion matter", exact: true }).click();
  await title(page, "Synthetic completion matter").waitFor(); await page.getByRole("heading", { name: "Client access", exact: true }).waitFor();
}
async function responseAfter(page, op, action) {
  const response = page.waitForResponse(r => r.url() === origin + "/api/client-portal" && r.request().postDataJSON()?.op === op);
  await action(); const result = await response; await result.finished(); await settled(page); return result;
}
async function downloadBytes(download) {
  const stream = await download.createReadStream(); assert.ok(stream, "Download has a local browser stream");
  const pieces = []; let size = 0;
  for await (const piece of stream) { size += piece.length; assert.ok(size < 8 * chunkBytes, "Synthetic download stays bounded"); pieces.push(piece); }
  return Buffer.concat(pieces);
}

async function accessScenarios(width, height) {
  const h = await openHarness(width, height), p = h.page;
  try {
    await p.goto(origin + "/portal.html#client"); await title(p, "Client portal").waitFor();
    await p.getByRole("link", { name: "Forgot your password?", exact: true }).click();
    await title(p, "Reset your password").waitFor();
    await p.getByRole("heading", { name: "Email recovery is not available yet.", exact: true }).waitFor();
    assert.equal(await p.locator("#recovery-form").count(), 0); assert.equal(count(h, "auth.recovery.request"), 0);
    await capture(p, width, "recovery-unavailable");

    await p.evaluate(token => { location.hash = "activate/" + token; }, tokens.first);
    await title(p, "Your client access").waitFor(); await p.locator("#invitation-form").waitFor(); await cleanBrowser(h);
    await button(p, "Create my account").click();
    await p.getByRole("heading", { name: "New-account email delivery is not available yet.", exact: true }).waitFor();
    assert.equal(await p.locator("#invitation-form").count(), 0);
    await p.evaluate(token => { location.hash = "activate/" + token; }, tokens.second);
    await title(p, "Your client access").waitFor(); await button(p, "I have an account").click();
    await p.locator("#invitation-form").waitFor();
    await field(p, "email").fill(clientEmail); await field(p, "password").fill(password); await field(p, "displayName").fill("Synthetic QA Client");
    await field(p, "consent").check(); await capture(p, width, "invitation-existing-account");
    await button(p, "Sign in and accept").click(); await title(p, "Your matter updates").waitFor();
    assert.deepEqual(h.m.acceptedTokens, [tokens.second], "Latest same-document invitation replaces the earlier private token");
    assert.equal(await p.locator("#workspace-switch").isVisible(), false); assert.equal(count(h, "office"), 0);
    await p.reload(); await title(p, "Your matter updates").waitFor(); await openNav(p);
    assert.equal(await p.locator("#account-email").textContent(), clientEmail);
    await follow(p, "Account details"); await title(p, "Account details").waitFor();
    await p.locator("#practice-nav").waitFor({ state: "hidden" });
    assert.equal(await p.locator("#practice-office-group").isVisible(), false);
    await button(p, "Open navigation").click(); await p.locator("#practice-nav").waitFor({ state: "visible" });
    await capture(p, width, "client-account-menu");
    await button(p, "Close navigation").click(); await p.locator("#practice-nav").waitFor({ state: "hidden" });
    assert.equal(await p.evaluate(() => document.activeElement?.id), "practice-menu-trigger", "Closing the client account menu restores its trigger");
    await button(p, "Open navigation").click(); await p.locator("#practice-nav").waitFor({ state: "visible" });
    await p.keyboard.press("Escape"); await p.locator("#practice-nav").waitFor({ state: "hidden" });
    assert.equal(await p.evaluate(() => document.activeElement?.id), "practice-menu-trigger", "Client account navigation can reopen and dismiss at every width");
    await openNav(p);
    await button(p, "Sign out").click(); await p.locator("#login-form").waitFor();
    await p.evaluate(() => { location.hash = "activate"; }); await title(p, "Open your invitation").waitFor();
    assert.equal(await p.locator("#invitation-form").count(), 0);
    assert.ok(!(await p.locator("body").innerText()).includes(clientEmail), "Logout clears prior flow email and invitation");
    await cleanBrowser(h);
    receipts.push({ width, scenario: "recovery readiness; same-document invitation replacement; existing client activation, account-menu reopen/close and logout isolation", passed: true });

    h.m.emailReady = true;
    await p.goto(origin + "/portal.html#recover"); await p.locator("#recovery-form").waitFor();
    await field(p, "email").fill(clientEmail); const gate = h.pause("auth.recovery.request");
    await button(p, "Send recovery email").click(); await gate.wait();
    await p.evaluate(() => { location.hash = "client"; }); await p.locator("#login-form").waitFor();
    await responseAfter(p, "auth.recovery.request", async () => gate.release());
    await title(p, "Client portal").waitFor(); assert.equal(await p.getByRole("heading", { name: "Check your email", exact: true }).count(), 0);
    h.m.flow = { state: "idle", flow: null, email: "" };
    await p.goto(origin + "/portal.html?error=access_denied&error_description=synthetic#recover");
    await p.locator("#recovery-form").waitFor(); assert.equal(new URL(p.url()).search, "");
    await status(p).getByText(/verification link could not be completed/i).waitFor(); await cleanBrowser(h);
    await capture(p, width, "recovery-ready-error-link");
    receipts.push({ width, scenario: "late email response cannot replace sign-in; provider error respects current email readiness", passed: true });
  } catch (error) {
    await p.screenshot({ path: `${output}/completion-${engine}-${width}-failure-access.png`, animations: "disabled" }).catch(() => {}); throw error;
  } finally { await h.close(); }
}

async function passwordScenarios(width, height, kind) {
  const h = await openHarness(width, height), p = h.page;
  try {
    h.m.emailReady = true; h.m.callbackFlow = kind;
    await p.goto(origin + "/portal.html?code=" + callbackCode); await p.locator("#password-setup-form").waitFor();
    await title(p, kind === "invitation" ? "Finish your account" : "Choose a new password").waitFor();
    assert.equal(count(h, "auth.callback"), 1); await cleanBrowser(h);
    const submit = button(p, kind === "invitation" ? "Activate my account" : "Save new password"), op = kind === "invitation" ? "invitation.finish" : "auth.recovery.finish";
    assert.equal(await field(p, "password").getAttribute("minlength"), "12");
    assert.equal(await field(p, "confirmation").getAttribute("minlength"), "12");
    if (kind === "invitation") { await field(p, "displayName").fill("Synthetic QA Client"); await field(p, "consent").check(); }
    await field(p, "password").fill("short"); await field(p, "confirmation").fill("short"); await submit.click();
    assert.equal(count(h, op), 0); assert.equal(await field(p, "password").evaluate(input => input.checkValidity()), false);
    await field(p, "password").fill(password); await field(p, "confirmation").fill(password + " mismatch"); await submit.click();
    await status(p).getByText("The passwords do not match.", { exact: true }).waitFor(); assert.equal(count(h, op), 0);
    await field(p, "confirmation").fill(password); h.m.finishMode = "validation";
    await submit.click(); await status(p).getByText(/Synthetic validation failure/).waitFor();
    assert.equal(await field(p, "password").inputValue(), password); assert.equal(await submit.isVisible(), true);
    h.m.finishMode = kind === "recovery" ? "network" : "uncertain";
    await submit.click(); await p.getByRole("link", { name: "Sign in", exact: true }).waitFor();
    assert.equal(await field(p, "password").inputValue(), ""); assert.equal(await field(p, "confirmation").inputValue(), "");
    assert.ok(!await submit.isVisible() || await submit.isDisabled(), "Uncertain password mutation cannot be resubmitted");
    assert.equal(await p.locator("#password-setup-form").getAttribute("data-account-blocked"), "true");
    await status(p).getByText(/The password change could not be confirmed/).waitFor();
    if (kind === "invitation") assert.match(await p.locator("#password-setup-form").innerText(), /Reopen the original invitation and choose “I have an account”/);
    await capture(p, width, kind + "-uncertain-finish"); await cleanBrowser(h);
    await p.getByRole("link", { name: "Sign in", exact: true }).click(); await p.locator("#login-form").waitFor();
    await field(p, "email").fill(clientEmail); await field(p, "password").fill(password); await button(p, "Sign in").click();
    await title(p, "Your matter updates").waitFor(); await cleanBrowser(h);
    receipts.push({ width, scenario: kind + " callback; minimum/confirmation; editable 400; uncertain finish clears fields and leads to sign-in", passed: true });
  } catch (error) {
    await p.screenshot({ path: `${output}/completion-${engine}-${width}-failure-${kind}-password.png`, animations: "disabled" }).catch(() => {}); throw error;
  } finally { await h.close(); }
}

async function createInvitation(p) {
  await button(p, "Invite client").click(); await officeDialog(p).waitFor({ state: "visible" });
  await field(p, "email").fill(clientEmail); await field(p, "confirmed").check();
  await button(p, "Create private invitation").click(); await p.getByRole("heading", { name: "Invitation ready", exact: true }).waitFor();
}
async function openUpload(p) {
  await button(p, "Upload document").click(); await officeDialog(p).waitFor({ state: "visible" });
  await field(p, "caseId").selectOption(caseId);
  await field(p, "file").setInputFiles({ name: originalName, mimeType: "application/pdf", buffer: original });
}
async function ownerScenarios(width, height) {
  const h = await openHarness(width, height, true), p = h.page;
  try {
    await p.goto(origin + "/portal.html?scope=review#matter/" + caseId);
    await title(p, "Synthetic completion matter").waitFor(); await button(p, "Invite client").waitFor();
    await button(p, "Define template version").click();
    await field(p, "title").fill("Synthetic intake workflow"); await field(p, "steps").fill("Verify supplied source");
    await field(p, "confirmed").check(); await button(p, "Approve version").click();
    await button(p, "Assign workflow").click(); await field(p, "version").selectOption(h.m.workflow.versions[0].id);
    await field(p, "reason").fill("Approved for this synthetic matter"); await field(p, "confirmed").check();
    await button(p, "Approve assignment").click(); await p.getByText("Verify supplied source", {exact:true}).waitFor();
    await button(p, "Define template version").click(); await field(p, "previous").selectOption(h.m.workflow.versions[0].id);
    await field(p, "title").fill("Synthetic intake workflow"); await field(p, "steps").fill("Confirm updated source");
    await field(p, "confirmed").check(); await button(p, "Approve version").click();
    await p.getByText("Verify supplied source",{exact:true}).waitFor(); assert.equal(h.m.workflow.current.revision,1);
    await button(p, "Change workflow version").click(); await field(p, "version").selectOption(h.m.workflow.versions[1].id);
    await field(p, "reason").fill("Counsel checked the changed procedure"); await field(p, "confirmed").check();
    await button(p, "Approve assignment").click(); await p.getByText("Confirm updated source", {exact:true}).waitFor();
    await p.reload(); await p.getByText("Confirm updated source", {exact:true}).waitFor();
    await p.getByText("Workflow decisions (2)",{exact:true}).click(); await p.getByText("Counsel checked the changed procedure", {exact:false}).first().waitFor();
    await capture(p,width,"matter-workflow-migration"); receipts.push({width,scenario:"version creation preserves active pin; explicit lawyer migration and history survive reload",passed:true});
    await createInvitation(p); await capture(p, width, "private-invitation-ready");
    assert.ok(!(await officeDialog(p).innerText()).includes(tokens.created), "Bearer invitation is kept out of visible copy");
    assert.equal(await p.locator('a[href*="#activate/"]').count(), 0, "No persistent bearer link in document markup");
    await cleanBrowser(h); await button(p, "Close").click(); await button(p, "Refresh records").click();
    await button(p, "Revoke").waitFor(); p.once("dialog", d => d.accept()); await button(p, "Revoke").click();
    await status(p).getByText("Invitation revoked.", { exact: true }).waitFor(); assert.equal(h.m.invitations[0].state, "revoked");
    await createInvitation(p); await button(p, "Close").click(); await button(p, "Refresh records").click();
    await button(p, "Revoke").waitFor(); h.m.revokeResult = false; p.once("dialog", d => d.accept()); await button(p, "Revoke").click();
    await p.locator(".invitation-row").getByText(/Activated/).waitFor();
    assert.doesNotMatch(await status(p).textContent(), /^Invitation revoked\.$/);
    assert.match(await status(p).textContent(), /accepted|unavailable|no longer|not revoked/i);
    receipts.push({ width, scenario: "owner creates a private invitation; true revocation and concurrent acceptance have distinct outcomes", passed: true });

    await follow(p, "Account details"); await title(p, "Account details").waitFor();
    await field(p, "displayName").fill(profileName); await button(p, "Save name").click(); await status(p).getByText("Your name is saved.", { exact: true }).waitFor();
    await p.reload(); await title(p, "Account details").waitFor(); assert.equal(await field(p, "displayName").inputValue(), profileName);
    assert.equal(await p.locator("[data-qa-injected]").count(), 0); await capture(p, width, "account-profile-persisted");
    await openNav(p); assert.equal(await p.locator("#account-name").textContent(), profileName); assert.equal(await p.locator("#account-email").textContent(), ownerEmail);
    assert.equal(await p.locator("[data-qa-injected]").count(), 0);
    if (width < 1000) { await capture(p, width, "account-menu-escaped"); await button(p, "Close navigation").click(); }
    receipts.push({ width, scenario: "profile saved through verified-state reload; markup escaped in field and account menu", passed: true });

    await follow(p, "Documents"); await title(p, "Documents & notes").waitFor();
    await openUpload(p); const cancelUpload = h.pause("office.upload.part", b => b.index === 0);
    await button(p, "Save document").click(); await cancelUpload.wait(); await button(p, "Close").click();
    await responseAfter(p, "office.upload.part", async () => cancelUpload.release());
    await officeDialog(p).waitFor({ state: "hidden" }); await status(p).getByText("Upload cancelled.", { exact: true }).waitFor();
    assert.equal(h.m.files.length, 0); assert.equal(count(h, "office.upload.cancel"), 1); assert.equal(count(h, "office.upload.complete"), 0);
    await openUpload(p); const uploadGate = h.pause("office.upload.part", b => b.index === 1);
    await button(p, "Save document").click(); await uploadGate.wait();
    assert.equal(await p.locator("#document-transfer-progress").getAttribute("max"), String(original.length));
    assert.equal(await p.locator("#document-transfer-progress").getAttribute("value"), String(chunkBytes));
    await capture(p, width, "document-upload-progress");
    await responseAfter(p, "office.upload.part", async () => uploadGate.release());
    await officeDialog(p).waitFor({ state: "hidden" }); await status(p).getByText("Document saved and verified.", { exact: true }).waitFor();
    assert.equal(h.m.files.length, 1); assert.equal(count(h, "office.upload.complete"), 1);
    await p.getByRole("heading", { name: originalName, exact: true }).waitFor(); await capture(p, width, "document-register-uploaded");
    await p.reload(); await p.getByRole("heading", { name: originalName, exact: true }).waitFor();

    const cancelDownload = h.pause("office.file.part", b => b.index === 1), initialDownloads = h.downloads.length;
    await button(p, "Download").click(); await cancelDownload.wait(); await button(p, /^Cancel download/).click();
    await responseAfter(p, "office.file.part", async () => cancelDownload.release()); await status(p).getByText("Download cancelled.", { exact: true }).waitFor();
    assert.equal(h.downloads.length, initialDownloads, "Cancel cannot save an incomplete original");
    const readGate = h.pause("office.file.part", b => b.index === 1), downloadEvent = p.waitForEvent("download");
    await button(p, "Download").click(); await readGate.wait();
    assert.match(await button(p, /^Cancel download/).textContent(), /[1-9]\d?%/); await capture(p, width, "document-download-progress");
    readGate.release(); const download = await downloadEvent, received = await downloadBytes(download);
    assert.equal(download.suggestedFilename(), originalName); assert.equal(received.length, original.length); assert.equal(digest(received), originalHash);
    await status(p).getByText("Document downloaded.", { exact: true }).waitFor(); await cleanBrowser(h);
    receipts.push({ width, scenario: "over-2-MiB upload and download; bounded authenticated parts; progress; cancellation; reload; exact SHA-256", passed: true,
      bytes: original.length, sha256: originalHash, parts: Math.ceil(original.length / chunkBytes) });

    await goMatter(p); await button(p, "Recovery copy").click(); await officeDialog(p).waitFor({ state: "visible" });
    await field(p, "passphrase").fill(recoveryPassphrase); await field(p, "confirmation").fill(recoveryPassphrase + " mismatch");
    await button(p, "Download encrypted copy").click(); await p.locator("#office-error").getByText("The recovery passphrases do not match.", { exact: true }).waitFor();
    assert.equal(count(h, "office.export"), 0); await field(p, "confirmation").fill(recoveryPassphrase);
    const cancelBackup = h.pause("office.file.part", b => b.index === 1), beforeCancel = h.downloads.length;
    await button(p, "Download encrypted copy").click(); await cancelBackup.wait(); await button(p, "Close").click();
    await responseAfter(p, "office.file.part", async () => cancelBackup.release()); await officeDialog(p).waitFor({ state: "hidden" });
    await status(p).getByText("Recovery copy cancelled.", { exact: true }).waitFor(); assert.equal(h.downloads.length, beforeCancel, "Cancelled recovery copy cannot create a partial archive");
    assert.equal(await p.locator('#office-fields input[type="password"]').evaluateAll(inputs => inputs.every(input => input.value === "")), true,
      "Closing a recovery form clears its passphrases from hidden DOM inputs");
    await button(p, "Recovery copy").click(); await officeDialog(p).waitFor({ state: "visible" });
    await field(p, "passphrase").fill(recoveryPassphrase); await field(p, "confirmation").fill(recoveryPassphrase);
    await capture(p, width, "encrypted-recovery-form"); const backupEvent = p.waitForEvent("download");
    await button(p, "Download encrypted copy").click(); const backup = await backupEvent, encrypted = await downloadBytes(backup);
    assert.match(backup.suggestedFilename(), /^calibugan-review-SYNTHETIC-QA-1-2026-12-08\.calibugan-backup$/);
    for (const privateValue of [recoveryPassphrase, password, ownerId, caseId, h.m.matter.title, h.m.matter.summary, "%PDF-1.7"])
      assert.equal(encrypted.includes(Buffer.from(privateValue)), false, "Downloaded archive contains no plaintext private records or credentials");
    const opened = await openRecoveryCopy({ blob: new Blob([encrypted]), passphrase: recoveryPassphrase });
    assert.deepEqual(opened.snapshot, snapshot(h.m)); assert.equal(opened.files.size, 1);
    assert.equal(digest(opened.files.get(h.m.files[0].id)), originalHash);
    assert.equal(opened.snapshot.releases[0].revoked_at, at, "Export preserves inert release history");
    await officeDialog(p).waitFor({ state: "hidden" });
    await status(p).getByText("Encrypted recovery copy downloaded. Keep its passphrase separately.", { exact: true }).waitFor();
    await cleanBrowser(h);
    receipts.push({ width, scenario: "encrypted recovery download; local passphrase; cancelled-copy isolation; authenticated metadata and original round trip", passed: true,
      files: opened.files.size, scope, releaseHistoryRetained: true, hostedImport: false });
  } catch (error) {
    await p.screenshot({ path: `${output}/completion-${engine}-${width}-failure-private-completion.png`, animations: "disabled" }).catch(() => {}); throw error;
  } finally { await h.close(); }
}

await mkdir(output, { recursive: true });
let stage = "startup", currentWidth;
try {
  for (const [width, height] of widths) {
    currentWidth = width;
    stage = "account access"; await accessScenarios(width, height);
    stage = "recovery password"; await passwordScenarios(width, height, "recovery");
    stage = "invitation password"; await passwordScenarios(width, height, "invitation");
    stage = "private practice completion"; await ownerScenarios(width, height);
  }
  assert.deepEqual(fixtureErrors, [], "Mock API contract assertions passed"); assert.deepEqual(browserErrors, [], "No uncaught browser exceptions");
  await writeFile(`${output}/completion-${engine}-acceptance.json`, JSON.stringify({ evidence, browser: engine, passed: true, receipts, browserErrors, fixtureErrors }, null, 2) + "\n");
  process.stdout.write(`Completion browser acceptance passed: ${engine}, ${receipts.length} synthetic scenario receipts.\n`);
} catch (error) {
  await writeFile(`${output}/completion-${engine}-acceptance.json`, JSON.stringify({ evidence, browser: engine, passed: false,
    stage, width: currentWidth, error: error.message, receipts, browserErrors, fixtureErrors }, null, 2) + "\n");
  throw error;
} finally { await browser.close(); }
