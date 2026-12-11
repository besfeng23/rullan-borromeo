// Synthetic browser acceptance with intercepted API responses. This exercises
// the actual UI and byte/recovery transport, not hosted Auth, RLS or a scanner.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { openRecoveryCopy, validateRecoverySnapshot } from "../preview/portal-backup.js";
const { chromium, webkit } = await import(process.env.CALIBUGAN_PLAYWRIGHT_MODULE || "playwright");

const engine = process.env.CALIBUGAN_QA_BROWSER || "chromium";
assert.ok(["chromium", "webkit"].includes(engine));
// A same-process loopback server keeps this fixture independent of host/container
// networking. An existing local build server can be selected explicitly.
let localServer;
let origin = process.env.CALIBUGAN_QA_ORIGIN;
if (!origin) {
  const root = fileURLToPath(new URL("../dist/", import.meta.url)).replace(/\/$/, "");
  const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
  localServer = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname), path = resolve(root, "." + pathname);
      if (!path.startsWith(root + sep)) throw Error("Invalid path");
      const body = await readFile(path); res.writeHead(200, { "Content-Type": mime[extname(path)] || "application/octet-stream", "Cache-Control": "no-store" }); res.end(body);
    } catch { res.writeHead(404); res.end("Not found"); }
  });
  await new Promise(resolve => localServer.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + localServer.address().port;
}
origin = new URL(origin).origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname), "Synthetic acceptance uses a loopback build only");
const output = process.env.CALIBUGAN_QA_OUTPUT || "screenshots/document-quarantine";
const browser = await ({ chromium, webkit }[engine]).launch({ headless: true, ...(engine === "chromium" ? { args: ["--no-sandbox"], ...(process.env.CALIBUGAN_CHROMIUM ? { executablePath: process.env.CALIBUGAN_CHROMIUM } : {}) } : {}) }).catch(error => { localServer?.close(); throw error; });
const evidence = "Synthetic records and intercepted API responses. Both human actors complete the reconciled authenticator challenge before document access. Provider verification is intercepted; no real client, hosted authentication, email, RLS, storage, scanner or deployment proof.";
const receipts = [], errors = [], captures = [];
const scope = "live", at = "2026-12-09T00:00:00.000Z", chunkBytes = 1048576;
const ownerId = "72000000-0000-4000-8000-000000000001", caseId = "72000000-0000-4000-8000-000000000002", clientId = "72000000-0000-4000-8000-000000000003", releaseId = "72000000-0000-4000-8000-000000000004";
const ownerEmail = "synthetic-owner@quarantine.invalid", clientEmail = "synthetic-client@quarantine.invalid", clientPassword = "Synthetic browser password 2026", passphrase = "Synthetic encrypted recovery phrase 2026";
const factorFor = actor => actor === "owner" ? "72000000-0000-4000-8000-000000000201" : "72000000-0000-4000-8000-000000000202";
const privateOperation = op => op.startsWith("office") || op.startsWith("invitation") || ["client", "document", "document.part", "author", "publish", "revoke"].includes(op);
const fileName = "synthetic-private-original.pdf", privateSummary = "PRIVATE_SYNTHETIC_NARRATIVE_NOT_RELEASED";
const original = Buffer.alloc(2 * chunkBytes + 57, 120); original.write("%PDF-1.7\nSynthetic transfer original; no real client data\n");
const hash = bytes => createHash("sha256").update(bytes).digest("hex"), originalHash = hash(original);
const visible = locator => locator.filter({ visible: true }).first();
const button = (page, name) => visible(page.getByRole("button", { name, exact: true }));
const field = (page, name) => visible(page.locator(`[name="${name}"]`));
const title = (page, name) => page.getByRole("heading", { level: 1, name, exact: true });
const status = page => page.locator("#portal-message");
const securityError = { error: "This document is awaiting a security check or is unavailable. Refresh the matter before trying again.", code: "DOCUMENT_SECURITY_PENDING" };

function model() {
  return { availability: "quarantined", files: [], uploads: new Map(), releases: [], calls: [],
    matter: { id: caseId, scope, owner_id: ownerId, recipient_id: clientId, file_ref: "SYNTHETIC-PILOT", title: "Synthetic pilot matter", category: "Synthetic acceptance", parties: "Fictional parties", summary: privateSummary, stage: "engaged", conflict_reason: "Synthetic conflict review", engagement_reason: "Synthetic approval", created_at: at, updated_at: at } };
}
function available(m) { return ["available", "clean_verified"].includes(m.availability); }
function office(m) {
  return { cases: [m.matter], work: [], entries: [], recipients: [{ id: clientId, name: "Synthetic Client" }], links: [], activity: [],
    files: m.files.map(f => ({ ...f, availability: m.availability, can_download: available(m), can_share: available(m) })), case_count: 1, work_count: 0, entry_count: 0,
    file_bytes: m.files.reduce((n, f) => n + f.bytes, 0), file_reserved_bytes: 0, file_limit: 104857600, file_max: 26214400, file_usage_scope: "account" };
}
function descriptor(m) { return { name: fileName, mime: "application/pdf", transfer: "chunks", size: original.length, sha256: originalHash, chunkSize: chunkBytes, parts: 3, availability: m.availability }; }
function snapshot(m) {
  return validateRecoverySnapshot({ schemaVersion: 1, kind: "calibugan-matter-recovery", exportedAt: at, scope, ownerId, case: m.matter,
    work: [], entries: [], events: [], googleRefs: [],
    files: m.files.map(f => ({ ...f, scope, owner_id: ownerId, sha256: originalHash, storage: "chunks" })),
    releases: m.releases.map(r => ({ id: r.id, scope, author_id: ownerId, recipient_id: clientId, kind: "document", matter_label: "Client-approved matter label", title: r.title, body: r.body,
      release_date: null, fee_centavos: null, document_text: null, approved_at: at, revoked_at: r.revoked_at, case_id: caseId, work_id: null, request_id: r.request_id, file_id: r.file_id })),
    releaseAudit: m.releases.flatMap(r => [{ id: "1", release_id: r.id, actor_id: ownerId, event: "release.approved", happened_at: at }, ...(r.revoked_at ? [{ id: "2", release_id: r.id, actor_id: ownerId, event: "release.revoked", happened_at: at }] : [])]),
    exclusions: ["authentication_and_permissions", "unfinished_uploads", "external_google_file_contents"],
    counts: { cases: 1, work: 0, entries: 0, events: 0, googleRefs: 0, files: m.files.length, releases: m.releases.length, releaseAudit: m.releases.reduce((n, r) => n + (r.revoked_at ? 2 : 1), 0), fileBytes: original.length * m.files.length } });
}
async function harness(m, actor, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000, acceptDownloads: true, serviceWorkers: "block" });
  const h = { context, signedIn: false, aal: "aal1", currentTotp: true, downloads: [], denied: [], mfaDenied: [], outside: [] };
  const accountState = () => !h.signedIn ? { state: "signed_out" } : h.aal !== "aal2" || !h.currentTotp ? {
    state: "mfa_required", account: { email: actor === "owner" ? ownerEmail : clientEmail }, mfa: { stage: h.currentTotp ? "challenge" : "enroll", factors: h.currentTotp ? [{ id: factorFor(actor), friendlyName: "Synthetic authenticator" }] : [] },
  } : { state: "ready", account: { email: actor === "owner" ? ownerEmail : clientEmail, name: actor === "owner" ? "Synthetic Attorney" : "Synthetic Client" }, memberships: [{ scope, role: actor === "owner" ? "attorney" : "client", name: actor === "owner" ? "Synthetic Attorney" : "Synthetic Client", client_access: false }] };
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) { h.outside.push(url.origin); await route.abort(); return; }
    if (url.pathname !== "/api/client-portal") { if (url.pathname.startsWith("/api/")) { errors.push("Unexpected API path"); await route.abort(); } else await route.continue(); return; }
    try {
      const b = req.postDataJSON(); assert.equal(req.method(), "POST"); assert.equal(req.headers().authorization, undefined);
      assert.equal(JSON.stringify(b).includes(passphrase), false, "Recovery phrase remains local");
      m.calls.push({ actor, op: b.op });
      const reply = (data, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
      if (b.op === "state") return reply(accountState());
      if (b.op === "auth.flow") return reply({ state: "idle", flow: null, email: "", emailReady: false });
      if (b.op === "auth.password") { assert.equal(b.email, actor === "owner" ? ownerEmail : clientEmail); assert.equal(b.password, clientPassword); h.signedIn = true; h.aal = "aal1"; return reply(accountState()); }
      if (["auth.logout", "auth.mfa.cancel"].includes(b.op)) { h.signedIn = false; h.aal = "aal1"; return reply({ state: "signed_out" }); }
      if (!h.signedIn) return reply({ error: "Synthetic fixture: sign in required." }, 401);
      if (b.op === "auth.mfa.verify") {
        if (!h.currentTotp || b.factorId !== factorFor(actor) || b.code !== "012345") return reply({ error: "That code did not match. Use the current six-digit code.", code: "MFA_VERIFICATION_FAILED" }, 400);
        h.aal = "aal2"; return reply({ state: "signed_in" });
      }
      if (h.aal !== "aal2" || !h.currentTotp) { h.mfaDenied.push(b.op); return reply({ error: "Verify your authenticator before opening practice records.", code: "MFA_REQUIRED" }, 403); }
      if (actor !== "owner" && (b.op.startsWith("office") || b.op.startsWith("invitation") || ["author", "publish", "revoke"].includes(b.op))) { h.denied.push(b.op); return reply({ error: "Synthetic fixture: attorney access required." }, 403); }
      assert.equal(b.scope, scope);
      switch (b.op) {
        case "office": case "office.detail": return reply({ result: office(m) });
        case "matter.access": return reply({result:[]});
        case "office.workflow": return reply({result:{steps:[]}});
        case "invitation.list": return reply({ result: [] });
        case "author": return reply({ result: { recipients: office(m).recipients, releases: m.releases.map(r => ({ ...r, kind: "document", matterLabel: "Client-approved matter label", approved_at: at })) } });
        case "client": return reply({ result: m.releases.filter(r => !r.revoked_at).map(r => ({ id: r.id, kind: "document", title: r.title, body: r.body, matterLabel: "Client-approved matter label", created_at: at, availability: m.availability, can_download: available(m) })) });
        case "office.upload.begin": {
          assert.equal(b.caseId, caseId); assert.equal(b.name, fileName); assert.equal(b.size, original.length); assert.equal(b.sha256, originalHash);
          const upload = m.uploads.get(b.id) || { parts: new Map(), state: "uploading" }; m.uploads.set(b.id, upload);
          return reply({ result: { id: b.id, state: upload.state, size: original.length, chunkSize: chunkBytes, received: [...upload.parts.keys()], ...(upload.state === "complete" ? { availability: m.availability } : {}) } });
        }
        case "office.upload.part": {
          assert.ok(Buffer.byteLength(req.postData()) < 1500000); const upload = m.uploads.get(b.id); assert.ok(upload);
          const part = Buffer.from(b.base64, "base64"); assert.deepEqual(part, original.subarray(b.index * chunkBytes, (b.index + 1) * chunkBytes)); upload.parts.set(b.index, part);
          return reply({ result: { id: b.id, index: b.index, received: true } });
        }
        case "office.upload.complete": {
          const upload = m.uploads.get(b.id); assert.ok(upload); assert.equal(hash(Buffer.concat([...upload.parts].sort(([a], [z]) => a - z).map(([, part]) => part))), originalHash);
          upload.state = "complete"; m.availability = "quarantined";
          if (!m.files.length) m.files.push({ id: b.id, case_id: caseId, name: fileName, mime: "application/pdf", bytes: original.length, created_at: at });
          return reply({ result: { id: b.id, state: "complete", availability: m.availability } });
        }
        case "publish":
          if (!available(m)) return reply(securityError, 409);
          assert.equal(b.confirmed, true); assert.equal(b.recipient, clientId); assert.equal(b.caseId, caseId); assert.equal(b.fileId, m.files[0].id);
          m.releases.push({ id: releaseId, file_id: b.fileId, title: b.title, body: b.body, request_id: b.requestId, revoked_at: null }); return reply({ result: { id: releaseId } });
        case "revoke": assert.equal(b.confirmed, true); assert.equal(b.id, releaseId); m.releases[0].revoked_at = at; return reply({ ok: true });
        case "office.export": if (!available(m)) return reply(securityError, 409); assert.equal(b.id, caseId); return reply({ result: snapshot(m) });
        case "document": case "document.part": {
          const released = m.releases.find(r => r.id === b.id && !r.revoked_at);
          if (actor !== "client" || !released) return reply({ error: "This released document is no longer available." }, 403);
          if (!available(m)) return reply(securityError, 409);
          if (b.op === "document") return reply({ result: descriptor(m) });
          const part = original.subarray(b.index * chunkBytes, (b.index + 1) * chunkBytes); return reply({ result: { index: b.index, bytes: part.length, sha256: hash(part), base64: part.toString("base64") } });
        }
        case "office.file": case "office.file.part": {
          assert.equal(b.id, m.files[0].id); if (!available(m)) return reply(securityError, 409);
          if (b.op === "office.file") return reply({ result: descriptor(m) });
          const part = original.subarray(b.index * chunkBytes, (b.index + 1) * chunkBytes); return reply({ result: { index: b.index, bytes: part.length, sha256: hash(part), base64: part.toString("base64") } });
        }
        default: throw Error("Unexpected synthetic operation: " + b.op);
      }
    } catch (error) { errors.push(error.message); await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Synthetic fixture failed." }) }).catch(() => {}); }
  });
  h.page = await context.newPage(); h.page.setDefaultTimeout(15000); h.page.on("pageerror", e => errors.push(e.message)); h.page.on("download", d => h.downloads.push(d));
  return h;
}
async function capture(page, width, name) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const box = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  if (box.scroll > box.width + 1) {
    const overflow = await page.evaluate(() => ({ scrollX: window.scrollX, elements: [...document.querySelectorAll("body *")].map(el => ({ tag: el.tagName, id: el.id, class: el.className, text: el.textContent.slice(0, 100), width: el.getBoundingClientRect().width, right: el.getBoundingClientRect().right, left: el.getBoundingClientRect().left, client: el.clientWidth, scroll: el.scrollWidth })).filter(el => el.width > 0 && (el.right > document.documentElement.clientWidth + 1 || el.left < -1 || el.scroll > el.client + 1)).slice(-12) }));
    assert.fail(name + " overflows at " + width + "px: " + JSON.stringify({ ...box, overflow }));
  }
  const path = `${output}/document-quarantine-${engine}-${width}-${name}.png`;
  await page.screenshot({ path, animations: "disabled", fullPage: true }); captures.push(path);
}
async function downloadBytes(download) { const stream = await download.createReadStream(); assert.ok(stream); const pieces = []; for await (const part of stream) pieces.push(part); return Buffer.concat(pieces); }
async function direct(page, body) { return page.evaluate(async body => { const r = await fetch("/api/client-portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; }, body); }
async function signInWithMfa(h, m, actor, width) {
  const page = h.page;
  await field(page, "email").fill(actor === "owner" ? ownerEmail : clientEmail); await field(page, "password").fill(clientPassword); await button(page, "Sign in").click();
  await title(page, "Verify your sign-in").waitFor();
  assert.equal(h.aal, "aal1"); assert.equal(await page.locator('[data-portal-access="private"]').count(), 0);
  assert.equal(m.calls.some(call => call.actor === actor && privateOperation(call.op)), false, "The UI must not request private records before MFA");
  await capture(page, width, (actor === "owner" ? "attorney" : "client") + "-authenticator-challenge");
  const denied = await direct(page, { op: actor === "owner" ? "office" : "client", scope });
  assert.equal(denied.status, 403); assert.equal(denied.body.code, "MFA_REQUIRED");
  await page.locator("#mfa-code").fill("012345"); await button(page, "Verify and continue").click();
  await page.locator('[data-portal-access="private"]').waitFor(); assert.equal(h.aal, "aal2"); assert.equal(h.currentTotp, true);
  assert.equal(await page.locator("#mfa-code").count(), 0);
}
async function recoveryForm(page) {
  await button(page, "Recovery copy").click(); await field(page, "passphrase").fill(passphrase); await field(page, "confirmation").fill(passphrase);
}

await mkdir(output, { recursive: true });
let currentWidth, currentStep = "startup";
try {
  for (const [width, height] of [[320, 740], [390, 844], [1440, 1000]]) {
    currentWidth = width;
    const m = model(), owner = await harness(m, "owner", width, height), client = await harness(m, "client", width, height), p = owner.page, c = client.page;
    try {
      currentStep = "attorney sign-in and required authenticator";
      await p.goto(origin + "/portal.html#matter/" + caseId); await signInWithMfa(owner, m, "owner", width); await title(p, m.matter.title).waitFor();
      currentStep = "upload and quarantine";
      await button(p, "Upload document").click(); await field(p, "file").setInputFiles({ name: fileName, mimeType: "application/pdf", buffer: original });
      await button(p, "Save document").click(); await p.locator("#office-dialog").waitFor({ state: "hidden" });
      await status(p).getByText(/Document saved\. Security check pending/).waitFor();
      assert.equal(await button(p, "Download").isDisabled(), true); assert.equal(m.files.length, 1);
      await capture(p, width, "pending-private-original");

      currentStep = "pending complete recovery rejection";
      await recoveryForm(p); await button(p, "Download encrypted copy").click();
      await p.locator("#office-error").getByText(/No partial copy was created/).waitFor(); assert.equal(owner.downloads.length, 0);
      await capture(p, width, "pending-recovery"); await button(p, "Close").click();

      currentStep = "pending release gate";
      await p.goto(origin + "/portal.html#manage"); await title(p, "Client releases").waitFor();
      await field(p, "caseId").selectOption(caseId); await field(p, "kind").selectOption("file");
      assert.equal(await field(p, "fileId").locator(`option[value="${m.files[0].id}"]`).evaluate(option => option.disabled), true);
      assert.match(await field(p, "fileId").textContent(), /Security check pending/); await capture(p, width, "pending-release-choice");
      assert.equal((await direct(p, { op: "publish", scope, caseId, fileId: m.files[0].id, recipient: clientId, confirmed: true })).status, 409);
      assert.equal(m.releases.length, 0);

      currentStep = "synthetic clean event and explicit release";
      // This is an intercepted fixture transition, never scanner evidence.
      m.availability = "clean_verified"; await button(p, "Refresh records").click(); await field(p, "caseId").selectOption(caseId); await field(p, "kind").selectOption("file");
      assert.equal(await field(p, "fileId").locator(`option[value="${m.files[0].id}"]`).evaluate(option => option.disabled), false);
      await field(p, "fileId").selectOption(m.files[0].id); await field(p, "title").fill("Your approved synthetic document"); await field(p, "body").fill("A specific approved synthetic copy for this recipient.");
      await field(p, "confirmed").check(); await button(p, "Publish approved release").click(); await status(p).getByText("Release published and saved.", { exact: true }).waitFor();
      assert.equal(m.releases.length, 1);

      currentStep = "client-only sign-in, required authenticator and exact original download";
      await c.goto(origin + "/portal.html#client"); await signInWithMfa(client, m, "client", width);
      await title(c, "Your matter updates").waitFor(); await button(c, "Download document").waitFor();
      const text = await c.locator("body").innerText(); assert.equal(text.includes(privateSummary), false); assert.equal(text.includes(m.matter.title), false);
      assert.equal(await c.locator("#practice-office-group").isVisible(), false);
      for (const op of ["office", "office.detail", "office.export", "office.upload.begin", "office.file", "author", "publish", "revoke"]) assert.equal((await direct(c, { op, scope, id: caseId })).status, 403);
      const clientDownload = c.waitForEvent("download"); await button(c, "Download document").click(); const received = await downloadBytes(await clientDownload);
      assert.equal(hash(received), originalHash); assert.equal(received.length, original.length); await status(c).getByText("Document downloaded.", { exact: true }).waitFor();
      await capture(c, width, "client-only-approved-copy");

      currentStep = "released original requires a new security check";
      m.availability = "scan_expired"; await button(c, "Download document").click(); await status(c).getByText(securityError.error, { exact: true }).waitFor();
      assert.equal(client.downloads.length, 1); await button(c, "Refresh records").click();
      await c.getByText(/Security recheck needed/).waitFor(); assert.equal(await button(c, "Download document").isDisabled(), true);
      await c.getByRole("heading", { name: "Your approved synthetic document", exact: true }).waitFor(); await capture(c, width, "client-security-recheck");
      m.availability = "clean_verified"; await button(c, "Refresh records").click(); await button(c, "Download document").waitFor(); assert.equal(await button(c, "Download document").isDisabled(), false);

      currentStep = "revocation rejects stale client download";
      p.once("dialog", d => d.accept()); await button(p, "Revoke").click(); await status(p).getByText("Release revoked.", { exact: true }).waitFor();
      await button(c, "Download document").click(); await status(c).getByText("This released document is no longer available.", { exact: true }).waitFor();
      assert.equal(client.downloads.length, 1); await button(c, "Refresh records").click(); await c.getByRole("heading", { name: "No updates shared yet.", exact: true }).waitFor();
      assert.equal(await c.getByRole("button", { name: "Download document", exact: true }).count(), 0); await capture(c, width, "client-revocation");

      currentStep = "complete encrypted recovery with inert release history";
      await p.goto(origin + "/portal.html#matter/" + caseId); await title(p, m.matter.title).waitFor(); assert.equal(await button(p, "Download").isDisabled(), false);
      await recoveryForm(p); const backupDownload = p.waitForEvent("download"); await button(p, "Download encrypted copy").click(); const encrypted = await downloadBytes(await backupDownload);
      assert.equal(encrypted.includes(Buffer.from(passphrase)), false); assert.equal(encrypted.includes(Buffer.from(privateSummary)), false);
      const restored = await openRecoveryCopy({ blob: new Blob([encrypted]), passphrase }); assert.deepEqual(restored.snapshot, snapshot(m)); assert.equal(hash(restored.files.get(m.files[0].id)), originalHash); assert.equal(restored.snapshot.releases[0].revoked_at, at);
      await status(p).getByText("Encrypted recovery copy downloaded. Keep its passphrase separately.", { exact: true }).waitFor(); await capture(p, width, "complete-recovery");
      for (const h of [owner, client]) { assert.deepEqual(h.outside, []); assert.deepEqual(await h.page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage) })), { local: [], session: [] }); }
      assert.equal(client.denied.length, 8); assert.equal(owner.mfaDenied.length, 1); assert.equal(client.mfaDenied.length, 1); assert.deepEqual(errors, []);
      receipts.push({ width, passed: true, actorRoles: ["attorney", "client"], humanAal: "aal2", attorneyMfaCompleted: true, clientMfaCompleted: true, aal1PrivateRequestsDenied: true, clientHasAuthorRole: false, originalBytes: original.length, sha256: originalHash, oneMiBParts: 3, pendingDownloadDisabled: true, pendingReleaseDisabled: true, pendingRecoveryNoArchive: true, explicitRelease: true, exactClientDownload: true, expiredClientDownloadDisabled: true, staleClientRevocationDenied: true, completeRecovery: true, hostedEvidence: false });
    } catch (error) { await p.screenshot({ path: `${output}/document-quarantine-${engine}-${width}-failure.png`, fullPage: true }).catch(() => {}); throw error; }
    finally { await owner.context.close(); await client.context.close(); }
  }
  const report = { passed: true, observedAt: new Date().toISOString(), engine, evidence, receipts, captures, errors };
  await writeFile(`${output}/document-quarantine-ui-browser-report.json`, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ passed: true, engine, widths: receipts.map(r => r.width), evidence, report: `${output}/document-quarantine-ui-browser-report.json` }, null, 2));
} catch (error) {
  await writeFile(`${output}/document-quarantine-ui-browser-report.json`, JSON.stringify({ passed: false, engine, evidence, width: currentWidth, step: currentStep, error: error.message, receipts, errors }, null, 2) + "\n");
  throw error;
} finally { await browser.close(); if (localServer) await new Promise(resolve => localServer.close(resolve)); }
