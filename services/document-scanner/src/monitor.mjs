import { safeReason, ScannerError } from "./errors.mjs";

const contentOutcomes = new Set(["encrypted_document", "scan_limit_exceeded", "scan_incomplete"]);
const iso = time => time == null ? null : new Date(time).toISOString();
const age = (now, time) => time == null ? null : Math.floor((now - time) / 1000);

// Process-local only. Deliberately accept no job, document, request, host or
// account identifiers. A completed error report is not a successful inspection.
export function createScannerMonitor({ pollIntervalMs, definitionsMaxAgeMs, now = Date.now }) {
  const counters = { polls: 0, empty: 0, clean: 0, infected: 0, integrity_blocked: 0,
    error: 0, pollFailures: 0, leaseLosses: 0, outages: 0, recoveries: 0 };
  let started = null, checkedAt = null, completedAt = null, definitions = null;
  let failureAt = null, lastReason = null, outage = null, everChecked = false;
  function failed(reason) {
    if (!outage) counters.outages++;
    outage = lastReason = reason;
    failureAt = now();
    if (reason === "lease_lost") counters.leaseLosses++;
  }
  return {
    begin() { started = now(); counters.polls++; },
    observed(timestamp) { definitions = Date.parse(timestamp); },
    finish(result) {
      started = null;
      checkedAt = now();
      everChecked = true;
      if (result === null) counters.empty++;
      else {
        if (!["clean", "infected", "integrity_blocked", "error"].includes(result?.outcome))
          throw new ScannerError("provider_invalid");
        counters[result.outcome]++;
        completedAt = checkedAt;
        if (result.outcome === "error") {
          const reason = safeReason(new ScannerError(result.reason));
          if (!contentOutcomes.has(reason)) { failed(reason); return; }
          failureAt = checkedAt;
          lastReason = reason;
        }
      }
      // An idle poll verifies provider/ClamD reachability. Never erase the
      // failure receipt or imply that a failed original was subsequently clean.
      if (outage) counters.recoveries++;
      outage = null;
    },
    fail(error) {
      started = null;
      counters.pollFailures++;
      failed(safeReason(error));
    },
    snapshot() {
      const at = now();
      const stalled = started !== null ? at - started > 300_000 :
        checkedAt !== null && at - checkedAt > Math.max(30_000, 3 * pollIntervalMs);
      const issue = outage || (stalled ? "poll_stalled" :
        !everChecked ? "starting" :
        !Number.isFinite(definitions) || at - definitions > definitionsMaxAgeMs ? "definitions_stale" :
        definitions - at > 60_000 || at < checkedAt ? "clock_changed" : null);
      return {
        observedAt: iso(at), ready: issue === null, busy: started !== null, issue,
        busySeconds: age(at, started), lastPollAt: iso(checkedAt),
        lastCompletedAt: iso(completedAt), lastFailureAt: iso(failureAt), lastReason,
        definitionsAgeSeconds: Number.isFinite(definitions) ? age(at, definitions) : null,
        counters: { ...counters },
      };
    },
  };
}

export function scannerHealth(monitor, path) {
  if (path === "/readyz") {
    const body = monitor.snapshot();
    return { status: body.ready ? 200 : 503, body };
  }
  if (path === "/healthz") return { status: 200, body: { ok: true } };
  return { status: 404, body: { ok: false } };
}
