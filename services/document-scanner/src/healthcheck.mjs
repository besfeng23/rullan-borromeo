try {
  const port = process.env.SCANNER_HEALTH_PORT ?? "8787";
  if (!/^\d+$/.test(port) || +port < 1024 || +port > 65535) throw Error();
  const response = await fetch(`http://127.0.0.1:${port}/readyz`, {
    signal: AbortSignal.timeout(3000), redirect: "error",
  });
  const state = await response.json();
  if (typeof state?.ready !== "boolean" || typeof state.busy !== "boolean" ||
      (state.ready ? response.status !== 200 : response.status !== 503)) throw Error();
  if (process.argv[2] === "--snapshot") {
    // Export only the fields the offline rehearsal consumes. Do not relay
    // arbitrary response text if the listener belongs to a different service.
    const date = v => v === null ? null : new Date(v).toISOString();
    const count = n => {
      if (!Number.isSafeInteger(n) || n < 0) throw Error();
      return n;
    };
    const counters = {};
    for (const key of ["polls", "empty", "clean", "infected", "integrity_blocked",
      "error", "pollFailures", "leaseLosses", "outages", "recoveries"]) {
      counters[key] = count(state.counters[key]);
    }
    process.stdout.write(JSON.stringify({
      observedAt: date(state.observedAt), ready: state.ready, busy: state.busy,
      lastPollAt: date(state.lastPollAt),
      issue: state.issue === null ? null : "worker_unavailable",
      definitionsAgeSeconds: state.definitionsAgeSeconds === null ? null :
        count(state.definitionsAgeSeconds), counters,
    }) + "\n");
  }
  process.exitCode = response.ok && state.ready ? 0 : 1;
} catch { process.exitCode = 1; }
