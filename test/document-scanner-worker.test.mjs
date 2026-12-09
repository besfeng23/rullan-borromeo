import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { processClaim, scanNext } from "../services/document-scanner/src/worker.mjs";
import { ScannerError } from "../services/document-scanner/src/errors.mjs";
import { ORIGINAL_BUCKET, POLICY_VERSION, PART_BYTES } from "../services/document-scanner/src/contract.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function fixture(bytes = Buffer.from("%PDF-1.7\nSynthetic scanner document\n%%EOF\n")) {
  const info = { engine: "ClamAV 1.4.7", definitionsVersion: "27100",
    definitionsUpdatedAt: new Date(Date.now() - 60_000).toISOString() };
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += PART_BYTES) {
    const part = bytes.subarray(offset, offset + PART_BYTES);
    parts.push({ index: parts.length, bytes: part.length, sha256: digest(part) });
  }
  const job = { jobId: randomUUID(), fileId: randomUUID(), objectId: randomUUID(),
    leaseToken: "b".repeat(64), leaseExpiresAt: new Date(Date.now() + 300_000).toISOString(),
    bucket: ORIGINAL_BUCKET, path: `${randomUUID()}/original`, size: bytes.length,
    sha256: digest(bytes), mime: "application/pdf", policyVersion: POLICY_VERSION, parts };
  const calls = { renew: 0, getOriginal: 0, binding: 0, scan: 0, complete: [] };
  const repository = {
    async claim() { return job; },
    async renew() { calls.renew++; return { leaseExpiresAt: new Date(Date.now() + 300_000).toISOString() }; },
    async getOriginal() {
      calls.getOriginal++;
      return { objectId: job.objectId, size: bytes.length,
        body: (async function* () {
          // Deliberately unrelated to the one-MiB logical part boundaries.
          for (let offset = 0; offset < bytes.length; offset += 17_077)
            yield bytes.subarray(offset, offset + 17_077);
        })(),
        async verifyBinding() { calls.binding++; },
      };
    },
    async complete(_job, input) {
      calls.complete.push(structuredClone(input));
      return { jobId: job.jobId, fileId: job.fileId, outcome: input.evidence.outcome, reportSha256: "c".repeat(64) };
    },
  };
  const clamd = {
    async version() { return info; },
    async scan(actual) {
      calls.scan++; assert.deepEqual(actual, bytes);
      return { outcome: "clean" };
    },
  };
  return { bytes, info, job, calls, repository, clamd };
}

test("Worker computes whole-original and per-part evidence from exactly the bytes it scans", async () => {
  const bytes = Buffer.alloc(PART_BYTES + 391, 0x41);
  bytes.write("%PDF-1.7\n");
  const f = fixture(bytes);
  const result = await processClaim(f.job, f);
  assert.equal(result.outcome, "clean");
  assert.equal(f.calls.scan, 1);
  assert.equal(f.calls.binding, 2);
  assert.equal(f.calls.renew, 1);
  const evidence = f.calls.complete[0].evidence;
  assert.equal(evidence.sha256, digest(f.bytes));
  assert.equal(evidence.bytes, f.bytes.length);
  assert.equal(evidence.objectId, f.job.objectId);
  assert.equal(evidence.policyVersion, POLICY_VERSION);
  assert.deepEqual(evidence.partHashes, f.job.parts);
  assert.equal(evidence.engine, "ClamAV 1.4.7");
});

test("Worker blocks a same-length corrupted original before invoking ClamD", async () => {
  const f = fixture();
  f.bytes[0] ^= 1;
  const result = await processClaim(f.job, f);
  assert.equal(result.outcome, "integrity_blocked");
  assert.equal(f.calls.scan, 0);
  const evidence = f.calls.complete[0].evidence;
  assert.equal(evidence.reason, "object_hash_mismatch");
  assert.equal(evidence.sha256, digest(f.bytes));
  assert.notEqual(evidence.sha256, f.job.sha256);
});

test("Worker rejects wrong logical part evidence even when the whole hash matches", async () => {
  const f = fixture();
  f.job.parts[0].sha256 = "a".repeat(64);
  await processClaim(f.job, f);
  assert.equal(f.calls.scan, 0);
  assert.equal(f.calls.complete[0].evidence.reason, "object_part_mismatch");
});

test("Worker independently rejects a MIME and byte-signature mismatch", async () => {
  const f = fixture(Buffer.from("not a PDF despite matching stored hashes"));
  await processClaim(f.job, f);
  assert.equal(f.calls.scan, 0);
  assert.equal(f.calls.complete[0].evidence.reason, "object_type_mismatch");
});

test("Worker bounds downloads and blocks short or oversized actual objects", async () => {
  for (const delta of [-1, 1]) {
    const f = fixture();
    f.repository.getOriginal = async () => ({ objectId: f.job.objectId, size: f.job.size,
      body: (async function* () { yield Buffer.alloc(f.job.size + delta); })(),
      async verifyBinding() {} });
    const result = await processClaim(f.job, f);
    assert.equal(result.outcome, "integrity_blocked");
    assert.equal(f.calls.scan, 0);
    assert.equal(f.calls.complete[0].evidence.bytes, f.job.size + delta);
  }
});

test("Worker blocks an object that changes after a successful scan", async () => {
  const f = fixture();
  const get = f.repository.getOriginal;
  f.repository.getOriginal = async () => {
    const original = await get();
    original.verifyBinding = async () => {
      if (++f.calls.binding === 2) throw new ScannerError("object_binding_mismatch");
    };
    return original;
  };
  const result = await processClaim(f.job, f);
  assert.equal(f.calls.scan, 1);
  assert.equal(result.outcome, "integrity_blocked");
});

test("Worker never substitutes expected hashes or engine metadata on upstream failure", async () => {
  const f = fixture();
  f.clamd.version = async () => { throw new Error("secret-token and private object path"); };
  await processClaim(f.job, f);
  const evidence = f.calls.complete[0].evidence;
  assert.equal(evidence.outcome, "error");
  assert.equal(evidence.sha256, null);
  assert.equal(evidence.bytes, null);
  assert.equal(evidence.engine, null);
  assert.equal(evidence.definitionsVersion, null);
  assert.equal(evidence.reason, "worker_failure");
  assert.ok(!JSON.stringify(evidence).includes("secret-token"));
});

test("Worker blocks stale definitions before retrieving any original", async () => {
  const f = fixture();
  f.info.definitionsUpdatedAt = new Date(Date.now() - 49 * 3600_000).toISOString();
  await processClaim(f.job, f);
  assert.equal(f.calls.getOriginal, 0);
  assert.equal(f.calls.scan, 0);
  assert.equal(f.calls.complete[0].evidence.reason, "definitions_stale");
});

test("Worker will not attribute a scan to definitions that changed during processing", async () => {
  const f = fixture();
  let versions = 0;
  f.clamd.version = async () => ({ ...f.info, definitionsVersion: String(27100 + versions++) });
  await processClaim(f.job, f);
  assert.equal(f.calls.complete[0].evidence.outcome, "error");
  assert.equal(f.calls.complete[0].evidence.reason, "definitions_changed");
});

test("Worker records infected and encrypted outcomes without a clean fallback", async () => {
  for (const result of [
    { outcome: "infected", reason: "malware_detected" },
    { outcome: "error", reason: "encrypted_document" },
    { outcome: "error", reason: "scan_limit_exceeded" },
  ]) {
    const f = fixture();
    f.clamd.scan = async () => result;
    await processClaim(f.job, f);
    assert.equal(f.calls.complete[0].evidence.outcome, result.outcome);
    assert.equal(f.calls.complete[0].evidence.reason, result.reason);
  }
});

test("Worker renews leases while scanning and serializes renewal before completion", async () => {
  const f = fixture();
  let renewalInFlight = false;
  f.repository.renew = async () => {
    assert.equal(renewalInFlight, false);
    renewalInFlight = true; f.calls.renew++;
    await new Promise((resolve) => setTimeout(resolve, 2));
    renewalInFlight = false;
    return { leaseExpiresAt: new Date(Date.now() + 300_000).toISOString() };
  };
  f.clamd.scan = async () => {
    await new Promise((resolve) => setTimeout(resolve, 70));
    return { outcome: "clean" };
  };
  const complete = f.repository.complete;
  f.repository.complete = async (...args) => {
    assert.equal(renewalInFlight, false);
    return complete(...args);
  };
  await processClaim(f.job, { ...f, renewalIntervalMs: 10 });
  assert.ok(f.calls.renew >= 2);
  assert.equal(f.calls.complete.length, 1);
});

test("Worker cancels a scan after failed lease renewal and never completes it", async () => {
  const f = fixture();
  f.repository.renew = async () => { throw new Error("lease reclaimed"); };
  f.clamd.scan = async (_bytes, { signal }) => {
    await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
    return { outcome: "clean" };
  };
  await assert.rejects(processClaim(f.job, { ...f, renewalIntervalMs: 10 }), { code: "lease_lost" });
  assert.equal(f.calls.complete.length, 0);
});

test("Worker refuses completion when the lease deadline passes even without a renewal error", async () => {
  const f = fixture();
  let clock = Date.now();
  f.clamd.scan = async () => { clock += 301_000; return { outcome: "clean" }; };
  await assert.rejects(processClaim(f.job, { ...f, now: () => clock }), { code: "lease_lost" });
  assert.equal(f.calls.complete.length, 0);
});

test("Completion retries reuse the exact command and immutable evidence after a lost response", async () => {
  const f = fixture();
  const complete = f.repository.complete;
  let attempts = 0;
  f.repository.complete = async (...args) => {
    const result = await complete(...args);
    if (attempts++ === 0) throw new ScannerError("provider_unavailable", { retryable: true });
    return result;
  };
  await processClaim(f.job, f);
  assert.equal(f.calls.complete.length, 2);
  assert.deepEqual(f.calls.complete[0], f.calls.complete[1]);
});

test("A denied completion cannot be followed by an invented error completion", async () => {
  const f = fixture();
  let attempts = 0;
  f.repository.complete = async () => { attempts++; throw new ScannerError("provider_denied"); };
  await assert.rejects(processClaim(f.job, f), { code: "provider_denied" });
  assert.equal(attempts, 1);
});

test("Malformed bindings and idle queues never obtain or scan document bytes", async () => {
  const f = fixture();
  f.job.path = "../other-original";
  await assert.rejects(processClaim(f.job, f), { code: "job_invalid" });
  assert.equal(f.calls.getOriginal, 0);
  f.repository.claim = async () => null;
  assert.equal(await scanNext(f), null);
});

test("Worker rejects a missing, mismatched or incomplete result receipt", async () => {
  for (const change of [{ jobId: randomUUID() }, { fileId: randomUUID() },
    { reportSha256: null }, { outcome: "error" }, { outcome: undefined }]) {
    const f = fixture(), complete = f.repository.complete;
    f.repository.complete = async (...args) => ({ ...await complete(...args), ...change });
    await assert.rejects(processClaim(f.job, f), { code: "provider_invalid" });
    assert.equal(f.calls.complete.length, 1);
  }
});
