import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { authService, readSession } from "../app/portal-session.mjs";
import { createPortalService } from "../app/portal-service.mjs";
import { seal, unseal } from "../app/common.mjs";

const cfg = { origin: "https://rullan-borromeo.vercel.app", authUrl: "https://example.supabase.co",
  authKey: "synthetic-publishable-key", encryption: Buffer.alloc(32, 3) };
const actor = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa", otherActor = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const factorId = "cccccccc-cccc-4ccc-cccc-cccccccccccc", unrelatedId = "dddddddd-dddd-4ddd-dddd-dddddddddddd";
const secret = "JBSWY3DPEHPK3PXP", qrCode = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1v1H0z"/></svg>';
const uri = "otpauth://totp/Rullan-Borromeo%20Law:synthetic%40example.test?secret=" + secret + "&issuer=Rullan-Borromeo%20Law";
const ok = data => ({ ok: true, status: 200, data });
const failed = (status, error_code) => ({ ok: false, status, data: { error_code, message: "synthetic provider diagnostic" } });
const existing = () => ({ id: factorId, factor_type: "totp", status: "verified", friendly_name: "Existing phone authenticator" });
const proofName = "__Host-calibugan-auth-proof";
const proofFor = f => {
  const saved = unseal(cfg.encryption, readSession(f.cookie()), cfg.origin);
  const data = { kind: "recovery", actor, email: "approved@example.test", access: saved.access,
    invitation: null, nonce: "synthetic-one-use-ticket", returnTo: "office", exp: Date.now() + 600000 };
  return { data, cookie: proofName + "=" + seal(cfg.encryption, data, proofName + ":" + cfg.origin) };
};

function fixture(options = {}) {
  const calls = [], sessions = new Set(), tokens = new Map();
  let factors = structuredClone(options.factors || []), sessionCount = 0, factorCount = 0, tokenCount = 0;
  let cookie = "", latestSession, expired = false, failUser = false, enrollmentLost = options.enrollmentLost;
  let verificationLost = options.verificationLost;
  const mint = (aal, sessionId, extra = {}) => {
    const claims = { iss: cfg.authUrl + "/auth/v1", sub: actor, aud: "authenticated", role: "authenticated",
      aal, session_id: sessionId, is_anonymous: false, exp: Math.floor(Date.now() / 1000) + 3600, ...extra };
    const access = "synthetic." + Buffer.from(JSON.stringify(claims)).toString("base64url") + "." + (++tokenCount);
    tokens.set(access, claims);
    return { access_token: access, expires_in: 3600, refresh_token: "synthetic-refresh-never-retained" };
  };
  const provider = async (url, init = {}) => {
    const path = new URL(url).pathname, body = init.body ? JSON.parse(init.body) : {};
    calls.push({ path, method: init.method, body });
    if (path.endsWith("/token")) {
      latestSession = "eeeeeeee-eeee-4eee-aeee-" + String(++sessionCount).padStart(12, "0");
      sessions.add(latestSession);
      return ok(mint("aal1", latestSession));
    }
    const access = init.headers?.Authorization?.slice(7), claims = tokens.get(access);
    if (!claims || expired || !sessions.has(claims.session_id)) return failed(401, "session_expired");
    if (path.endsWith("/user")) {
      if (failUser) return failed(503, "provider_unavailable");
      return ok({ id: claims.sub, email: claims.sub === actor ? "approved@example.test" : "other@example.test",
        email_confirmed_at: "2026-01-01", is_anonymous: false, user_metadata: { display_name: "Approved Person" }, factors });
    }
    if (path.endsWith("calibugan_portal_enrolled")) return ok(options.approved !== false);
    if (path.endsWith("calibugan_portal_access")) return ok([{ scope: "review", role: "review_operator", name: "Approved Person" }]);
    if (path.endsWith("calibugan_portal_client")) return ok([{ kind: "update", body: "Synthetic approved update" }]);
    if (path.endsWith("/logout")) {
      if (options.logoutFails) throw new Error("synthetic provider diagnostic");
      sessions.delete(claims.session_id);
      return ok({});
    }
    if (path.endsWith("/factors")) {
      if (options.factorLimit) return failed(422, "too_many_enrolled_mfa_factors");
      if (factors.some(f => f.friendly_name === body.friendly_name)) return failed(422, "mfa_factor_name_conflict");
      const id = "ffffffff-ffff-4fff-afff-" + String(++factorCount).padStart(12, "0");
      factors.push({ id, factor_type: "totp", status: "unverified", friendly_name: body.friendly_name });
      await options.onEnrolled?.();
      if (enrollmentLost) { enrollmentLost = false; throw new Error("synthetic provider diagnostic"); }
      return ok({ id, type: "totp", totp: { qr_code: options.qrCode || qrCode, secret, uri } });
    }
    if (path.endsWith("/challenge")) {
      if (options.challengeError) return failed(options.challengeError.status, options.challengeError.code);
      return ok({ id: "11111111-1111-4111-a111-111111111111", type: "totp", expires_at: Math.floor(Date.now() / 1000) + 300 });
    }
    if (path.endsWith("/verify")) {
      if (options.verifyError) return failed(options.verifyError.status, options.verifyError.code);
      if (body.code !== "123456") return failed(422, "mfa_verification_failed");
      const id = path.split("/").at(-2), factor = factors.find(f => f.id === id);
      if (!factor) return failed(404, "mfa_factor_not_found");
      factor.status = "verified";
      // Supabase itself removes stale unverified TOTP factors on success.
      factors = factors.filter(f => f.factor_type !== "totp" || f.status === "verified");
      const response = mint("aal2", claims.session_id, options.verifiedClaims || {});
      await options.onVerified?.();
      if (verificationLost) { verificationLost = false; throw new Error("synthetic provider diagnostic"); }
      return ok(response);
    }
    throw new Error("Unexpected provider request");
  };
  const auth = authService(cfg, provider), service = createPortalService(cfg, { auth, provider });
  const request = (selected = cookie) => new Request(cfg.origin + "/api/client-portal", { headers: { cookie: selected } });
  const send = async (op, body = {}) => {
    const response = await service.api(request(), { op, ...body });
    for (const value of Array.isArray(response.cookie) ? response.cookie : response.cookie ? [response.cookie] : [])
      if (value.startsWith("__Host-calibugan-portal=")) cookie = value.includes("Max-Age=0") ? "" : value.split(";")[0];
    return response;
  };
  return { auth, service, calls, send, request, mint, provider,
    signIn: () => send("auth.password", { email: "approved@example.test", password: "Synthetic-password-42!" }),
    factors: () => structuredClone(factors), cookie: () => cookie, session: () => latestSession,
    expire: () => { expired = true; }, failUser: () => { failUser = true; }, removeFactors: () => { factors = []; },
  };
}

test("password, one-time enrollment, provider challenge and verified AAL2 complete the private session", async () => {
  const f = fixture(), signed = await f.signIn();
  assert.equal(signed.state, "mfa_required");
  assert.deepEqual(signed.account, { email: "approved@example.test" });
  assert.deepEqual(signed.mfa, { stage: "enroll", factors: [] });
  const pendingCookie = f.cookie();
  const setup = await f.send("auth.mfa.enroll");
  const enrollment = f.calls.find(x => x.path.endsWith("/factors"));
  assert.equal(enrollment.body.issuer, "Rullan-Borromeo Law");
  assert.match(enrollment.body.friendly_name, /^Rullan-Borromeo Law authenticator /);
  assert.equal(setup.state, "mfa_required");
  assert.equal(setup.secret, secret);
  assert.equal(setup.qrCode, qrCode);
  assert.equal(setup.uri, uri);
  assert.equal(setup.mfa.pendingFactorId, setup.factorId);
  assert.equal(setup.cookie, undefined, "Enrollment never puts the QR secret in a cookie");
  assert.equal(f.cookie(), pendingCookie);
  const state = await f.send("state");
  assert.equal(state.mfa.pendingFactorId, setup.factorId);
  assert.doesNotMatch(JSON.stringify(state), /JBSWY|otpauth|<svg|memberships|Approved Person|access_token/);
  await assert.rejects(f.send("client", { scope: "review" }), e => e.publicCode === "MFA_REQUIRED");
  const verified = await f.send("auth.mfa.verify", { factorId: setup.factorId, code: "123456" });
  assert.equal(verified.state, "signed_in");
  assert.deepEqual(Object.keys(verified).sort(), ["cookie", "state"]);
  const sealed = unseal(cfg.encryption, readSession(f.cookie()), cfg.origin);
  assert.deepEqual(Object.keys(sealed).sort(), ["access", "exp"]);
  assert.doesNotMatch(JSON.stringify(sealed), /JBSWY|synthetic-refresh|otpauth/);
  assert.equal((await f.auth.identify(f.request())).aal, "aal2");
  assert.equal((await f.send("state")).state, "ready");
  assert.equal((await f.send("client", { scope: "review" })).result[0].body, "Synthetic approved update");
  const challenge = f.calls.find(x => x.path.endsWith("/challenge"));
  const verification = f.calls.find(x => x.path.endsWith("/verify"));
  assert.deepEqual(challenge.body, {});
  assert.deepEqual(verification.body, { challenge_id: "11111111-1111-4111-a111-111111111111", code: "123456" });
  assert.ok(f.calls.every(x => x.method !== "DELETE"));
});

test("provider-sized SVG enrollment is accepted while QR responses remain bounded at one MiB", async () => {
  // Synthetic markup only: actual GoTrue output can exceed 400 KiB even for
  // an ordinary email. No real provider QR, key or account is retained here.
  const large = '<?xml version="1.0"?>\n<!-- synthetic provider-shaped SVG -->\n<svg xmlns="http://www.w3.org/2000/svg">' +
    '<rect x="0" y="0" width="3" height="3"/>'.repeat(11000) + '</svg>';
  assert.ok(large.length >= 406128 && large.length <= 1048576);
  const f = fixture({ qrCode: large });
  await f.signIn();
  const before = f.cookie(), setup = await f.send("auth.mfa.enroll");
  assert.equal(setup.qrCode.length, large.length);
  assert.equal(setup.qrCode, large);
  assert.equal(setup.state, "mfa_required");
  assert.equal(f.cookie(), before, "A large QR still cannot elevate or change the session");
  assert.equal((await f.send("state")).qrCode, undefined);
  const bounded = fixture({ qrCode: '<svg>' + 'x'.repeat(1048576) + '</svg>' });
  await bounded.signIn();
  await assert.rejects(bounded.send("auth.mfa.enroll"), e => e.status === 503);
  assert.equal((await bounded.send("state")).state, "mfa_required");
});

test("legacy pending authenticator names remain reconcilable after the firm rebrand", async () => {
  const sessionId = "eeeeeeee-eeee-4eee-aeee-000000000001";
  const digest = createHmac("sha256", cfg.encryption).update(JSON.stringify([
    "calibugan-totp-setup-v1", cfg.origin, actor, sessionId,
  ])).digest("hex").slice(0, 24);
  for (const legacy of ["Nomothea authenticator ", "Calibugan authenticator "]) {
    const pending = { id: factorId, factor_type: "totp", status: "unverified", friendly_name: legacy + digest + ".1" };
    const f = fixture({ factors: [pending] });
    await f.signIn();
    assert.equal((await f.send("state")).mfa.pendingFactorId, factorId);
  }
});

test("existing verified authenticators are challenged and cannot be replaced by a password-only session", async () => {
  const f = fixture({ factors: [existing()] }), signed = await f.signIn();
  assert.equal(signed.mfa.stage, "challenge");
  assert.deepEqual(signed.mfa.factors, [{ id: factorId, friendlyName: "Existing phone authenticator" }]);
  await assert.rejects(f.send("auth.mfa.enroll"), e => e.status === 409 && e.publicCode === "MFA_SETUP_CHANGED");
  await assert.rejects(f.send("auth.mfa.verify", { factorId: unrelatedId, code: "123456" }), e => e.status === 403);
  await assert.rejects(f.send("auth.mfa.verify", { factorId, code: "bad-code" }), e => e.status === 400);
  assert.ok(f.calls.every(x => !x.path.endsWith("/challenge")));
  await assert.rejects(f.send("auth.mfa.verify", { factorId, code: "000000" }), e => e.status === 400 && e.publicCode === "MFA_VERIFICATION_FAILED" && !e.message.includes("diagnostic"));
  assert.equal((await f.send("state")).state, "mfa_required");
  await f.send("auth.mfa.verify", { factorId, code: "123456" });
  assert.equal((await f.send("state")).state, "ready");
  assert.deepEqual(f.factors(), [existing()]);
  assert.ok(f.calls.every(x => x.method !== "DELETE" && !x.path.endsWith("/factors")));
});

test("unapproved accounts cannot create or verify factors through the portal", async () => {
  const f = fixture({ approved: false });
  await assert.rejects(f.signIn(), e => e.status === 403);
  assert.equal(f.cookie(), "");
  const raw = await f.auth.action(f.request(), "auth.password", { email: "approved@example.test", password: "synthetic" });
  const request = f.request(raw.cookie.split(";")[0]);
  for (const op of ["auth.mfa.enroll", "auth.mfa.verify"]) await assert.rejects(
    f.service.api(request, { op, factorId, code: "123456" }), e => e.status === 403);
  assert.ok(f.calls.every(x => !x.path.includes("/factors")));
});

test("uncertain enrollment is reconciled and explicit restart never deletes any factor", async () => {
  const unrelated = { id: unrelatedId, factor_type: "totp", status: "unverified", friendly_name: "Existing unrelated setup" };
  const f = fixture({ factors: [unrelated], enrollmentLost: true });
  await f.signIn();
  await assert.rejects(f.send("auth.mfa.enroll"), e => e.publicCode === "MFA_SETUP_RESTART_REQUIRED");
  const pending = (await f.send("state")).mfa.pendingFactorId;
  assert.ok(pending);
  await assert.rejects(f.send("auth.mfa.enroll"), e => e.publicCode === "MFA_SETUP_RESTART_REQUIRED");
  await assert.rejects(f.send("auth.mfa.enroll", { restartFactorId: unrelatedId }), e => e.publicCode === "MFA_SETUP_CHANGED");
  await assert.rejects(f.send("auth.mfa.verify", { factorId: unrelatedId, code: "123456" }), e => e.status === 403);
  assert.equal(f.calls.filter(x => x.path.endsWith("/factors")).length, 1, "Read/retry does not silently create a second setup");
  const next = await f.send("auth.mfa.enroll", { restartFactorId: pending });
  assert.notEqual(next.factorId, pending);
  assert.equal(f.factors().length, 3);
  assert.deepEqual(f.factors().find(x => x.id === unrelatedId), unrelated);
  await assert.rejects(f.send("auth.mfa.enroll", { restartFactorId: pending }), e => e.publicCode === "MFA_SETUP_CHANGED");
  await assert.rejects(f.send("auth.mfa.verify", { factorId: pending, code: "123456" }), e => e.status === 403,
    "An older setup page must not verify after a fresh setup has been selected");
  await f.send("auth.mfa.verify", { factorId: next.factorId, code: "123456" });
  assert.deepEqual(f.factors().map(x => x.id), [next.factorId], "Only provider verification performs stale factor cleanup");
  assert.ok(f.calls.every(x => x.method !== "DELETE"));
});

test("a pending setup from another provider session cannot be claimed by the current session", async () => {
  const f = fixture();
  await f.signIn();
  const first = await f.send("auth.mfa.enroll");
  await f.signIn();
  const nextState = await f.send("state");
  assert.equal(nextState.mfa.pendingFactorId, undefined);
  await assert.rejects(f.send("auth.mfa.verify", { factorId: first.factorId, code: "123456" }), e => e.status === 403);
  const second = await f.send("auth.mfa.enroll");
  assert.notEqual(first.factorId, second.factorId);
  assert.equal(f.factors().length, 2);
});

test("parallel first enrollment creates one named factor and never returns unrelated setup material", async () => {
  const f = fixture();
  await f.signIn();
  const results = await Promise.allSettled([f.send("auth.mfa.enroll"), f.send("auth.mfa.enroll")]);
  assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(results.find(x => x.status === "rejected").reason.publicCode, "MFA_SETUP_RESTART_REQUIRED");
  assert.equal(f.factors().length, 1);
});

test("only same-actor, same-session provider AAL2 with a current TOTP can replace the portal cookie", async () => {
  for (const verifiedClaims of [{ aal: "aal1" }, { sub: otherActor }, { session_id: unrelatedId }, { iss: "https://wrong.example/auth/v1" }]) {
    const f = fixture({ factors: [existing()], verifiedClaims });
    await f.signIn();
    const before = f.cookie();
    await assert.rejects(f.send("auth.mfa.verify", { factorId, code: "123456" }), e => e.status === 401);
    assert.equal(f.cookie(), before);
    assert.equal((await f.send("state")).state, "mfa_required");
  }
  const f = fixture({ factors: [existing()] });
  await f.signIn();
  await f.send("auth.mfa.verify", { factorId, code: "123456" });
  f.removeFactors();
  assert.equal((await f.send("state")).mfa.stage, "enroll");
  await assert.rejects(f.send("client", { scope: "review" }), e => e.publicCode === "MFA_REQUIRED");
});

test("expired primary sessions, current provider failures and TOTP failures remain distinct", async () => {
  for (const [options, status, code] of [
    [{ verifyError: { status: 422, code: "mfa_challenge_expired" } }, 400, "MFA_VERIFICATION_FAILED"],
    [{ challengeError: { status: 429, code: "over_request_rate_limit" } }, 429, "MFA_RATE_LIMITED"],
    [{ factorLimit: true }, 409, "MFA_TOO_MANY_FACTORS"],
  ]) {
    const f = fixture({ factors: options.factorLimit ? [] : [existing()], ...options });
    await f.signIn();
    await assert.rejects(f.send(options.factorLimit ? "auth.mfa.enroll" : "auth.mfa.verify", { factorId, code: "123456" }),
      e => e.status === status && e.publicCode === code && !e.message.includes("diagnostic"));
  }
  const expired = fixture({ factors: [existing()] });
  await expired.signIn(); expired.expire();
  await assert.rejects(expired.send("auth.mfa.verify", { factorId, code: "123456" }), e => e.status === 401);
  assert.deepEqual(await expired.send("state"), { state: "signed_out" });
  const unavailable = fixture();
  await unavailable.signIn(); unavailable.failUser();
  await assert.rejects(unavailable.send("state"), e => e.status === 503);
});

test("uncertain verification never elevates locally and can be reconciled with the active factor", async () => {
  const f = fixture({ verificationLost: true });
  await f.signIn();
  const setup = await f.send("auth.mfa.enroll"), before = f.cookie();
  await assert.rejects(f.send("auth.mfa.verify", { factorId: setup.factorId, code: "123456" }), e => e.publicCode === "MFA_VERIFY_UNCERTAIN");
  assert.equal(f.cookie(), before);
  const state = await f.send("state");
  assert.equal(state.state, "mfa_required");
  assert.equal(state.mfa.stage, "challenge");
  assert.equal(state.mfa.factors[0].id, setup.factorId);
  await f.send("auth.mfa.verify", { factorId: setup.factorId, code: "123456" });
  assert.equal((await f.send("state")).state, "ready");
});

test("logout and cancellation clear every app cookie even on provider failure without deleting factors", async () => {
  for (const op of ["auth.logout", "auth.mfa.cancel"]) for (const logoutFails of [false, true]) {
    const f = fixture({ logoutFails });
    await f.signIn(); await f.send("auth.mfa.enroll");
    const before = f.factors(), result = await f.send(op);
    assert.equal(result.state, "signed_out");
    assert.equal(result.cookie.length, 3);
    assert.ok(result.cookie.every(x => x.includes("Max-Age=0")));
    assert.equal(f.cookie(), "");
    assert.deepEqual(f.factors(), before);
    assert.ok(f.calls.every(x => x.method !== "DELETE"));
    assert.deepEqual(await f.send("state"), { state: "signed_out" });
  }
});

test("enrollment and verification responses delayed past successful logout cannot restore a session or expose setup", async () => {
  for (const phase of ["enroll", "verify"]) {
    let reached, release;
    const started = new Promise(resolve => { reached = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const f = fixture({ ...(phase === "verify" ? { factors: [existing()] } : {}),
      [phase === "enroll" ? "onEnrolled" : "onVerified"]: async () => { reached(); await gate; } });
    await f.signIn();
    const pending = f.send("auth.mfa." + phase, { factorId, code: "123456" });
    const rejected = assert.rejects(pending, e => e.status === 401);
    await started;
    await f.send("auth.logout");
    release();
    await rejected;
    assert.equal(f.cookie(), "");
    assert.deepEqual(await f.send("state"), { state: "signed_out" });
    assert.ok(f.calls.every(x => x.method !== "DELETE"));
  }
});

test("provider proof MFA elevates only its sealed proof and never authorizes private portal access", async () => {
  const f = fixture({ factors: [existing()] });
  await f.signIn();
  const proof = proofFor(f), request = f.request(proof.cookie);
  assert.deepEqual(await f.service.api(request, { op: "state" }), { state: "signed_out" });
  assert.equal((await f.service.api(request, { op: "auth.flow" })).state, "mfa_required");
  const verified = await f.service.api(request, { op: "auth.proof.mfa.verify", factorId, code: "123456" });
  assert.equal(verified.state, "set_password");
  assert.equal(verified.returnTo, "office");
  assert.equal(verified.cookie.length, 1);
  assert.ok(verified.cookie[0].startsWith(proofName + "="));
  assert.ok(!verified.cookie[0].startsWith("__Host-calibugan-portal="));
  const raw = verified.cookie[0].split(";")[0].slice(proofName.length + 1);
  const elevated = unseal(cfg.encryption, raw, proofName + ":" + cfg.origin);
  assert.equal(elevated.exp, proof.data.exp);
  assert.equal(elevated.nonce, proof.data.nonce);
  const user = await f.auth.verifyAccess(elevated.access);
  assert.equal(user.aal, "aal2");
  assert.equal(user.sessionId, f.session());
  const proofOnly = f.request(verified.cookie[0].split(";")[0]);
  assert.deepEqual(await f.service.api(proofOnly, { op: "state" }), { state: "signed_out" });
  for (const op of ["client", "office", "document"]) await assert.rejects(
    f.service.api(proofOnly, { op, scope: "review", id: factorId }), e => e.status === 401);
  assert.equal(f.calls.some(x => x.path.endsWith("calibugan_portal_access")), false);
  assert.deepEqual(f.factors(), [existing()]);
});

test("email proofs cannot use unverified factors or a normal session without a proof cookie", async () => {
  const f = fixture();
  await f.signIn();
  const setup = await f.send("auth.mfa.enroll"), proof = proofFor(f);
  await assert.rejects(f.service.api(f.request(proof.cookie), { op: "auth.proof.mfa.verify", factorId: setup.factorId, code: "123456" }), e => e.status === 403);
  await assert.rejects(f.send("auth.proof.mfa.verify", { factorId: setup.factorId, code: "123456" }), e => e.status === 401);
  assert.ok(f.calls.every(x => !x.path.endsWith("/challenge") && !x.path.endsWith("/verify")));
});

test("cancelling an email-proof ceremony revokes that provider session and suppresses delayed elevation", async () => {
  let reached, release;
  const started = new Promise(resolve => { reached = resolve; }), gate = new Promise(resolve => { release = resolve; });
  const f = fixture({ factors: [existing()], onVerified: async () => { reached(); await gate; } });
  await f.signIn();
  const proof = proofFor(f), request = f.request(proof.cookie);
  const pending = f.service.api(request, { op: "auth.proof.mfa.verify", factorId, code: "123456" });
  const rejected = assert.rejects(pending, e => e.status === 401);
  await started;
  const cancelled = await f.service.api(request, { op: "auth.logout" });
  assert.equal(cancelled.cookie.length, 3);
  assert.ok(cancelled.cookie.every(x => x.includes("Max-Age=0")));
  release(); await rejected;
  await assert.rejects(f.service.api(request, { op: "auth.flow" }), e => e.status === 401);
  assert.deepEqual(f.factors(), [existing()]);
  assert.ok(f.calls.every(x => x.method !== "DELETE"));
});
