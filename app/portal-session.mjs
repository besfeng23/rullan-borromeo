import { createHmac } from "node:crypto";
import {
  providerJson,
  requireThat,
  email,
  seal,
  unseal,
  Problem,
  uuid,
} from "./common.mjs";
const cookie = "__Host-calibugan-portal";
const reference = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const publicProblem = (status, publicCode, message) =>
  Object.assign(new Problem(status, message), { publicCode });
const verifiedTotp = user => (user.factors || []).filter(f =>
  f.factor_type === "totp" && f.status === "verified" && reference.test(f.id));
export const hasMfa = user => user.aal === "aal2" && verifiedTotp(user).length > 0;
export function requireMfa(user) {
  if (!hasMfa(user)) throw publicProblem(403, "MFA_REQUIRED", "Verify your authenticator before opening practice records.");
  return user;
}
export function mfaState(user) {
  const factors = verifiedTotp(user);
  return { state: "mfa_required", account: { email: user.email }, mfa: {
    stage: factors.length ? "challenge" : "enroll",
    factors: factors.map(f => ({ id: f.id, friendlyName: (f.friendly_name?.startsWith("Rullan-Borromeo Law authenticator ") || f.friendly_name?.startsWith("Nomothea authenticator ") || f.friendly_name?.startsWith("Calibugan authenticator "))
      ? "Rullan-Borromeo Law authenticator" : f.friendly_name || "Authenticator" })),
    ...(!factors.length && user.pendingFactorId ? { pendingFactorId: user.pendingFactorId } : {}),
  } };
}
export const signInState = user => hasMfa(user) ? { state: "signed_in" } : mfaState(user);
export const sessionCookie = (v, ttl = 3600) =>
  cookie + "=" + v + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + ttl;
export function readSession(header) {
  return String(header || "")
    .split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookie + "="))
    ?.slice(cookie.length + 1);
}
export function authService(cfg, provider = providerJson) {
  const call = (url, body, bearer) =>
    provider(cfg.authUrl + "/auth/v1/" + url, {
      method: body ? "POST" : "GET",
      headers: {
        apikey: cfg.authKey,
        "Content-Type": "application/json",
        ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const save = (session, user) => {
    const issuedAt = Date.now(), maxTtl = user.aal === "aal1" ? 900 : 3600;
    const ttl = Math.max(0, Math.floor(Math.min(
      Number.isFinite(session.expires_in) ? session.expires_in : maxTtl,
      maxTtl, (user.expiresAt - issuedAt) / 1000,
    )));
    requireThat(ttl > 0, 401, "Your session expired. Sign in again.");
    return { cookie: sessionCookie(
      seal(
        cfg.encryption,
        {
          access: session.access_token,
          exp: issuedAt + ttl * 1000,
        },
        cfg.origin,
      ),
      ttl,
    ) };
  };
  // The name is a non-secret reconciliation marker, never an authenticator
  // secret. Concurrent/retried requests choose the same next name. A lost QR
  // requires explicit fresh setup; no factor is deleted by this application.
  const enrollmentPrefix = user => user.sessionId ? "Rullan-Borromeo Law authenticator " +
    createHmac("sha256", cfg.encryption).update(JSON.stringify([
      "calibugan-totp-setup-v1", cfg.origin, user.actor, user.sessionId,
    ])).digest("hex").slice(0, 24) + "." : null;
  const pendingFactors = user => {
    const current = enrollmentPrefix(user);
    if (!current) return [];
    const prefixes = [
      current,
      current.replace("Rullan-Borromeo Law authenticator ", "Nomothea authenticator "),
      current.replace("Rullan-Borromeo Law authenticator ", "Calibugan authenticator "),
    ];
    return user.factors.filter(f => {
      const prefix = prefixes.find(value => f.friendly_name.startsWith(value));
      return f.factor_type === "totp" && f.status === "unverified" && prefix &&
        /^[1-9]\\d{0,5}$/.test(f.friendly_name.slice(prefix.length));
    }).sort((a, b) => Number(a.friendly_name.split(".").at(-1)) - Number(b.friendly_name.split(".").at(-1)));
  };
  async function identify(req) {
    requireThat(
      cfg.authUrl && cfg.authKey && cfg.encryption,
      503,
      "Office authentication needs its dedicated project settings.",
    );
    const encrypted = readSession(req.headers.get("cookie"));
    requireThat(encrypted, 401, "Sign in to continue.");
    const s = unseal(cfg.encryption, encrypted, cfg.origin);
    requireThat(
      s.exp > Date.now(),
      401,
      "Your session expired. Sign in again.",
    );
    return verifyAccess(s.access);
  }
  async function verifyAccess(access) {
    requireThat(typeof access === "string" && access.length <= 16000, 401, "Invalid session.");
    const result = await call("user", null, access);
    requireThat(result.status !== 429 && !(result.status >= 500), 503, "Sign-in verification is temporarily unavailable.");
    requireThat(
      result.ok && reference.test(result.data.id) && result.data.email_confirmed_at && result.data.is_anonymous !== true &&
        !(Date.parse(result.data.banned_until) > Date.now()),
      401,
      "Sign in with a verified account.",
    );
    let claims;
    try {
      claims = JSON.parse(Buffer.from(access.split(".")[1], "base64url"));
    } catch {
      throw new Problem(401, "Invalid session.");
    }
    requireThat(
      claims.iss === cfg.authUrl + "/auth/v1" &&
        claims.sub === result.data.id &&
        claims.aud === "authenticated" &&
        claims.role === "authenticated" &&
        ["aal1", "aal2"].includes(claims.aal) &&
        claims.is_anonymous !== true &&
        Number.isFinite(claims.exp) && claims.exp * 1000 > Date.now(),
      401,
      "Invalid session.",
    );
    const metadata = result.data.user_metadata || {};
    const suppliedName = [metadata.display_name, metadata.full_name].find(v =>
      typeof v === "string" && v.trim().length > 0 && v.trim().length <= 120 && !/[\x00-\x1f\x7f]/.test(v));
    const factors = (Array.isArray(result.data.factors) ? result.data.factors : []).filter(f =>
      f && reference.test(f.id) && ["verified", "unverified"].includes(f.status)).map(f => ({
        id: f.id, factor_type: f.factor_type, status: f.status,
        friendly_name: typeof f.friendly_name === "string" && f.friendly_name.length <= 256 &&
          !/[\x00-\x1f\x7f]/.test(f.friendly_name) ? f.friendly_name : "",
      }));
    const user = {
      actor: result.data.id,
      email: email(result.data.email),
      verified: true,
      access,
      aal: claims.aal,
      sessionId: reference.test(claims.session_id) ? claims.session_id : null,
      expiresAt: claims.exp * 1000,
      factors,
      displayName: suppliedName?.trim() || "",
    };
    user.pendingFactorId = pendingFactors(user).at(-1)?.id || null;
    return user;
  }
  function factorFailure(result, phase) {
    const code = result.data?.error_code || result.data?.code;
    if (result.status === 401 || ["session_not_found", "session_expired", "bad_jwt"].includes(code))
      throw new Problem(401, "Your sign-in session expired. Sign in again.");
    if (result.status === 429)
      throw publicProblem(429, "MFA_RATE_LIMITED", "Please wait before trying another authenticator code.");
    if (code === "too_many_enrolled_mfa_factors")
      throw publicProblem(409, "MFA_TOO_MANY_FACTORS", "Authenticator setup is paused because the account has too many pending factors. Contact the practice before trying again.");
    if (code === "mfa_factor_name_conflict")
      throw publicProblem(409, "MFA_SETUP_RESTART_REQUIRED", "Setup was already started. Refresh its status before starting again.");
    if (["mfa_verification_failed", "mfa_challenge_expired", "mfa_ip_address_mismatch"].includes(code))
      throw publicProblem(400, "MFA_VERIFICATION_FAILED", "That code could not be verified. Enter the current six-digit code from your authenticator.");
    if (code === "mfa_factor_not_found")
      throw publicProblem(409, "MFA_SETUP_CHANGED", "Authenticator setup changed. Refresh before continuing.");
    if (result.status >= 500)
      throw publicProblem(503, phase === "enroll" ? "MFA_SETUP_UNCERTAIN" : "MFA_VERIFY_UNCERTAIN", "The authenticator response could not be confirmed. Check your current sign-in status before retrying.");
    throw publicProblem(503, "MFA_UNAVAILABLE", "Authenticator verification is unavailable. Contact the practice if this continues.");
  }
  async function enroll(user, b) {
    requireThat(user.sessionId, 401, "Sign in again before setting up your authenticator.");
    if (verifiedTotp(user).length) throw publicProblem(409, "MFA_SETUP_CHANGED", "An authenticator is already active. Verify it to continue.");
    const pending = pendingFactors(user), latest = pending.at(-1);
    if (b.restartFactorId != null) {
      if (uuid(b.restartFactorId) !== latest?.id)
        throw publicProblem(409, "MFA_SETUP_CHANGED", "Authenticator setup changed. Refresh before continuing.");
    } else if (latest) {
      throw publicProblem(409, "MFA_SETUP_RESTART_REQUIRED", "Setup was already started. Choose Start again if you no longer have its QR code.");
    }
    const prefix = enrollmentPrefix(user), sequence = latest ? Number(latest.friendly_name.split(".").at(-1)) + 1 : 1;
    const friendlyName = prefix + sequence;
    let result;
    try { result = await call("factors", { factor_type: "totp", friendly_name: friendlyName, issuer: "Rullan-Borromeo Law" }, user.access); }
    catch {
      // Do not repeat an uncertain creation. A current provider read can show
      // the pending factor, but can never recover its one-time secret.
      let current;
      try { current = await verifyAccess(user.access); } catch {}
      if (current?.actor === user.actor && pendingFactors(current).some(f => f.friendly_name === friendlyName))
        throw publicProblem(409, "MFA_SETUP_RESTART_REQUIRED", "Setup started, but its QR code was not received. Check setup before starting again.");
      throw publicProblem(503, "MFA_SETUP_UNCERTAIN", "Setup could not be confirmed. Check setup before starting again.");
    }
    if (!result.ok) factorFailure(result, "enroll");
    const data = result.data, totp = data?.totp;
    requireThat(data?.type === "totp" && reference.test(data.id) &&
      typeof totp?.secret === "string" && /^[A-Z2-7]{16,256}={0,6}$/.test(totp.secret) &&
      typeof totp.qr_code === "string" && totp.qr_code.length > 0 && totp.qr_code.length <= 1048576 &&
      typeof totp.uri === "string" && totp.uri.startsWith("otpauth://totp/") && totp.uri.length <= 4096,
      503, "Authenticator setup could not be confirmed. Refresh its status before retrying.");
    const current = await verifyAccess(user.access);
    if (current.actor !== user.actor || current.sessionId !== user.sessionId || current.pendingFactorId !== data.id || verifiedTotp(current).length)
      throw publicProblem(409, "MFA_SETUP_CHANGED", "Authenticator setup changed. Refresh before continuing.");
    return { ...mfaState(current), factorId: data.id, qrCode: totp.qr_code, secret: totp.secret, uri: totp.uri };
  }
  async function verifyFactor(user, b, verifiedOnly = false) {
    requireThat(user.sessionId, 401, "Sign in again before verifying your authenticator.");
    const factorId = uuid(b.factorId);
    requireThat(typeof b.code === "string" && /^\d{6}$/.test(b.code), 400, "Enter the six-digit authenticator code.");
    const factor = user.factors.find(f => f.id === factorId && f.factor_type === "totp" &&
      (f.status === "verified" || !verifiedOnly && f.status === "unverified" && user.pendingFactorId === f.id));
    requireThat(factor, 403, "This authenticator is not available to the current sign-in session.");
    let challenge, result;
    try {
      challenge = await call("factors/" + factorId + "/challenge", {}, user.access);
      if (!challenge.ok) factorFailure(challenge, "verify");
      requireThat(reference.test(challenge.data?.id), 503, "Authenticator verification could not be started.");
      result = await call("factors/" + factorId + "/verify", { challenge_id: challenge.data.id, code: b.code }, user.access);
    } catch (error) {
      if (error.publicCode || error.status && error.status !== 503) throw error;
      throw publicProblem(503, "MFA_VERIFY_UNCERTAIN", "Authenticator verification could not be confirmed. Check your sign-in status before retrying.");
    }
    if (!result.ok) factorFailure(result, "verify");
    requireThat(typeof result.data?.access_token === "string", 503, "Authenticator verification could not be confirmed.");
    const current = await verifyAccess(result.data.access_token);
    requireThat(current.actor === user.actor && current.email === user.email && current.sessionId === user.sessionId &&
      hasMfa(current) && verifiedTotp(current).some(f => f.id === factorId), 401, "Authenticator verification did not establish the required session. Sign in again.");
    return { user: current, session: result.data };
  }
  return {
    identify,
    verifyAccess,
    async verifyProofMfa(access, b) {
      // Elevate only the existing email-proof session. The caller must retain
      // its bounded proof, never convert this result to a portal session.
      const result = await verifyFactor(await verifyAccess(access), b, true);
      return { user: result.user, access: result.user.access };
    },
    async action(req, op, b) {
      requireThat(
        cfg.authUrl && cfg.authKey && cfg.encryption,
        503,
        "Dedicated sign-in is unavailable.",
      );
      if (op === "auth.logout") return { cookie: sessionCookie("", 0) };
      if (op === "auth.mfa.enroll" || op === "auth.mfa.verify") {
        const user = await identify(req);
        if (op === "auth.mfa.enroll") return enroll(user, b);
        const result = await verifyFactor(user, b);
        return { state: "signed_in", ...save(result.session, result.user) };
      }
      if (op === "auth.password") {
        requireThat(
          typeof b.password === "string" &&
            b.password.length > 0 &&
            b.password.length <= 512,
          400,
          "Enter your password.",
        );
        const r = await call("token?grant_type=password", {
          email: email(b.email),
          password: b.password,
        });
        requireThat(
          r.ok && r.data.access_token,
          401,
          "Sign-in details were rejected.",
        );
        return save(r.data, await verifyAccess(r.data.access_token));
      }
      throw new Problem(404, "Unknown sign-in action.");
    },
  };
}
