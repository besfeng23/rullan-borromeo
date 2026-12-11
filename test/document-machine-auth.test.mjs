import test from "node:test";
import assert from "node:assert/strict";
import { createDocumentMachineAuth } from "../app/document-machine-auth.mjs";

const now = Date.parse("2026-12-09T08:00:00Z");
const id = "a0000000-0000-4000-8000-000000000001";
const cfg = { authUrl: "https://example.supabase.co", authKey: "sb_publishable_synthetic-public-key", machineUserId: id,
  machineEmail: "scanner@synthetic.example", machinePassword: "synthetic-not-a-real-password-123456" };
const token = (changes = {}) => "header." + Buffer.from(JSON.stringify({ sub: id, role: "authenticated",
  exp: now / 1000 + 3600, is_anonymous: false, ...changes })).toString("base64url") + ".synthetic-signature";
const response = (changes = {}) => ({ ok: true, status: 200, data: { access_token: token(), refresh_token: "synthetic-refresh",
  token_type: "bearer", expires_in: 3600, user: { id, is_anonymous: false, email_confirmed_at: "2026-12-09T00:00:00Z" }, ...changes } });

test("document machine authentication caches and coalesces exact-principal sessions", async () => {
  const calls = [];
  const auth = createDocumentMachineAuth(cfg, { now: () => now, provider: async (url, options) => {
    calls.push({ url, options }); await Promise.resolve(); return response();
  } });
  assert.deepEqual(await Promise.all([auth.getToken(), auth.getToken(), auth.getToken()]), [token(), token(), token()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, cfg.authUrl + "/auth/v1/token?grant_type=password");
  assert.deepEqual(JSON.parse(calls[0].options.body), { email: cfg.machineEmail, password: cfg.machinePassword });
  assert.equal(await auth.getToken(), token());
  assert.equal(calls.length, 1);
});

test("machine token refresh rotates sessions and a late unauthorized response does not invalidate a newer token", async () => {
  let clock = now;
  const next = token({ exp: now / 1000 + 7200 }), calls = [];
  const auth = createDocumentMachineAuth(cfg, { now: () => clock, provider: async (url) => {
    calls.push(url); return calls.length === 1 ? response() : response({ access_token: next, refresh_token: "rotated-refresh" });
  } });
  const old = await auth.getToken(); clock += 3550 * 1000;
  assert.equal(await auth.getToken(), next);
  assert.match(calls[1], /grant_type=refresh_token$/);
  auth.invalidate(old);
  assert.equal(await auth.getToken(), next);
  assert.equal(calls.length, 2);
});

test("revoked refresh session retries password once, while provider outage remains closed", async () => {
  const calls = [];
  const auth = createDocumentMachineAuth(cfg, { now: () => now, provider: async (url) => {
    calls.push(url); return calls.length === 2 ? { ok: false, status: 401, data: {} } : response();
  } });
  auth.invalidate(await auth.getToken());
  assert.equal(await auth.getToken(), token());
  assert.equal(calls.length, 3);
  assert.match(calls[1], /grant_type=refresh_token$/);
  assert.match(calls[2], /grant_type=password$/);
  let count = 0;
  const offline = createDocumentMachineAuth(cfg, { now: () => now, provider: async () => {
    count++; return count === 1 ? response() : { ok: false, status: 503, data: { secret: cfg.machinePassword } };
  } });
  offline.invalidate(await offline.getToken());
  await assert.rejects(offline.getToken(), (e) => e.status === 503 && !e.message.includes(cfg.machinePassword));
  assert.equal(count, 2);
});

test("machine auth rejects wrong, unverified, anonymous, privileged, malformed and expired identities", async () => {
  for (const changes of [
    { user: { id: "b0000000-0000-4000-8000-000000000001", is_anonymous: false, confirmed_at: "yes" } },
    { user: { id, is_anonymous: false } }, { user: { id, is_anonymous: true, confirmed_at: "yes" } },
    { access_token: token({ sub: "b0000000-0000-4000-8000-000000000001" }) },
    { access_token: token({ role: "service_role" }) }, { access_token: token({ exp: now / 1000 + 30 }) },
    { access_token: "broken" }, { refresh_token: "" }, { expires_in: 0 },
  ]) {
    const auth = createDocumentMachineAuth(cfg, { now: () => now, provider: async () => response(changes) });
    await assert.rejects(auth.getToken(), (e) => e.status === 503);
  }
  for (const changes of [{ authUrl: "http://example.supabase.co" }, { authUrl: "https://attacker.example" },
    { machineUserId: "not-a-uuid" }, { machinePassword: "short" }, { machineEmail: "invalid" },
    { authKey: "sb_secret_synthetic-must-be-rejected" }, { authKey: token({ role: "service_role" }) }]) {
    assert.throws(() => createDocumentMachineAuth({ ...cfg, ...changes }), (e) => e.status === 503);
  }
});
