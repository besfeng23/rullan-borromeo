import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

async function unusedPort() {
  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

test("Fatal machine/ClamD constructor configuration exits instead of retaining a health listener", async () => {
  const dir = await mkdtemp(join(tmpdir(), "calibugan-scanner-startup-"));
  const password = "synthetic-runtime-password-not-a-provider-secret";
  const passwordFile = join(dir, "password");
  await writeFile(passwordFile, password, { mode: 0o600 });
  const base = {
    TZ: "UTC", SUPABASE_URL: "https://synthetic.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_synthetic",
    CALIBUGAN_SCANNER_USER_ID: "10000000-0000-0000-0000-000000000003",
    CALIBUGAN_SCANNER_EMAIL: "synthetic-scanner@example.test",
    CALIBUGAN_SCANNER_PASSWORD_FILE: passwordFile,
    CLAMD_HOST: "clamd",
  };
  try {
    for (const override of [{ SUPABASE_URL: "https://invalid.example" }, { CLAMD_HOST: "" }]) {
      const env = { ...base, SCANNER_HEALTH_PORT: String(await unusedPort()), ...override };
      const result = await new Promise((resolve) => execFile(process.execPath,
        ["services/document-scanner/src/main.mjs"], {
          cwd: fileURLToPath(new URL("../", import.meta.url)), env,
          timeout: 5000, killSignal: "SIGKILL", maxBuffer: 16 * 1024,
        }, (error, stdout, stderr) => resolve({ error, stdout, stderr })));
      assert.equal(result.error?.killed, false, "the worker must exit without its supervisor killing a leaked listener");
      assert.equal(result.error?.code, 1);
      assert.match(result.stdout, /document_scanner_fatal/);
      assert.ok(!result.stdout.includes(password));
      assert.ok(!result.stderr.includes(password));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("A stopped ClamD fails worker readiness while the private health listener remains live", async t => {
  const dir = await mkdtemp(join(tmpdir(), "calibugan-loopback-"));
  const passwordFile = join(dir, "synthetic");
  await writeFile(passwordFile, "synthetic-only-no-provider-connection", { mode: 0o600 });
  const port = await unusedPort();
  let daemonPort = await unusedPort();
  while (daemonPort === port) daemonPort = await unusedPort();
  // Nothing listens on the daemon port. No machine authentication is attempted.
  const env = {
    TZ: "UTC", SUPABASE_URL: "https://synthetic.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_synthetic",
    CALIBUGAN_SCANNER_USER_ID: "10000000-0000-0000-0000-000000000003",
    CALIBUGAN_SCANNER_EMAIL: "synthetic-scanner@example.test",
    CALIBUGAN_SCANNER_PASSWORD_FILE: passwordFile, CLAMD_HOST: "127.0.0.1",
    CLAMD_PORT: String(daemonPort), SCANNER_HEALTH_PORT: String(port),
  };
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  const worker = execFile(process.execPath, ["services/document-scanner/src/main.mjs"],
    { cwd, env, timeout: 15_000, maxBuffer: 16384 });
  const finished = new Promise(resolve => worker.once("exit", resolve));
  t.after(async () => {
    worker.kill("SIGTERM");
    await finished;
    await rm(dir, { recursive: true, force: true });
  });
  const log = await new Promise((resolve, reject) => {
    worker.stdout.once("data", chunk => resolve(String(chunk)));
    worker.once("exit", () => reject(Error("Worker exited before reporting a dependency outage")));
  });
  assert.equal(JSON.parse(log.trim()).reason, "clamd_unavailable");
  assert.ok(!log.includes("synthetic"));
  const read = route => fetch("http://127.0.0.1:" + port + route,
    { signal: AbortSignal.timeout(2500), redirect: "error" });
  const live = await read("/healthz");
  assert.deepEqual(await live.json(), { ok: true });
  const response = await read("/readyz");
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const state = await response.json();
  assert.equal(state.ready, false);
  assert.equal(state.issue, "clamd_unavailable");
  assert.equal(state.counters.clean, 0);
  assert.ok(!JSON.stringify(state).includes("synthetic"));
  const probe = await new Promise(resolve => execFile(process.execPath,
    ["services/document-scanner/src/healthcheck.mjs", "--snapshot"],
    { cwd, env, timeout: 5000 }, (error, stdout) => resolve({ code:error?.code, stdout })));
  assert.equal(probe.code, 1);
  assert.equal(JSON.parse(probe.stdout).issue, "worker_unavailable");
});
