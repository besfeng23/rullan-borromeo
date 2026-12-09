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
