import { createServer } from "node:http";
import { readScannerConfig } from "./config.mjs";
import { createClamdClient, requireFreshDefinitions } from "./clamd.mjs";
import { createScannerRepository } from "./repository.mjs";
import { scanNext, pause } from "./worker.mjs";
import { safeReason } from "./errors.mjs";

const log = (event, fields = {}) => process.stdout.write(JSON.stringify({
  at: new Date().toISOString(), event, ...fields,
}) + "\n");

async function main() {
  const cfg = readScannerConfig();
  // Validate every constructor before opening the health listener. A fatal
  // configuration error must exit, so the supervisor can restart the worker.
  const repository = createScannerRepository(cfg);
  const clamd = createClamdClient({ host: cfg.clamdHost, port: cfg.clamdPort,
    timeoutMs: cfg.clamdTimeoutMs });
  const controller = new AbortController();
  const signal = controller.signal;
  const stop = () => controller.abort();
  process.once("SIGTERM", stop); process.once("SIGINT", stop);
  const state = { ready: false, busy: false, lastCompletedAt: null, lastReason: null };
  const health = createServer((request, response) => {
    const path = request.url?.split("?")[0];
    const status = path === "/healthz" ? 200 : path === "/readyz" ? (state.ready ? 200 : 503) : 404;
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(path === "/readyz" ? state : { ok: status === 200 }));
  });
  await new Promise((resolve, reject) => {
    health.once("error", reject);
    health.listen(cfg.healthPort, "127.0.0.1", resolve);
  });
  let capabilitiesChecked = false;
  try {
    while (!signal.aborted) {
      try {
        if (!capabilitiesChecked) {
          await clamd.checkCapabilities({ signal });
          capabilitiesChecked = true;
        }
        requireFreshDefinitions(await clamd.version({ signal }), {
          maxAgeMs: cfg.definitionsMaxAgeMs,
        });
        state.ready = true; state.lastReason = null; state.busy = true;
        const result = await scanNext({ repository, clamd, signal,
          definitionsMaxAgeMs: cfg.definitionsMaxAgeMs });
        if (result) {
          state.lastCompletedAt = new Date().toISOString();
          log("document_scan_completed", { jobId: result.jobId, outcome: result.outcome });
        }
      } catch (error) {
        state.ready = false; state.lastReason = safeReason(error);
        if (!signal.aborted) log("document_scanner_unavailable", { reason: state.lastReason });
        if (cfg.once) process.exitCode = 1;
      } finally { state.busy = false; }
      if (cfg.once) break;
      await pause(cfg.pollIntervalMs, signal);
    }
  } finally {
    state.ready = false;
    await new Promise((resolve) => health.close(resolve));
    process.off("SIGTERM", stop); process.off("SIGINT", stop);
  }
}

main().catch((error) => {
  log("document_scanner_fatal", { reason: safeReason(error) });
  process.exitCode = 1;
});
