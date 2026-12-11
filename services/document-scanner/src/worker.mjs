import { createHash, randomUUID } from "node:crypto";
import { requireFreshDefinitions, MAX_DEFINITIONS_AGE_MS } from "./clamd.mjs";
import { validateClaim } from "./contract.mjs";
import { ScannerError, checkAborted, failUnless, safeReason } from "./errors.mjs";

function leaseFor(repository, job, { now, signal, renewalIntervalMs = 100_000 }) {
  const controller = new AbortController();
  let expires = Date.parse(job.leaseExpiresAt), renewalTimer, expiryTimer;
  let pending = null, heartbeatStopped = false, disposed = false;
  const lose = () => {
    if (!controller.signal.aborted) controller.abort(new ScannerError("lease_lost"));
  };
  const stop = () => {
    if (!controller.signal.aborted) controller.abort(new ScannerError("worker_stopped"));
  };
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  function check() {
    checkAborted(controller.signal);
    if (now() >= expires) { lose(); checkAborted(controller.signal); }
  }
  function armExpiry() {
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(lose, Math.max(0, expires - now()));
  }
  function schedule() {
    clearTimeout(renewalTimer);
    if (heartbeatStopped || disposed || controller.signal.aborted) return;
    const delay = Math.max(10, Math.min(renewalIntervalMs, (expires - now()) / 3));
    renewalTimer = setTimeout(() => { renew().catch(() => {}); }, delay);
  }
  async function renew() {
    if (pending) return pending;
    check();
    pending = (async () => {
      try {
        const result = await repository.renew(job, { signal: controller.signal });
        check();
        const next = Date.parse(result?.leaseExpiresAt);
        failUnless(Number.isFinite(next) && next > now(), "lease_lost");
        expires = next;
        armExpiry();
      } catch {
        lose();
        throw new ScannerError("lease_lost");
      } finally {
        pending = null;
        schedule();
      }
    })();
    return pending;
  }
  armExpiry(); schedule();
  return {
    signal: controller.signal, check,
    async prepareCompletion() {
      heartbeatStopped = true;
      clearTimeout(renewalTimer);
      if (pending) await pending;
      check();
      // Avoid a heartbeat racing the final SQL transition, and reserve a fresh
      // lease for the first completion request and its exact retries.
      await renew();
      check();
    },
    async close() {
      disposed = true; heartbeatStopped = true;
      clearTimeout(renewalTimer); clearTimeout(expiryTimer);
      signal?.removeEventListener("abort", stop);
      stop();
      if (pending) await pending.catch(() => {});
    },
  };
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Allocate only the approved original size. Network streaming never grows an
// unbounded accumulator, and the same exact Buffer is sent to ClamD INSTREAM.
async function readOriginal(body, job, signal) {
  const buffer = Buffer.alloc(job.size);
  let count = 0;
  try {
    failUnless(body && typeof body[Symbol.asyncIterator] === "function", "original_incomplete");
    for await (const chunk of body) {
      checkAborted(signal);
      failUnless(chunk instanceof Uint8Array, "original_incomplete");
      if (count + chunk.byteLength > job.size) {
        throw new ScannerError("object_size_mismatch", { measured: {
          sha256: null, bytes: count + chunk.byteLength, partHashes: [],
        } });
      }
      buffer.set(chunk, count);
      count += chunk.byteLength;
    }
    checkAborted(signal);
    if (count !== job.size) {
      throw new ScannerError("original_incomplete", { measured: {
        sha256: sha256(buffer.subarray(0, count)), bytes: count, partHashes: [],
      } });
    }
    let offset = 0;
    const partHashes = job.parts.map((part) => {
      const hash = sha256(buffer.subarray(offset, offset + part.bytes));
      offset += part.bytes;
      return { index: part.index, bytes: part.bytes, sha256: hash };
    });
    return { buffer, measured: { sha256: sha256(buffer), bytes: count, partHashes } };
  } catch (error) {
    buffer.fill(0);
    if (error instanceof ScannerError) throw error;
    checkAborted(signal);
    throw new ScannerError("storage_unavailable", { retryable: true });
  }
}

const INTEGRITY_CODES = new Set([
  "object_binding_mismatch", "object_size_mismatch", "object_hash_mismatch",
  "object_part_mismatch", "object_type_mismatch", "original_too_large", "original_incomplete",
]);

export async function processClaim(job, {
  repository, clamd, now = Date.now, signal, commandId = randomUUID(),
  definitionsMaxAgeMs = MAX_DEFINITIONS_AGE_MS, renewalIntervalMs,
} = {}) {
  validateClaim(job, now());
  checkAborted(signal);
  const lease = leaseFor(repository, job, { now, signal, renewalIntervalMs });
  let buffer, measured = { sha256: null, bytes: null, partHashes: [] }, info = null;
  let outcome = "error", reason;
  try {
    try {
      info = await clamd.version({ signal: lease.signal });
      requireFreshDefinitions(info, { now: now(), maxAgeMs: definitionsMaxAgeMs });
      lease.check();
      const original = await repository.getOriginal(job, { signal: lease.signal });
      failUnless(original.objectId === job.objectId && original.size === job.size &&
        typeof original.verifyBinding === "function", "object_binding_mismatch");
      ({ buffer, measured } = await readOriginal(original.body, job, lease.signal));
      failUnless(measured.sha256 === job.sha256, "object_hash_mismatch");
      failUnless(measured.partHashes.every((part, index) =>
        part.sha256 === job.parts[index].sha256), "object_part_mismatch");
      const signature = { "application/pdf": "255044462d",
        "image/png": "89504e470d0a1a0a", "image/jpeg": "ffd8ff" }[job.mime];
      failUnless(buffer.subarray(0, signature.length / 2).toString("hex") === signature,
        "object_type_mismatch");
      await original.verifyBinding();
      lease.check();
      const result = await clamd.scan(buffer, { signal: lease.signal });
      failUnless(["clean", "infected", "error"].includes(result?.outcome), "clamd_bad_reply");
      const after = await clamd.version({ signal: lease.signal });
      requireFreshDefinitions(after, { now: now(), maxAgeMs: definitionsMaxAgeMs });
      failUnless(after.engine === info.engine && after.definitionsVersion === info.definitionsVersion &&
        after.definitionsUpdatedAt === info.definitionsUpdatedAt, "definitions_changed");
      await original.verifyBinding();
      lease.check();
      outcome = result.outcome;
      if (result.reason) reason = safeReason(new ScannerError(result.reason));
    } catch (error) {
      lease.check(); // Losing authority never permits even a failure transition.
      if (error.measured) measured = error.measured;
      reason = safeReason(error);
      outcome = INTEGRITY_CODES.has(reason) ? "integrity_blocked" : "error";
    } finally {
      buffer?.fill(0);
    }

    const evidence = Object.freeze({
      outcome, sha256: measured.sha256, bytes: measured.bytes,
      objectId: job.objectId, policyVersion: job.policyVersion,
      engine: info?.engine ?? null,
      definitionsVersion: info?.definitionsVersion ?? null,
      definitionsUpdatedAt: info?.definitionsUpdatedAt ?? null,
      scannedAt: new Date(now()).toISOString(),
      ...(reason ? { reason } : {}),
      partHashes: Object.freeze(measured.partHashes.map((part) => Object.freeze(part))),
    });
    await lease.prepareCompletion();
    // One command ID and one immutable payload survive an ambiguous network
    // outcome. Never replace a possibly accepted clean result with an error.
    let completion;
    for (let attempt = 0; attempt < 3; attempt++) {
      checkAborted(signal);
      if (attempt === 0) lease.check();
      try {
        completion = await repository.complete(job, { commandId, evidence }, { signal });
        break;
      } catch (error) {
        if (!(error instanceof ScannerError) || !error.retryable || attempt === 2) throw error;
      }
    }
    failUnless(completion?.jobId === job.jobId && completion.outcome === outcome &&
      typeof completion.reportSha256 === "string" && /^[a-f0-9]{64}$/.test(completion.reportSha256) &&
      completion.fileId === job.fileId, "provider_invalid");
    return { jobId: job.jobId, outcome, reason, completion };
  } finally {
    await lease.close();
  }
}

export async function scanNext({ repository, clamd, ...options }) {
  const job = await repository.claim({ signal: options.signal });
  if (job === null) return null;
  return processClaim(job, { repository, clamd, ...options });
}

export function pause(milliseconds, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => { clearTimeout(timer); signal?.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, milliseconds);
    signal?.addEventListener("abort", finish, { once: true });
  });
}
