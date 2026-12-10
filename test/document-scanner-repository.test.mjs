import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createScannerRepository } from "../services/document-scanner/src/repository.mjs";
import { readScannerConfig } from "../services/document-scanner/src/config.mjs";

const cfg = { authUrl: "https://synthetic.supabase.co", authKey: "sb_publishable_synthetic" };
const job = {
  jobId: "10000000-0000-0000-0000-000000000001", leaseToken: "b".repeat(64),
  objectId: "10000000-0000-0000-0000-000000000002",
  bucket: "calibugan-private-originals", path: "owner/original", size: 8,
  mime: "application/pdf",
};
const objectInfo = { id: job.objectId, bucket_id: job.bucket, name: job.path, size: job.size,
  content_type: job.mime, version: "v1", etag: "etag-1", content_encoding: null };
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json" },
});
const auth = { async getToken() { return "synthetic-normal-account-jwt"; }, invalidate() {} };

test("Scanner repository uses the exact authenticated RPC contracts with no client worker identity", async () => {
  const requests = [];
  const repository = createScannerRepository(cfg, { auth, fetchImpl: async (url, options) => {
    requests.push({ url, ...options }); return json({ jobId: job.jobId });
  } });
  await repository.claim();
  await repository.renew(job);
  await repository.complete(job, { commandId: "command", evidence: { outcome: "error" } });
  assert.deepEqual(requests.map((r) => new URL(r.url).pathname), [
    "/rest/v1/rpc/calibugan_portal_scan_claim",
    "/rest/v1/rpc/calibugan_portal_scan_renew",
    "/rest/v1/rpc/calibugan_portal_scan_complete",
  ]);
  assert.deepEqual(requests.map((r) => JSON.parse(r.body)), [
    {}, { job_id: job.jobId, lease_token: job.leaseToken },
    { job_id: job.jobId, lease_token: job.leaseToken, command_id: "command", evidence: { outcome: "error" } },
  ]);
  for (const request of requests) {
    assert.equal(request.headers.Authorization, "Bearer synthetic-normal-account-jwt");
    assert.equal(request.headers.apikey, cfg.authKey);
    assert.equal(request.redirect, "error");
    assert.equal(request.cache, "no-store");
    assert.ok(!request.body.includes("worker_id"));
  }
});

test("Scanner repository invalidates only the rejected JWT and retries one 401", async () => {
  let tokenCount = 0, requests = 0;
  const invalidated = [];
  const repository = createScannerRepository(cfg, {
    auth: { async getToken() { return `jwt-${++tokenCount}`; }, invalidate(token) { invalidated.push(token); } },
    fetchImpl: async () => ++requests === 1 ? json({ private: "not exposed" }, 401) : json(null),
  });
  assert.equal(await repository.claim(), null);
  assert.deepEqual(invalidated, ["jwt-1"]);
  assert.equal(requests, 2);
});

test("Scanner downloads through authenticated Storage and binds pre/post identity and version", async () => {
  const requests = [];
  let infos = 0;
  const repository = createScannerRepository(cfg, { auth, fetchImpl: async (url, options) => {
    requests.push({ url, options });
    if (url.includes("/object/info/")) { infos++; return json(objectInfo); }
    return new Response("%PDF-1.7", { headers: { "Content-Length": "8", "Content-Type": job.mime } });
  } });
  const original = await repository.getOriginal(job);
  assert.equal(original.objectId, job.objectId);
  assert.equal(original.size, 8);
  let bytes = 0;
  for await (const chunk of original.body) bytes += chunk.length;
  assert.equal(bytes, 8);
  await original.verifyBinding();
  assert.equal(infos, 2);
  assert.ok(requests.every((r) => !r.url.includes("/sign/") && !r.url.includes("/public/")));
  assert.equal(requests[1].options.headers["Accept-Encoding"], "identity");
});

test("Scanner detects provider identity, type and version changes and never trusts user_metadata.size", async () => {
  for (const override of [
    { id: "10000000-0000-0000-0000-000000000099" },
    { size: null, metadata: { size: 8 } },
    { content_type: "text/plain" },
    { content_encoding: "gzip" },
  ]) {
    const repository = createScannerRepository(cfg, { auth,
      fetchImpl: async () => json({ ...objectInfo, ...override }) });
    await assert.rejects(repository.getOriginal(job), { code: "object_binding_mismatch" });
  }
  let infos = 0;
  const repository = createScannerRepository(cfg, { auth, fetchImpl: async (url) => {
    if (url.includes("/object/info/")) return json({ ...objectInfo, version: `v${++infos}` });
    return new Response("%PDF-1.7");
  } });
  const original = await repository.getOriginal(job);
  await original.body.cancel();
  await assert.rejects(original.verifyBinding(), { code: "object_binding_mismatch" });
});

test("Provider bodies, tokens and private paths never enter scanner errors", async () => {
  for (const status of [403, 503]) {
    const repository = createScannerRepository(cfg, { auth,
      fetchImpl: async () => new Response("secret-token private-bucket/client-file", { status }) });
    await assert.rejects(repository.claim(), (error) => {
      assert.equal(error.message, status === 503 ? "provider_unavailable" : "provider_denied");
      assert.equal(error.retryable, status === 503);
      assert.ok(!error.message.includes("secret-token"));
      return true;
    });
  }
  const repository = createScannerRepository(cfg, { auth,
    fetchImpl: async () => new Response("x".repeat(128 * 1024 + 1)) });
  await assert.rejects(repository.claim(), { code: "provider_invalid" });
});

test("Transient Auth failure stays eligible for bounded retry and recovery uses the same principal", async () => {
  let attempts = 0;
  const repository = createScannerRepository(cfg, {
    auth: { async getToken() {
      if (++attempts === 1) throw Object.assign(new Error("synthetic upstream outage with sensitive details"), { status: 503 });
      return "same-synthetic-principal-jwt";
    }, invalidate() {} },
    fetchImpl: async (_url, options) => {
      assert.equal(options.headers.Authorization, "Bearer same-synthetic-principal-jwt");
      return json(null);
    },
  });
  await assert.rejects(repository.claim(), (error) => {
    assert.equal(error.code, "provider_unavailable");
    assert.equal(error.retryable, true);
    assert.ok(!error.message.includes("sensitive details"));
    return true;
  });
  assert.equal(await repository.claim(), null);
  const denied = createScannerRepository(cfg, {
    auth: { async getToken() { throw Object.assign(new Error("synthetic rejection"), { status: 401 }); } },
  });
  await assert.rejects(denied.claim(), (error) => error.code === "provider_denied" && !error.retryable);
});

test("Lost JSON response body permits exact completion replay; malformed JSON remains rejected", async () => {
  const commands = [];
  const repository = createScannerRepository(cfg, { auth, fetchImpl: async (_url, options) => {
    commands.push(options.body);
    if (commands.length === 1) return new Response(new ReadableStream({
      start(controller) { controller.error(new TypeError("synthetic connection lost after response headers")); },
    }));
    return json({ jobId: job.jobId, outcome: "clean", reportSha256: "a".repeat(64) });
  } });
  const completion = { commandId: "synthetic-completion", evidence: { outcome: "clean" } };
  await assert.rejects(repository.complete(job, completion),
    (error) => error.code === "provider_unavailable" && error.retryable);
  assert.equal((await repository.complete(job, completion)).outcome, "clean");
  assert.equal(commands[0], commands[1]);
  const invalid = createScannerRepository(cfg, { auth, fetchImpl: async () => new Response("{malformed-json") });
  await assert.rejects(invalid.claim(), (error) => error.code === "provider_invalid" && !error.retryable);
});

test("Scanner config requires dedicated principal secrets from files and caps definitions age", async () => {
  const dir = await mkdtemp(join(tmpdir(), "calibugan-scanner-config-"));
  const file = join(dir, "password");
  await writeFile(file, "synthetic-machine-password-at-least-24-characters\n", { mode: 0o600 });
  const env = {
    SUPABASE_URL: cfg.authUrl, SUPABASE_ANON_KEY: cfg.authKey,
    CALIBUGAN_SCANNER_USER_ID: "10000000-0000-0000-0000-000000000003",
    CALIBUGAN_SCANNER_EMAIL: "synthetic-scanner@example.test",
    CALIBUGAN_SCANNER_PASSWORD_FILE: file,
  };
  try {
    const result = readScannerConfig(env);
    assert.equal(result.machineEmail, env.CALIBUGAN_SCANNER_EMAIL);
    assert.equal(result.definitionsMaxAgeMs, 172800_000);
    assert.ok(!result.machinePassword.endsWith("\n"));
    assert.throws(() => readScannerConfig({ ...env, CALIBUGAN_SCANNER_PASSWORD: "conflicting-secret" }),
      { code: "configuration_invalid" });
    assert.throws(() => readScannerConfig({ ...env, SCANNER_DEFINITIONS_MAX_AGE_SECONDS: "172801" }),
      { code: "configuration_invalid" });
    assert.throws(() => readScannerConfig({ ...env, SUPABASE_ANON_KEY: "sb_secret_forbidden" }),
      { code: "configuration_invalid" });
    assert.throws(() => readScannerConfig({ ...env, CLAMD_TIMEZONE: "Asia/Manila" }),
      { code: "configuration_invalid" });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
