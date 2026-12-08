import {
  providerJson,
  requireThat,
  email,
  value,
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
    const result = await call("user", null, s.access);
    requireThat(
      result.ok && result.data.id && result.data.email_confirmed_at,
      401,
      "Sign in with a verified account.",
    );
    let claims;
    try {
      claims = JSON.parse(Buffer.from(s.access.split(".")[1], "base64url"));
    } catch {
      throw new Problem(401, "Invalid session.");
    }
    requireThat(
      claims.iss === cfg.authUrl + "/auth/v1" &&
        claims.sub === result.data.id &&
        claims.aud === "authenticated" &&
        claims.exp * 1000 > Date.now(),
      401,
      "Invalid session.",
    );
    return {
      actor: result.data.id,
      email: email(result.data.email),
      verified: true,
      stepup: claims.aal === "aal2",
      access: s.access,
      factors: (result.data.factors || [])
        .filter((x) => x.status === "verified" && x.factor_type === "totp")
        .map((x) => x.id),
    };
  }
  return {
    identify,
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
      if (op === "auth.code") {
        const r = await call("otp", {
          email: email(b.email),
          create_user: false,
        });
        requireThat(
          r.ok,
          429,
          "Sign-in code could not be requested. Try again later.",
        );
        return { message: "Enter the code from your email." };
      }
      if (op === "auth.verify") {
        const r = await call("verify", {
          email: email(b.email),
          token: value(b.code, 12, 6),
          type: "email",
        });
        requireThat(
          r.ok && r.data.access_token,
          401,
          "The code is invalid or expired.",
        );
        return save(r.data);
      }
      const u = await identify(req);
      if (op === "auth.enroll") {
        requireThat(!u.factors.length, 409, "Use your existing authenticator.");
        const r = await call(
          "factors",
          {
            factor_type: "totp",
            friendly_name: "Legal Platform " + Date.now(),
          },
          u.access,
        );
        requireThat(
          r.ok && r.data.totp?.secret,
          409,
          "Authenticator enrollment is unavailable.",
        );
        return { factor: r.data.id, setupKey: r.data.totp.secret };
      }
      if (op === "auth.mfa") {
        const id = value(b.factor || u.factors[0], 50);
        requireThat(
          /^[a-f\d-]{36}$/i.test(id),
          400,
          "Choose an authenticator.",
        );
        const challenge = await call(
          "factors/" + id + "/challenge",
          {},
          u.access,
        );
        requireThat(challenge.ok, 403, "Authenticator challenge failed.");
        const r = await call(
          "factors/" + id + "/verify",
          { challenge_id: challenge.data.id, code: value(b.code, 6, 6) },
          u.access,
        );
        requireThat(
          r.ok && r.data.access_token,
          403,
          "Authenticator code was rejected.",
        );
        return save(r.data);
      }
      throw new Problem(404, "Unknown sign-in action.");
    },
  };
}
