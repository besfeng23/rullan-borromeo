import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createPortalOnboarding, onboardingOperations } from "../app/portal-onboarding.mjs";
import { Problem, digest, unseal } from "../app/common.mjs";

const cfg = { origin: "https://rullan-borromeo.vercel.app", authUrl: "https://example.supabase.co",
  authKey: "synthetic-publishable-key", encryption: Buffer.alloc(32, 7), emailReady: true };
const flowName = "__Host-calibugan-auth-flow", proofName = "__Host-calibugan-auth-proof";
const id = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa", caseId = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const requestId = "cccccccc-cccc-4ccc-cccc-cccccccccccc", code = "dddddddd-dddd-4ddd-dddd-dddddddddddd";
const token = "A".repeat(43), address = "recipient@example.test", secret = "Synthetic-pass-42!";
const strongIdentity = { aal: "aal2", factors: [{ id: caseId, factor_type: "totp", status: "verified", friendly_name: "Existing authenticator" }] };
const cookieHeader = cookies => cookies.filter(x => !x.includes("Max-Age=0")).map(x => x.split(";")[0]).join("; ");
const req = (cookies = []) => new Request(cfg.origin + "/api/client-portal", { headers: { cookie: cookieHeader(cookies) } });
const opened = (cookies, name, configuration = cfg) => {
  const raw = cookies.find(x => x.startsWith(name + "=")).split(";")[0].slice(name.length + 1);
  return unseal(configuration.encryption, raw, name + ":" + configuration.origin);
};
const ok = data => ({ ok: true, status: 200, data });

function fixture(options = {}) {
  const calls = [], used = new Set(), tickets = new Map();
  let profile = "Original display", exchangeUsed = false, currentTime = Date.now();
  const identity = access => ({ actor: id, email: options.identityEmail || address, verified: true, access, displayName: profile,
    aal: access === "proof-access-aal2" ? "aal2" : options.aal || "aal1", factors: options.factors || [], sessionId: requestId });
  const auth = {
    async identify(request) {
      calls.push({ type: "identify" });
      if (!request.headers.get("cookie")?.includes("__Host-calibugan-portal=")) throw new Problem(401, "Sign in.");
      return identity("password-access");
    },
    async verifyAccess(access) {
      calls.push({ type: "verifyAccess" });
      if (!["proof-access", "proof-access-aal2", "password-access"].includes(access)) throw new Problem(401, "Invalid access.");
      return identity(access);
    },
    async verifyProofMfa(access, body) {
      calls.push({ type: "proofMfa", access, factorId: body.factorId });
      if (options.proofMfaFails || body.code !== "123456") throw Object.assign(new Problem(400, "Invalid code."), { publicCode: "MFA_VERIFICATION_FAILED" });
      return { access: "proof-access-aal2", user: identity("proof-access-aal2") };
    },
    async action(request, op, b) {
      calls.push({ type: "signIn", op, email: b.email });
      if (options.signInFails || !b.password) throw new Problem(401, "Sign in failed.");
      return { cookie: "__Host-calibugan-portal=normal-password-session; Path=/; HttpOnly; Secure; SameSite=Lax" };
    },
  };
  const provider = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    const name = url.includes("/rpc/") ? url.split("calibugan_portal_")[1] : null;
    calls.push({ type: name || "provider", url, method: init.method, body, headers: init.headers });
    if (name === "enrolled") return ok(options.enrolled !== false);
    if (name === "invitation_check") return options.inviteMissing ? { ok: false, status: 403, data: { code: "42501" } } : ok({ scope: "live", expiresAt: "synthetic-expiry" });
    if (name === "invitation_create") return ok({ id: caseId, email: body.address, scope: body.s, expiresAt: "synthetic-expiry", state: "pending" });
    if (name === "invitation_list") return ok([]);
    if (name === "invitation_revoke") return ok(true);
    if (name === "invitation_accept") return ok({ scope: "live", state: "accepted" });
    if (name === "finish_begin") {
      if (options.proofDenied) return { ok: false, status: 403, data: { code: "42501" } };
      tickets.set(body.v, body.k); return ok(true);
    }
    if (name === "finish_claim") {
      if (options.claimDenied || !tickets.has(body.v) || used.has(body.v)) return { ok: false, status: 403, data: { code: "42501" } };
      used.add(body.v); return ok(true);
    }
    if (url.includes("token?grant_type=pkce")) {
      if (exchangeUsed) return { ok: false, status: 400, data: { error: "synthetic provider detail" } };
      exchangeUsed = true; return ok({ access_token: "proof-access", refresh_token: "must-never-be-retained", expires_in: 3600 });
    }
    if (url.includes("/otp?") || url.includes("/recover?")) return options.emailFails ?
      { ok: false, status: 429, data: { message: "provider secret detail" } } : ok({});
    if (url.endsWith("/user") && init.method === "PUT") {
      if (body.password && options.factors?.some(f => f.status === "verified") && init.headers.Authorization !== "Bearer proof-access-aal2")
        return { ok: false, status: 401, data: { error_code: "insufficient_aal" } };
      if (options.updateThrows) throw new Error("provider secret detail");
      if (options.updateFails) return { ok: false, status: 422, data: { message: "provider secret detail" } };
      if (body.data) profile = body.data.display_name;
      return ok({ id });
    }
    throw new Error("Unexpected test request");
  };
  const service = createPortalOnboarding({ ...cfg, ...options.cfg }, { auth, provider, now: () => currentTime });
  return { service, calls, used, tickets, advance: ms => { currentTime += ms; } };
}
async function prepared(f, kind = "recovery") {
  const start = await f.service.api(req(), { op: kind === "recovery" ? "auth.recovery.request" : "invitation.start",
    email: address, token, consent: true });
  const proof = await f.service.api(req(start.cookie), { op: "auth.callback", code });
  return { start, proof };
}

test("email readiness is explicit and cannot be enabled by request data", async () => {
  const f = fixture({ cfg: { emailReady: false } });
  assert.deepEqual(await f.service.api(req(), { op: "auth.flow", emailReady: true }), { state: "idle", flow: null, email: "", emailReady: false });
  for (const op of ["invitation.start", "auth.recovery.request"]) await assert.rejects(
    f.service.api(req(), { op, email: address, token, consent: true, emailReady: true }), e => e.status === 503 && e.publicCode === "EMAIL_NOT_READY");
  assert.equal(f.calls.length, 0);
  assert.ok(onboardingOperations.has("invitation.signin"));
});

test("email proof uses PKCE, a fixed return URL and protected origin-bound cookies", async () => {
  const f = fixture();
  const started = await f.service.api(req(), { op: "invitation.start", email: address.toUpperCase(), token, consent: true,
    redirect: "https://attacker.example/", role: "attorney", captchaToken: "synthetic-challenge" });
  assert.equal(started.state, "email_requested");
  const flow = opened(started.cookie, flowName);
  assert.equal(flow.invitation, digest(token));
  assert.equal(flow.email, address);
  const emailCall = f.calls.find(x => x.url?.includes("/otp?"));
  assert.equal(new URL(emailCall.url).searchParams.get("redirect_to"), cfg.origin + "/portal.html");
  assert.equal(emailCall.body.code_challenge, createHash("sha256").update(flow.verifier).digest("base64url"));
  assert.deepEqual(Object.keys(emailCall.body).sort(), ["code_challenge", "code_challenge_method", "create_user", "email", "gotrue_meta_security"]);
  assert.equal(emailCall.body.create_user, true);
  assert.equal(emailCall.body.gotrue_meta_security.captcha_token, "synthetic-challenge");
  assert.ok(started.cookie[0].includes("HttpOnly; Secure; SameSite=Lax"));
  assert.ok(!started.cookie[0].includes("Domain="));
  const safe = await f.service.api(req(started.cookie), { op: "auth.flow" });
  assert.deepEqual(safe, { state: "email_requested", flow: "invitation", email: address, emailReady: true, returnTo: "client" });
  assert.equal(JSON.stringify(safe).includes(flow.verifier), false);
  assert.equal(JSON.stringify(safe).includes(token), false);
  const otherOrigin = fixture({ cfg: { origin: "https://another.example" } });
  assert.equal((await otherOrigin.service.api(req(started.cookie), { op: "auth.flow" })).state, "idle");
  f.advance(1800001);
  await assert.rejects(f.service.api(req(started.cookie), { op: "auth.callback", code }), e => e.status === 401);
});

test("callback issues only a bounded password proof and exchanges each provider code once", async () => {
  const f = fixture();
  const { start, proof } = await prepared(f);
  assert.equal(proof.state, "set_password");
  assert.equal(proof.flow, "recovery");
  assert.equal(proof.email, address);
  assert.ok(proof.cookie.filter(x => x.startsWith("__Host-calibugan-portal=")).every(x => x.includes("Max-Age=0")), "Email callback clears ordinary access rather than issuing a portal session");
  const protectedProof = opened(proof.cookie, proofName);
  assert.equal(protectedProof.actor, id);
  assert.equal(protectedProof.access, "proof-access");
  assert.equal("refresh_token" in protectedProof, false);
  assert.ok(f.tickets.has(digest(protectedProof.nonce)));
  assert.equal(f.calls.some(x => x.type === "signIn"), false);
  await assert.rejects(f.service.api(req(start.cookie), { op: "auth.callback", code }), e => e.status === 401);
  const safe = await f.service.api(req(proof.cookie), { op: "auth.flow" });
  assert.deepEqual(safe, { state: "set_password", flow: "recovery", email: address, emailReady: true, returnTo: "client" });
  f.advance(600001);
  assert.equal((await f.service.api(req(proof.cookie), { op: "auth.flow" })).state, "idle");
});

test("callback rejects email mismatch and missing current database proof authority", async () => {
  const wrong = fixture({ identityEmail: "different@example.test" });
  const started = await wrong.service.api(req(), { op: "auth.recovery.request", email: address });
  await assert.rejects(wrong.service.api(req(started.cookie), { op: "auth.callback", code }), e => e.status === 401);
  assert.equal(wrong.calls.some(x => x.type === "finish_begin"), false);
  const denied = fixture({ proofDenied: true });
  const email = await denied.service.api(req(), { op: "auth.recovery.request", email: address });
  await assert.rejects(denied.service.api(req(email.cookie), { op: "auth.callback", code }), e => e.status === 403);
});

test("recovery consumes its proof before password mutation then uses normal password sign-in", async () => {
  const f = fixture(), { proof } = await prepared(f);
  const done = await f.service.api(req(proof.cookie), { op: "auth.recovery.finish", password: secret, role: "attorney", email: "ignored@example.test" });
  assert.equal(done.state, "mfa_required");
  assert.deepEqual(done.account, { email: address });
  assert.equal(done.mfa.stage, "enroll");
  assert.ok(done.cookie.some(x => x.startsWith("__Host-calibugan-portal=")));
  assert.equal(done.cookie.filter(x => x.includes("Max-Age=0")).length, 2);
  const claimAt = f.calls.findIndex(x => x.type === "finish_claim"), updateAt = f.calls.findIndex(x => x.method === "PUT"), signinAt = f.calls.findIndex(x => x.type === "signIn");
  assert.ok(claimAt < updateAt && updateAt < signinAt);
  assert.deepEqual(f.calls[updateAt].body, { password: secret });
  const updates = f.calls.filter(x => x.method === "PUT").length;
  await assert.rejects(f.service.api(req(proof.cookie), { op: "auth.recovery.finish", password: "Another-Synthetic-42!" }), e => e.status === 403);
  assert.equal(f.calls.filter(x => x.method === "PUT").length, updates);
});

test("password validation and failed/revoked proof cannot reach the credential endpoint", async () => {
  const f = fixture({ claimDenied: true }), { proof } = await prepared(f);
  for (const password of ["too short", "x".repeat(73)]) await assert.rejects(
    f.service.api(req(proof.cookie), { op: "auth.recovery.finish", password }), e => e.status === 400);
  await assert.rejects(f.service.api(req(proof.cookie), { op: "invitation.finish", password: secret, displayName: "Fictional Person", consent: true }), e => e.status === 401);
  await assert.rejects(f.service.api(req(proof.cookie), { op: "auth.recovery.finish", password: secret }), e => e.status === 403);
  assert.equal(f.calls.some(x => x.method === "PUT"), false);
});

test("uncertain credential outcomes require a fresh flow and never emit provider diagnostics", async () => {
  for (const options of [{ updateThrows: true }, { updateFails: true }, { signInFails: true }]) {
    const f = fixture(options), { proof } = await prepared(f);
    await assert.rejects(f.service.api(req(proof.cookie), { op: "auth.recovery.finish", password: secret }), e =>
      e.status === 503 && e.publicCode === (options.signInFails ? "PASSWORD_SIGNIN_REQUIRED" : "PASSWORD_UPDATE_UNCERTAIN") && !e.message.includes("provider secret"));
    assert.equal(f.used.size, 1);
    const updates = f.calls.filter(x => x.method === "PUT").length;
    await assert.rejects(f.service.api(req(proof.cookie), { op: "auth.recovery.finish", password: secret }), e => e.status === 403);
    assert.equal(f.calls.filter(x => x.method === "PUT").length, updates);
  }
});

test("verified invitation creates no app session before password sign-in and atomic acceptance", async () => {
  const f = fixture(), { proof } = await prepared(f, "invitation");
  const done = await f.service.api(req(proof.cookie), { op: "invitation.finish", password: secret, displayName: " Fictional Client ", consent: true });
  assert.equal(done.scope, "live");
  assert.equal(done.state, "mfa_required");
  assert.equal(done.mfa.stage, "enroll");
  const update = f.calls.find(x => x.method === "PUT");
  assert.deepEqual(update.body, { password: secret, data: { display_name: "Fictional Client" } });
  const acceptance = f.calls.find(x => x.type === "invitation_accept");
  assert.deepEqual(acceptance.body, { v: digest(token), display: "Fictional Client", consent: true });
  assert.equal(acceptance.headers.Authorization, "Bearer password-access");
});

test("existing invited accounts use ordinary password sign-in even when email sending is disabled", async () => {
  const f = fixture({ cfg: { emailReady: false } });
  const done = await f.service.api(req(), { op: "invitation.signin", token, email: address, password: "existing-password", displayName: "Fictional Client", consent: true });
  assert.equal(done.state, "mfa_required");
  assert.equal(done.scope, "live");
  assert.equal(f.calls.some(x => x.url?.includes("/otp?")), false);
  const denied = fixture({ inviteMissing: true });
  await assert.rejects(denied.service.api(req(), { op: "invitation.signin", token, email: address, password: secret, displayName: "Client", consent: true }), e => e.status === 403);
  assert.equal(denied.calls.some(x => x.type === "signIn"), false);
});

test("invitation creation is retry-safe, stores only a verifier and ignores caller-selected authority", async () => {
  const f = fixture(strongIdentity), request = req(["__Host-calibugan-portal=synthetic"]);
  const body = { op: "invitation.create", scope: "live", caseId, email: address, requestId, confirmed: true, role: "attorney", issuer: "ignored" };
  const first = (await f.service.api(request, body)).result, second = (await f.service.api(request, body)).result;
  assert.equal(first.url, second.url);
  const url = new URL(first.url), raw = url.hash.slice("#activate/".length);
  assert.equal(url.origin, cfg.origin);
  assert.match(raw, /^[A-Za-z0-9_-]{43}$/);
  const write = f.calls.find(x => x.type === "invitation_create");
  assert.equal(write.body.v, digest(raw));
  assert.deepEqual(Object.keys(write.body).sort(), ["address", "confirmed", "matter", "request", "s", "v"]);
  assert.equal(JSON.stringify(write.body).includes(raw), false);
  await assert.rejects(f.service.api(request, { ...body, confirmed: false }), e => e.status === 400);
});

test("profile save changes only own display metadata with provider readback", async () => {
  const f = fixture(strongIdentity), request = req(["__Host-calibugan-portal=synthetic"]);
  const result = await f.service.api(request, { op: "profile.save", displayName: "  Fictional New Name  ", email: "ignored@example.test", role: "attorney", scope: "live" });
  assert.deepEqual(result, { ok: true, account: { email: address, displayName: "Fictional New Name" } });
  assert.deepEqual(f.calls.find(x => x.method === "PUT").body, { data: { display_name: "Fictional New Name" } });
  await assert.rejects(f.service.api(request, { op: "profile.save", displayName: "Name\u0000control" }), e => e.status === 400);
  const unapproved = fixture({ enrolled: false });
  await assert.rejects(unapproved.service.api(request, { op: "profile.save", displayName: "Fictional" }), e => e.status === 403);
  assert.equal(unapproved.calls.some(x => x.method === "PUT"), false);
});

test("AAL1 bootstrap cannot manage invitations or change account metadata", async () => {
  const request = req(["__Host-calibugan-portal=synthetic"]);
  for (const options of [{}, { aal: "aal1", factors: strongIdentity.factors }, { aal: "aal2", factors: [] }]) {
    const f = fixture(options);
    for (const op of ["profile.save", "invitation.create", "invitation.list", "invitation.revoke"]) await assert.rejects(
      f.service.api(request, { op, scope: "live", caseId, requestId, id, displayName: "Ignored", email: address, confirmed: true,
        aal: "aal2", factors: strongIdentity.factors }), e => e.status === 403 && e.publicCode === "MFA_REQUIRED");
    assert.ok(f.calls.every(x => ["identify", "enrolled"].includes(x.type)));
  }
});

test("password recovery and invitation sign-in preserve existing factors and require their challenge", async () => {
  const f = fixture({ factors: strongIdentity.factors }), { proof } = await prepared(f);
  assert.equal(proof.state, "mfa_required");
  const elevated = await f.service.api(req(proof.cookie), { op: "auth.proof.mfa.verify", factorId: caseId, code: "123456" });
  const recovery = await f.service.api(req(elevated.cookie), { op: "auth.recovery.finish", password: secret });
  assert.equal(recovery.state, "mfa_required");
  assert.equal(recovery.mfa.stage, "challenge");
  assert.equal(recovery.mfa.factors[0].id, caseId);
  assert.equal(recovery.memberships, undefined);
  const invited = fixture({ factors: strongIdentity.factors });
  const invitation = await invited.service.api(req(), { op: "invitation.signin", token, email: address, password: secret,
    displayName: "Fictional Client", consent: true });
  assert.equal(invitation.state, "mfa_required");
  assert.equal(invitation.mfa.stage, "challenge");
  assert.equal(invitation.returnTo, "client");
  assert.equal(invitation.memberships, undefined);
  assert.ok([...f.calls, ...invited.calls].every(x => x.method !== "DELETE" && !x.url?.includes("/factors")));
});

test("isolated recovery and invitation proofs require their own MFA before consuming the password ticket", async () => {
  for (const kind of ["recovery", "invitation"]) {
    const f = fixture({ factors: strongIdentity.factors }), { proof } = await prepared(f, kind);
    assert.equal(proof.state, "mfa_required");
    assert.equal(proof.flow, kind);
    assert.equal(proof.mfa.stage, "challenge");
    assert.deepEqual(proof.account, { email: address });
    assert.equal(proof.memberships, undefined);
    const original = opened(proof.cookie, proofName);
    const body = { op: kind === "recovery" ? "auth.recovery.finish" : "invitation.finish", password: secret, displayName: "Fictional Client", consent: true };
    await assert.rejects(f.service.api(req(proof.cookie), body), e => e.status === 403 && e.publicCode === "AUTH_PROOF_MFA_REQUIRED");
    assert.equal(f.calls.some(x => x.type === "finish_claim" || x.method === "PUT"), false);
    const current = await f.service.api(req(proof.cookie), { op: "auth.flow" });
    assert.equal(current.state, "mfa_required");
    assert.equal(current.flow, kind);
    await assert.rejects(f.service.api(req(proof.cookie), { op: "auth.proof.mfa.verify", factorId: caseId, code: "000000" }), e => e.status === 400);
    assert.equal(f.used.size, 0);
    await assert.rejects(f.service.api(req(proof.cookie), { op: "auth.proof.mfa.verify", factorId: id, code: "123456" }), e => e.status === 403);
    f.advance(120000);
    const verified = await f.service.api(req(proof.cookie), { op: "auth.proof.mfa.verify", factorId: caseId, code: "123456", returnTo: "ignored", actor: "ignored" });
    assert.equal(verified.state, "set_password");
    assert.equal(verified.flow, kind);
    assert.equal(verified.cookie.length, 1);
    assert.ok(verified.cookie[0].startsWith(proofName + "="));
    const changed = opened(verified.cookie, proofName);
    assert.equal(changed.access, "proof-access-aal2");
    assert.equal(changed.exp, original.exp, "MFA does not extend the email-proof lifetime");
    assert.equal(changed.nonce, original.nonce);
    assert.equal(changed.actor, original.actor);
    assert.equal(changed.returnTo, original.returnTo);
    assert.equal(f.used.size, 0, "MFA does not consume the one-use password ticket");
    assert.equal((await f.service.api(req(verified.cookie), { op: "auth.flow" })).state, "set_password");
    const done = await f.service.api(req(verified.cookie), body);
    assert.equal(done.state, "mfa_required", "A fresh password sign-in remains AAL1 and must prove its own authenticator");
    assert.equal(done.mfa.stage, "challenge");
    assert.equal(f.calls.find(x => x.method === "PUT").headers.Authorization, "Bearer proof-access-aal2");
    assert.equal(f.used.size, 1);
    await assert.rejects(f.service.api(req(verified.cookie), body), e => e.status === 403);
  }
});

test("expired, missing and wrong-identity email proofs cannot initiate MFA", async () => {
  const f = fixture({ factors: strongIdentity.factors }), { proof } = await prepared(f);
  await assert.rejects(f.service.api(req(), { op: "auth.proof.mfa.verify", factorId: caseId, code: "123456" }), e => e.status === 401);
  f.advance(600001);
  await assert.rejects(f.service.api(req(proof.cookie), { op: "auth.proof.mfa.verify", factorId: caseId, code: "123456" }), e => e.status === 401);
  assert.equal((await f.service.api(req(proof.cookie), { op: "auth.flow" })).state, "idle");
  assert.equal(f.calls.some(x => x.type === "proofMfa"), false);
  const wrong = fixture({ factors: strongIdentity.factors, identityEmail: "wrong@example.test" });
  await assert.rejects(wrong.service.api(req(proof.cookie), { op: "auth.proof.mfa.verify", factorId: caseId, code: "123456" }), e => e.status === 401);
  assert.equal(wrong.calls.some(x => x.type === "proofMfa"), false);
});


test("recovery preserves only its sealed office/client destination through pending flow, callback and finish", async () => {
  for (const [supplied, expected] of [["office", "office"], ["client", "client"], ["https://attacker.example", "client"], ["office/../../manage", "client"], [undefined, "client"]]) {
    const f = fixture();
    const started = await f.service.api(req(), { op: "auth.recovery.request", email: address, returnTo: supplied });
    assert.equal(started.returnTo, expected);
    assert.equal(opened(started.cookie, flowName).returnTo, expected);
    const pending = await f.service.api(req(started.cookie), { op: "auth.flow", returnTo: "malicious" });
    assert.equal(pending.returnTo, expected);
    const proof = await f.service.api(req(started.cookie), { op: "auth.callback", code, returnTo: "malicious" });
    assert.equal(proof.returnTo, expected);
    assert.equal(opened(proof.cookie, proofName).returnTo, expected);
    assert.equal((await f.service.api(req(proof.cookie), { op: "auth.flow" })).returnTo, expected);
    const result = await f.service.api(req(proof.cookie), { op: "auth.recovery.finish", password: secret, returnTo: expected === "office" ? "client" : "office" });
    assert.equal(result.returnTo, expected, "finish request cannot override verified flow navigation");
    assert.equal(new URL(f.calls.find(x => x.url?.includes("/recover?")).url).searchParams.get("redirect_to"), cfg.origin + "/portal.html");
  }
});

test("invitation navigation remains client even when an office destination is supplied", async () => {
  const f = fixture();
  const started = await f.service.api(req(), { op: "invitation.start", token, email: address, consent: true, returnTo: "office" });
  assert.equal(started.returnTo, "client");
  const proof = await f.service.api(req(started.cookie), { op: "auth.callback", code, returnTo: "office" });
  const done = await f.service.api(req(proof.cookie), { op: "invitation.finish", password: secret, displayName: "Synthetic Client", consent: true, returnTo: "office" });
  assert.equal(done.returnTo, "client");
  assert.equal(f.calls.some(x => x.type === "invitation_accept"), true);
});
