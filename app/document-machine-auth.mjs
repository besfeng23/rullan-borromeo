import { createHash } from "node:crypto";
import { Problem, providerJson } from "./common.mjs";

const uuidPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const unavailable = () => new Problem(503, "The document service is temporarily unavailable.");

// These are ordinary, dedicated Auth accounts registered by the database
// operator as gateway/scanner principals. They have no practice membership.
// A service-role key or a caller-provided identity is never accepted here.
export function createDocumentMachineAuth(cfg, { provider = providerJson, now = Date.now } = {}) {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(cfg?.authUrl || "") ||
      typeof cfg.authKey !== "string" || !cfg.authKey ||
      !uuidPattern.test(cfg.machineUserId || "") ||
      typeof cfg.machineEmail !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.machineEmail) ||
      typeof cfg.machinePassword !== "string" || cfg.machinePassword.length < 24) throw unavailable();
  try {
    const pieces = cfg.authKey.split(".");
    if (pieces.length === 3) {
      if (JSON.parse(Buffer.from(pieces[1], "base64url").toString("utf8")).role !== "anon") throw unavailable();
    } else if (!cfg.authKey.startsWith("sb_publishable_")) throw unavailable();
  } catch { throw unavailable(); }
  let cached = null, pending = null;
  const headers = { apikey: cfg.authKey, "Content-Type": "application/json" };

  function session(data) {
    try {
      if (!data || typeof data.access_token !== "string" || data.access_token.length > 16384 ||
          typeof data.refresh_token !== "string" || !data.refresh_token || data.refresh_token.length > 4096 ||
          data.token_type?.toLowerCase() !== "bearer" || data.user?.id !== cfg.machineUserId ||
          data.user?.is_anonymous !== false || !(data.user.email_confirmed_at || data.user.confirmed_at)) throw unavailable();
      const encoded = data.access_token.split(".");
      if (encoded.length !== 3) throw unavailable();
      // The token is returned by the exact HTTPS Auth origin. Parsing verifies
      // principal/expiry binding; it is not an independent JWT signature check.
      const claims = JSON.parse(Buffer.from(encoded[1], "base64url").toString("utf8"));
      const expiresAt = Number(claims.exp) * 1000;
      if (claims.sub !== cfg.machineUserId || claims.role !== "authenticated" ||
          claims.is_anonymous === true || !Number.isFinite(expiresAt) || expiresAt <= now() + 60000 ||
          !Number.isFinite(data.expires_in) || data.expires_in <= 60) throw unavailable();
      return { access: data.access_token, refresh: data.refresh_token,
        expiresAt: Math.min(expiresAt, now() + data.expires_in * 1000) };
    } catch { throw unavailable(); }
  }

  async function exchange(grant, body) {
    let result;
    try {
      result = await provider(cfg.authUrl + "/auth/v1/token?grant_type=" + grant,
        { method: "POST", headers, body: JSON.stringify(body) });
    } catch { throw unavailable(); }
    return result;
  }

  async function acquire() {
    if (cached?.refresh) {
      const result = await exchange("refresh_token", { refresh_token: cached.refresh });
      if (result.ok) return cached = session(result.data);
      if (![400, 401, 403].includes(result.status)) throw unavailable();
      cached = null;
    }
    const result = await exchange("password", { email: cfg.machineEmail, password: cfg.machinePassword });
    if (!result.ok) throw unavailable();
    return cached = session(result.data);
  }

  return Object.freeze({
    async getToken() {
      if (cached?.access && cached.expiresAt > now() + 60000) return cached.access;
      if (!pending) pending = acquire().finally(() => { pending = null; });
      return (await pending).access;
    },
    invalidate(access) {
      // A delayed 401 from an older request must not discard a newer session.
      if (cached && (!access || access === cached.access)) cached = { ...cached, access: null, expiresAt: 0 };
    },
  });
}

// Serverless handlers construct services per request. Reuse bounded instances
// inside a warm process so every one-MiB part does not trigger a password login.
// Neither the map key nor exceptions contain the credentials themselves.
const instances = new Map();
export function documentMachineAuth(cfg) {
  const key = createHash("sha256").update(JSON.stringify([
    cfg.authUrl, cfg.authKey, cfg.machineUserId, cfg.machineEmail, cfg.machinePassword,
  ])).digest("hex");
  if (!instances.has(key)) {
    if (instances.size >= 8) instances.delete(instances.keys().next().value);
    instances.set(key, createDocumentMachineAuth(cfg));
  }
  return instances.get(key);
}
