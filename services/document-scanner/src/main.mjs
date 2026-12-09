import { createServer } from "node:http";
import { readScannerConfig } from "./config.mjs";
import { createClamdClient, requireFreshDefinitions } from "./clamd.mjs";
import { createScannerRepository } from "./repository.mjs";
import { scanNext, pause } from "./worker.mjs";
import { createScannerMonitor, scannerHealth } from "./monitor.mjs";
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
  const monitor = createScannerMonitor(cfg);
  const health = createServer((request, response) => {
    const path = request.url?.split("?")[0];
    const { status, body } = scannerHealth(monitor, path);
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
  });
  await new Promise((resolve, reject) => {
    health.once("error", reject);
    health.listen(cfg.healthPort, "127.0.0.1", resolve);
  });
  let capabilitiesChecked = false;
  try {
    while (!signal.aborted) {
      monitor.begin();
      try {
        if (!capabilitiesChecked) {
          await clamd.checkCapabilities({ signal });
          capabilitiesChecked = true;
        }
        const version = requireFreshDefinitions(await clamd.version({ signal }), {
          maxAgeMs: cfg.definitionsMaxAgeMs,
        });
        monitor.observed(version.definitionsUpdatedAt);
        const result = await scanNext({ repository, clamd, signal,
          definitionsMaxAgeMs: cfg.definitionsMaxAgeMs });
        monitor.finish(result);
        if (result) log("document_scan_completed", { outcome: result.outcome, reason: result.reason });
        if (cfg.once && !monitor.snapshot().ready) process.exitCode = 1;
      } catch (error) {
        monitor.fail(error);
        capabilitiesChecked = false;
        if (!signal.aborted) log("document_scanner_unavailable", { reason: safeReason(error) });
        if (cfg.once) process.exitCode = 1;
      }
      if (cfg.once) break;
      await pause(cfg.pollIntervalMs, signal);
    }
  } finally {
    await new Promise((resolve) => health.close(resolve));
    process.off("SIGTERM", stop); process.off("SIGINT", stop);
  }
}

main().catch((error) => {
  log("document_scanner_fatal", { reason: safeReason(error) });
  process.exitCode = 1;
});
