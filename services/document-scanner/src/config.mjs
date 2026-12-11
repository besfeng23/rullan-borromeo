import { readFileSync, statSync } from "node:fs";
import { failUnless, ScannerError } from "./errors.mjs";
import { MAX_DEFINITIONS_AGE_MS } from "./clamd.mjs";

function secret(env, name, { fileOnly = false } = {}) {
  const file = env[`${name}_FILE`];
  if (file && env[name]) throw new ScannerError("configuration_invalid");
  if (file) {
    try {
      const stat = statSync(file);
      failUnless(stat.isFile() && stat.size > 0 && stat.size <= 16 * 1024,
        "configuration_invalid");
      return readFileSync(file, "utf8").replace(/\r?\n$/, "");
    } catch { throw new ScannerError("configuration_invalid"); }
  }
  failUnless(!fileOnly && typeof env[name] === "string" && env[name].length > 0,
    "configuration_invalid");
  return env[name];
}

function integer(env, name, fallback, min, max) {
  const raw = env[name] ?? String(fallback);
  failUnless(/^\d+$/.test(raw), "configuration_invalid");
  const n = Number(raw);
  failUnless(Number.isSafeInteger(n) && n >= min && n <= max, "configuration_invalid");
  return n;
}

export function readScannerConfig(env = process.env) {
  const authUrl = env.SUPABASE_URL;
  let url;
  try { url = new URL(authUrl); } catch { throw new ScannerError("configuration_invalid"); }
  failUnless(url.protocol === "https:" && url.pathname === "/" &&
    !url.username && !url.password && !url.search && !url.hash, "configuration_invalid");
  const authKey = secret(env, "SUPABASE_ANON_KEY");
  failUnless(!authKey.startsWith("sb_secret_"), "configuration_invalid");
  if (authKey.split(".").length === 3) {
    try {
      failUnless(JSON.parse(Buffer.from(authKey.split(".")[1], "base64url")).role === "anon",
        "configuration_invalid");
    } catch { throw new ScannerError("configuration_invalid"); }
  } else {
    failUnless(authKey.startsWith("sb_publishable_"), "configuration_invalid");
  }
  const machineUserId = env.CALIBUGAN_SCANNER_USER_ID;
  failUnless(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(machineUserId ?? ""),
    "configuration_invalid");
  const machineEmail = secret(env, "CALIBUGAN_SCANNER_EMAIL");
  const machinePassword = secret(env, "CALIBUGAN_SCANNER_PASSWORD", { fileOnly: true });
  failUnless(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(machineEmail) &&
    machinePassword.length >= 24, "configuration_invalid");
  failUnless(!env.CLAMD_TIMEZONE || env.CLAMD_TIMEZONE === "UTC", "configuration_invalid");
  return Object.freeze({
    authUrl: url.origin, authKey, machineUserId, machineEmail, machinePassword,
    clamdHost: env.CLAMD_HOST ?? "clamd",
    clamdPort: integer(env, "CLAMD_PORT", 3310, 1, 65535),
    clamdTimeoutMs: integer(env, "CLAMD_TIMEOUT_MS", 120_000, 1000, 180_000),
    providerTimeoutMs: integer(env, "SCANNER_PROVIDER_TIMEOUT_MS", 120_000, 1000, 180_000),
    definitionsMaxAgeMs: integer(env, "SCANNER_DEFINITIONS_MAX_AGE_SECONDS",
      MAX_DEFINITIONS_AGE_MS / 1000, 3600, MAX_DEFINITIONS_AGE_MS / 1000) * 1000,
    pollIntervalMs: integer(env, "SCANNER_POLL_INTERVAL_MS", 5000, 1000, 60_000),
    healthPort: integer(env, "SCANNER_HEALTH_PORT", 8787, 1024, 65535),
    once: env.SCANNER_ONCE === "true",
  });
}
