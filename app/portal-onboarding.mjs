import { createHash, createHmac, randomBytes } from "node:crypto";
import { authService, mfaState, requireMfa, sessionCookie, signInState } from "./portal-session.mjs";
import { Problem, digest, email, providerJson, requireThat, seal, unseal, uuid, value } from "./common.mjs";

export const onboardingOperations = new Set([
  "invitation.create", "invitation.list", "invitation.revoke", "invitation.signin",
  "invitation.start", "invitation.finish", "auth.callback", "auth.flow",
  "auth.recovery.request", "auth.recovery.finish", "auth.proof.mfa.verify", "profile.save",
]);
// Binding the factor set prevents a removed/replaced authenticator from silently
// turning an in-progress challenge into a password-only completion.
const factorSet = user => digest(JSON.stringify((user.factors || [])
  .filter(f => f.status === "verified")
  .map(f => f.factor_type + "/" + f.id).sort()));
const proofOperations = new Set(["invitation.start", "auth.recovery.request", "auth.callback",
  "auth.proof.mfa.verify", "invitation.finish", "auth.recovery.finish"]);
const flowName = "__Host-calibugan-auth-flow";
const proofName = "__Host-calibugan-auth-proof";
const cookie = (name, contents, seconds) => `${name}=${contents}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;
export const clearOnboardingCookies = () => [cookie(flowName, "", 0), cookie(proofName, "", 0)];
const read = (req, name) => String(req.headers.get("cookie") || "").split(";").map(x => x.trim()).find(x => x.startsWith(name + "="))?.slice(name.length + 1);
const invitationHash = raw => {
  requireThat(typeof raw === "string" && /^[A-Za-z0-9_-]{43}$/.test(raw), 400, "Use the complete invitation link.");
  return digest(raw);
};
const displayName = raw => {
  const name = value(raw, 120);
  requireThat(!/[\x00-\x1f\x7f]/.test(name), 400, "Enter your display name.");
  return name;
};
const password = raw => {
  requireThat(typeof raw === "string" && raw.length >= 12 && raw.length <= 72, 400, "Choose a password between 12 and 72 characters.");
  return raw;
};
const returnDestination = raw => raw === "office" ? "office" : "client";
const publicProblem = (status, publicCode, message) => Object.assign(new Problem(status, message), { publicCode });
const scope = raw => {
  requireThat(["live", "review"].includes(raw), 400, "Select a workspace.");
  return raw;
};

// This module never uses an admin/service key. Email proof is held separately
// from ordinary portal sessions; the normal password flow still issues access.
export function createPortalOnboarding(cfg, { auth = authService(cfg), provider = providerJson, now = Date.now } = {}) {
  const purpose = name => name + ":" + cfg.origin;
  const storeCookie = (name, data, seconds) => cookie(name,
    seal(cfg.encryption, { ...data, exp: now() + seconds * 1000 }, purpose(name)), seconds);
  function pending(req, name) {
    const raw = read(req, name);
    if (!raw) return null;
    try {
      const data = unseal(cfg.encryption, raw, purpose(name));
      return data.exp > now() && ["invitation", "recovery"].includes(data.kind) ? data : null;
    } catch { return null; }
  }
  const authCall = (path, body, access, method = "POST") => provider(cfg.authUrl + "/auth/v1/" + path, {
    method, headers: { apikey: cfg.authKey, "Content-Type": "application/json", ...(access ? { Authorization: "Bearer " + access } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  async function rpc(name, args, user) {
    const result = await provider(cfg.authUrl + "/rest/v1/rpc/calibugan_portal_" + name, {
      method: "POST", headers: { apikey: cfg.authKey, "Content-Type": "application/json", ...(user ? { Authorization: "Bearer " + user.access } : {}) },
      body: JSON.stringify(args),
    });
    if (!result.ok) {
      const code = result.data?.code;
      throw new Problem(code === "P0001" || result.status === 429 ? 429 : ["23505", "40001"].includes(code) ? 409 : code === "22023" ? 400 : [401, 403].includes(result.status) || code === "42501" ? 403 : 503,
        code === "P0001" || result.status === 429 ? "Please wait before requesting another verification." : ["23505", "40001"].includes(code) ? "The invitation or matter changed. Refresh before continuing." : "The invitation or account action is unavailable. Check the link and current access.");
    }
    return result.data;
  }
  async function enrolled(req) {
    const user = await auth.identify(req);
    requireThat(await rpc("enrolled", {}, user) === true, 403, "This account has no approved practice access.");
    return user;
  }
  async function signIn(address, secret) {
    const result = await auth.action(new Request(cfg.origin), "auth.password", { email: address, password: secret });
    const user = await auth.identify(new Request(cfg.origin, { headers: { cookie: result.cookie.split(";")[0] } }));
    requireThat(user.email === address, 401, "Verified email does not match.");
    return { user, cookie: result.cookie };
  }
  const needsProofMfa = user => user.aal !== "aal2" && user.factors?.some(f => f.status === "verified");
  function proofState(proof, user) {
    const base = { flow: proof.kind, email: user.email, returnTo: returnDestination(proof.returnTo) };
    if (!needsProofMfa(user)) return { state: "set_password", ...base };
    const mfa = mfaState(user);
    if (mfa.mfa.stage !== "challenge") throw publicProblem(503, "MFA_UNAVAILABLE", "The authenticator needed for this email verification is unavailable. Contact the practice.");
    return { ...mfa, ...base };
  }
  async function proofIdentity(proof) {
    const user = await auth.verifyAccess(proof.access);
    requireThat(user.actor === proof.actor && user.email === proof.email && proof.factorSet === factorSet(user),
      401, "Verified identity or authenticator changed. Start again.");
    return user;
  }
  async function verifyProof(req, b) {
    const proof = pending(req, proofName);
    requireThat(proof, 401, "Verify your email again before continuing.");
    const user = await proofIdentity(proof);
    // Only a factor that was already verified may elevate an email proof. No
    // enrollment or ordinary portal cookie is available from this ceremony.
    requireThat(user.factors?.some(f => f.id === b.factorId && f.factor_type === "totp" && f.status === "verified"),
      403, "Use an existing authenticator for this verified email.");
    const elevated = await auth.verifyProofMfa(proof.access, { factorId: b.factorId, code: b.code });
    requireThat(elevated.user.actor === proof.actor && elevated.user.email === proof.email &&
      elevated.user.sessionId === user.sessionId && factorSet(elevated.user) === proof.factorSet, 401, "Verified identity changed. Start again.");
    requireMfa(elevated.user);
    const seconds = Math.floor((proof.exp - now()) / 1000);
    requireThat(seconds > 0, 401, "Your email verification expired. Start again.");
    const renewed = { ...proof, access: elevated.access };
    return { ...proofState(renewed, elevated.user),
      cookie: [cookie(proofName, seal(cfg.encryption, renewed, purpose(proofName)), seconds)] };
  }
  async function checkInvite(hash, address, forEmail = false) {
    const result = await rpc("invitation_check", { v: hash, address, for_email: forEmail });
    requireThat(["review", "live"].includes(result?.scope) && typeof result.expiresAt === "string" && result.expiresAt,
      403, "The invitation could not be verified. Check with the practice.");
  }
  async function startEmail(req, b, kind) {
    const address = email(b.email);
    const returnTo = kind === "recovery" ? returnDestination(b.returnTo) : "client";
    let invitation = null;
    if (kind === "invitation") {
      requireThat(b.consent === true, 400, "Confirm that you want to verify this email for client access.");
      invitation = invitationHash(b.token);
      await checkInvite(invitation, address, true);
    }
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const redirect = encodeURIComponent(cfg.origin + "/portal.html");
    const body = { email: address, code_challenge: challenge, code_challenge_method: "s256",
      ...(kind === "invitation" ? { create_user: true } : {}) };
    if (b.captchaToken != null) body.gotrue_meta_security = { captcha_token: value(b.captchaToken, 4096) };
    const result = await authCall((kind === "recovery" ? "recover" : "otp") + "?redirect_to=" + redirect, body);
    requireThat(result.ok, result.status === 429 ? 429 : 503,
      result.status === 429 ? "Please wait before requesting another email." : "Email verification could not be started. Try again later or use your existing password.");
    // A successful provider response deliberately does not disclose whether an
    // address exists. It is not proof that a message reached an inbox.
    return { state: "email_requested", flow: kind, returnTo,
      message: "If this address can continue, check its email and open the verification link in this browser.",
      cookie: [storeCookie(flowName, { kind, verifier, email: address, invitation, returnTo }, 1800), cookie(proofName, "", 0)] };
  }
  async function callback(req, b) {
    const flow = pending(req, flowName);
    requireThat(flow, 401, "Start verification again in this browser.");
    const code = uuid(b.code);
    const result = await authCall("token?grant_type=pkce", { auth_code: code, code_verifier: flow.verifier });
    requireThat(result.ok && result.data.access_token, 401, "The verification link expired or was already used. Start again.");
    const user = await auth.verifyAccess(result.data.access_token);
    requireThat(user.email === flow.email, 401, "Verified email does not match this request.");
    const nonce = randomBytes(32).toString("base64url");
    requireThat(await rpc("finish_begin", { k: flow.kind, v: digest(nonce), invitation: flow.invitation }, user) === true,
      403, "Email verification could not be confirmed. Start again.");
    return { ...proofState(flow, user),
      cookie: [sessionCookie("", 0), cookie(flowName, "", 0), storeCookie(proofName,
        { kind: flow.kind, email: user.email, actor: user.actor, access: user.access, factorSet: factorSet(user), invitation: flow.invitation, nonce, returnTo: returnDestination(flow.returnTo) }, 600)] };
  }
  async function finish(req, b, kind) {
    const proof = pending(req, proofName);
    requireThat(proof && proof.kind === kind, 401, "Verify your email again before choosing a password.");
    const secret = password(b.password);
    const name = kind === "invitation" ? displayName(b.displayName) : null;
    if (kind === "invitation") requireThat(b.consent === true, 400, "Accept the invitation to continue.");
    const user = await proofIdentity(proof);
    if (needsProofMfa(user)) throw publicProblem(403, "AUTH_PROOF_MFA_REQUIRED", "Verify your existing authenticator before changing your password.");
    if (kind === "invitation") await checkInvite(proof.invitation, user.email);
    // Consume before the credential change. Any ambiguous provider outcome
    // requires a new email proof rather than replaying a password mutation.
    requireThat(await rpc("finish_claim", { v: digest(proof.nonce) }, user) === true,
      403, "Email verification expired or could not be confirmed. Start again.");
    let updated;
    try { updated = await authCall("user", { password: secret, ...(name ? { data: { display_name: name } } : {}) }, user.access, "PUT"); }
    catch { /* The provider may have applied the change before its response failed. */ }
    if (!updated?.ok) throw publicProblem(503, "PASSWORD_UPDATE_UNCERTAIN", "The password change could not be confirmed. Try signing in with your chosen password, or start email verification again. Existing provider security requirements remain in effect.");
    let signed;
    try { signed = await signIn(user.email, secret); }
    catch { throw publicProblem(503, "PASSWORD_SIGNIN_REQUIRED", "Your password was updated, but sign-in could not be completed. Sign in with your chosen password. For an invitation, reopen its link and choose existing-account sign-in."); }
    requireThat(signed.user.actor === user.actor, 401, "Verified identity changed. Start again.");
    if (kind === "invitation") {
      const accepted = await rpc("invitation_accept", { v: proof.invitation, display: name, consent: true }, signed.user);
      return { ...signInState(signed.user), scope: accepted.scope, returnTo: "client", cookie: [signed.cookie, ...clearOnboardingCookies()] };
    }
    requireThat(await rpc("enrolled", {}, signed.user) === true, 403, "This account has no approved practice access.");
    return { ...signInState(signed.user), returnTo: returnDestination(proof.returnTo), cookie: [signed.cookie, ...clearOnboardingCookies()] };
  }
  return {
    async revokeProof(req) {
      const proof = pending(req, proofName);
      if (!proof) return !read(req, proofName);
      // Cleanup remains available after factor changes and on legacy proofs.
      const user = await auth.verifyAccess(proof.access);
      if (user.actor !== proof.actor || user.email !== proof.email) return false;
      return (await authCall("logout?scope=local", {}, user.access)).ok === true;
    },
    async api(req, b) {
      requireThat(b && typeof b === "object" && onboardingOperations.has(b.op), 404, "Unknown account action.");
      requireThat(cfg.authUrl && cfg.authKey && cfg.encryption, 503, "Account services are unavailable.");
      // Disabling email also fences callbacks and outstanding verification tickets.
      // Ordinary sign-in, existing-user invitations, and logout remain independent.
      if (cfg.emailReady !== true && proofOperations.has(b.op))
        throw publicProblem(503, "EMAIL_NOT_READY", "Email verification is not available yet. An existing approved account can still sign in.");
      if (b.op === "auth.flow") {
        if (cfg.emailReady !== true) {
          const hasFlow = read(req, flowName) || read(req, proofName);
          return { state: "idle", flow: null, email: "", emailReady: false,
            ...(hasFlow ? { cookie: clearOnboardingCookies() } : {}) };
        }
        const proof = pending(req, proofName), flow = pending(req, flowName);
        if (proof) return { ...proofState(proof, await proofIdentity(proof)), emailReady: cfg.emailReady === true };
        return { state: proof ? "set_password" : flow ? "email_requested" : "idle", flow: proof?.kind || flow?.kind || null,
          email: proof?.email || flow?.email || "", emailReady: cfg.emailReady === true,
          ...(proof || flow ? { returnTo: returnDestination((proof || flow).returnTo) } : {}) };
      }
      if (b.op === "auth.callback") return callback(req, b);
      if (b.op === "auth.proof.mfa.verify") return verifyProof(req, b);
      if (b.op === "auth.recovery.request") return startEmail(req, b, "recovery");
      if (b.op === "invitation.start") return startEmail(req, b, "invitation");
      if (b.op === "auth.recovery.finish") return finish(req, b, "recovery");
      if (b.op === "invitation.finish") return finish(req, b, "invitation");
      if (b.op === "invitation.signin") {
        const hash = invitationHash(b.token), address = email(b.email), name = displayName(b.displayName);
        requireThat(b.consent === true, 400, "Accept the invitation to continue.");
        await checkInvite(hash, address);
        const signed = await signIn(address, b.password);
        const accepted = await rpc("invitation_accept", { v: hash, display: name, consent: true }, signed.user);
        return { ...signInState(signed.user), scope: accepted.scope, returnTo: "client", cookie: [signed.cookie, ...clearOnboardingCookies()] };
      }
      const user = requireMfa(await enrolled(req));
      if (b.op === "profile.save") {
        const name = displayName(b.displayName);
        const result = await authCall("user", { data: { display_name: name } }, user.access, "PUT");
        requireThat(result.ok, 503, "The display name could not be saved. Your verified email and access are unchanged.");
        const actual = await auth.verifyAccess(user.access);
        requireThat(actual.actor === user.actor && actual.email === user.email && actual.displayName === name, 503, "The display name could not be verified. Refresh your account details.");
        return { ok: true, account: { email: actual.email, displayName: actual.displayName } };
      }
      const workspace = scope(b.scope);
      if (b.op === "invitation.create") {
        const caseId = uuid(b.caseId), request = uuid(b.requestId), address = email(b.email);
        requireThat(b.confirmed === true, 400, "Approve this recipient invitation.");
        // Domain-separated HMAC makes an exact create retry return the same
        // invitation without storing its bearer token in the database.
        const raw = createHmac("sha256", cfg.encryption).update(JSON.stringify(["calibugan-client-invitation-v1", user.actor, workspace, caseId, address, request])).digest("base64url");
        const result = await rpc("invitation_create", { s: workspace, matter: caseId, address, v: digest(raw), request, confirmed: true }, user);
        return { result: { ...result, url: cfg.origin + "/portal.html#activate/" + raw } };
      }
      if (b.op === "invitation.list") return { result: await rpc("invitation_list", { s: workspace, matter: uuid(b.caseId) }, user) };
      if (b.op === "invitation.revoke") {
        requireThat(b.confirmed === true, 400, "Confirm cancellation of the pending invitation.");
        return { ok: await rpc("invitation_revoke", { s: workspace, target: uuid(b.id), confirmed: true }, user) };
      }
      throw new Problem(404, "Unknown account action.");
    },
  };
}
