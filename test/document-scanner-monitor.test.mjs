import { test } from "node:test";
import assert from "node:assert/strict";
import { createScannerMonitor, scannerHealth } from "../services/document-scanner/src/monitor.mjs";
import { ScannerError } from "../services/document-scanner/src/errors.mjs";

function observer() {
  let now = Date.parse("2026-12-10T12:00:00Z");
  const monitor = createScannerMonitor({ now: () => now, pollIntervalMs: 5_000, definitionsMaxAgeMs: 3_600_000 });
  const ready = () => scannerHealth(monitor, "/readyz");
  function poll() { monitor.begin(); monitor.observed(new Date(now).toISOString()); }
  return { monitor, ready, poll, tick: ms => { now += ms; } };
}

test("The first dependency poll must finish, and a stuck or silent worker loses readiness", () => {
  const { monitor, ready, poll, tick } = observer();
  assert.equal(scannerHealth(monitor, "/healthz").status, 200);
  assert.equal(scannerHealth(monitor, "/unknown").status, 404);
  assert.equal(ready().status, 503);
  poll();
  assert.equal(ready().status, 503, "a daemon version alone does not verify a provider poll");
  monitor.finish(null);
  assert.equal(ready().status, 200);
  tick(31_000);
  assert.equal(ready().body.issue, "poll_stalled");
  poll();
  tick(300_001);
  assert.equal(ready().status, 503);
  assert.equal(ready().body.issue, "poll_stalled");
  assert.equal(ready().body.busySeconds, 300);
  monitor.fail(new ScannerError("lease_lost"));
  assert.equal(ready().body.counters.leaseLosses, 1);
  poll();
  monitor.finish(null);
  assert.equal(ready().status, 200);
  assert.equal(ready().body.counters.recoveries, 1);
  assert.equal(ready().body.lastReason, "lease_lost");
});

test("A completed dependency error, a blocked original and a recovered poll remain distinguishable", () => {
  const { monitor, ready, poll } = observer();
  poll();
  monitor.finish({ outcome: "error", reason: "storage_unavailable", jobId: "private-item" });
  assert.equal(ready().status, 503);
  assert.equal(ready().body.issue, "storage_unavailable");
  poll();
  monitor.fail(new Error("private-item: credentials, path, upstream error or personal name"));
  assert.equal(ready().body.lastReason, "worker_failure");
  assert.equal(ready().body.counters.outages, 1);
  poll();
  monitor.finish(null);
  assert.equal(ready().body.counters.error, 1);
  assert.equal(ready().body.counters.clean, 0);
  assert.equal(ready().body.counters.recoveries, 1);
  poll();
  monitor.finish({ outcome: "error", reason: "encrypted_document" });
  assert.equal(ready().status, 200);
  assert.equal(ready().body.counters.error, 2);
  assert.equal(ready().body.lastReason, "encrypted_document");
  for (const outcome of ["infected", "integrity_blocked", "clean"]) {
    poll();
    monitor.finish({ outcome, jobId: "private-item", completion: { reportSha256: "private-item" } });
    assert.equal(ready().body.counters[outcome], 1);
  }
  assert.ok(!JSON.stringify(ready()).includes("private-item"));
  poll();
  monitor.finish({ outcome: "error", reason: "private-item" });
  assert.equal(ready().body.issue, "worker_failure");
});

test("A stale definitions date or clock reversal invalidates an otherwise successful observation", () => {
  const { monitor, ready, tick, poll } = observer();
  poll(); tick(3_600_001); monitor.finish(null);
  assert.equal(ready().body.issue, "definitions_stale");
  poll(); monitor.finish(null); tick(-61_000);
  assert.equal(ready().body.issue, "clock_changed");
  assert.equal(ready().status, 503);
});
