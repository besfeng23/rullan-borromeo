import {
  providerJson,
  requireThat,
  email,
  seal,
  unseal,
  Problem,
} from "./common.mjs";
const cookie = "__Host-calibugan-portal";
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
  const save = (session) => ({
    cookie: sessionCookie(
      seal(
        cfg.encryption,
        {
          access: session.access_token,
          exp: Date.now() + Math.min(session.expires_in || 3600, 3600) * 1000,
        },
        cfg.origin,
      ),
    ),
  });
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
    requireThat(
      result.ok && result.data.id && result.data.email_confirmed_at && result.data.is_anonymous !== true,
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
        claims.exp * 1000 > Date.now(),
      401,
      "Invalid session.",
    );
    const metadata = result.data.user_metadata || {};
    const suppliedName = [metadata.display_name, metadata.full_name].find(v =>
      typeof v === "string" && v.trim().length > 0 && v.trim().length <= 120 && !/[\x00-\x1f\x7f]/.test(v));
    return {
      actor: result.data.id,
      email: email(result.data.email),
      verified: true,
      access,
      displayName: suppliedName?.trim() || "",
    };
  }
  return {
    identify,
    verifyAccess,
    async action(req, op, b) {
      requireThat(
        cfg.authUrl && cfg.authKey && cfg.encryption,
        503,
        "Dedicated sign-in is unavailable.",
      );
      if (op === "auth.logout") return { cookie: sessionCookie("", 0) };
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
        return save(r.data);
      }
      throw new Problem(404, "Unknown sign-in action.");
    },
  };
}
