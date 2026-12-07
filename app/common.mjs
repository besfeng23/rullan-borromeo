import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function requireThat(ok, status, message) {
  if (!ok) throw new Problem(status, message);
}
export function value(input, max = 180, min = 1) {
  requireThat(
    typeof input === "string" &&
      input.trim().length >= min &&
      input.trim().length <= max,
    400,
    "Check the required fields and their lengths.",
  );
  return input.trim();
}
export function email(input) {
  const s = value(input, 254).toLowerCase();
  requireThat(
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s),
    400,
    "Enter a valid email address.",
  );
  return s;
}
export function uuid(v) {
  requireThat(
    typeof v === "string" &&
      /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v),
    400,
    "Invalid record reference.",
  );
  return v;
}
export function choice(v, allowed) {
  requireThat(allowed.includes(v), 400, "Choose a listed option.");
  return v;
}
export const digest = (v) => createHash("sha256").update(v).digest("hex");
export const token = () => randomBytes(32).toString("base64url");
export function seal(key, obj, purpose) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(purpose));
  return Buffer.concat([
    iv,
    c.update(JSON.stringify(obj), "utf8"),
    c.final(),
    c.getAuthTag(),
  ]).toString("base64url");
}
export function unseal(key, payload, purpose) {
  try {
    const b = Buffer.from(payload, "base64url"),
      d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
    d.setAAD(Buffer.from(purpose));
    d.setAuthTag(b.subarray(-16));
    return JSON.parse(
      Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString(),
    );
  } catch {
    throw new Problem(401, "Sign in again.");
  }
}
export async function providerJson(url, options = {}) {
  let r;
  try {
    r = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
  } catch {
    throw new Problem(503, "Provider temporarily unavailable.");
  }
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}
