import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { createHash } from "node:crypto";
import { createClamdClient, parseScanReply, parseVersion, requireFreshDefinitions,
  MAX_ORIGINAL_BYTES, MAX_DEFINITIONS_AGE_MS } from "../services/document-scanner/src/clamd.mjs";

// These tests speak the real ClamD wire protocol to a deterministic TCP double.
// They do not run ClamAV and are not evidence of actual malware detection.
async function daemon(handler, run) {
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket); socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    handler(socket);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await run({ host: "127.0.0.1", port: server.address().port, timeoutMs: 2000 });
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}

const version = "ClamAV 1.5.1/27100/Wed Dec  9 00:00:00 2026";

test("ClamD protocol sends NUL-framed VERSION and parses the daemon UTC definitions time", async () => {
  await daemon((socket) => socket.once("data", (chunk) => {
    assert.equal(chunk.toString(), "zVERSION\0");
    socket.write(version.slice(0, 12));
    setTimeout(() => socket.end(version.slice(12) + "\0"), 5);
  }), async (options) => {
    assert.deepEqual(await createClamdClient(options).version(), {
      engine: "ClamAV 1.5.1", definitionsVersion: "27100",
      definitionsUpdatedAt: "2026-12-09T00:00:00.000Z",
    });
  });
});

test("ClamD protocol checks INSTREAM capability", async () => {
  await daemon((socket) => socket.once("data", (chunk) => {
    assert.equal(chunk.toString(), "zVERSIONCOMMANDS\0");
    socket.end(version + "\nCOMMANDS: PING VERSION INSTREAM\0");
  }), async (options) => createClamdClient(options).checkCapabilities());
});

test("ClamD INSTREAM transmits all exact bytes with big-endian lengths and a zero terminator", async () => {
  const bytes = Buffer.alloc(153_917);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  let received;
  await daemon((socket) => {
    let pending = Buffer.alloc(0), command = false, terminated = false;
    const parts = [];
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      if (!command) {
        const end = pending.indexOf(0);
        if (end < 0) return;
        assert.equal(pending.subarray(0, end).toString(), "zINSTREAM");
        pending = pending.subarray(end + 1); command = true;
      }
      while (!terminated && pending.length >= 4) {
        const length = pending.readUInt32BE(0);
        if (pending.length < 4 + length) return;
        assert.ok(length <= 64 * 1024);
        pending = pending.subarray(4);
        if (length === 0) {
          terminated = true;
          assert.equal(pending.length, 0);
          received = Buffer.concat(parts);
          socket.end("stream: OK\0");
          return;
        }
        parts.push(Buffer.from(pending.subarray(0, length)));
        pending = pending.subarray(length);
      }
    });
  }, async (options) => {
    assert.deepEqual(await createClamdClient(options).scan(bytes), { outcome: "clean" });
  });
  assert.equal(received.length, bytes.length);
  assert.equal(createHash("sha256").update(received).digest("hex"),
    createHash("sha256").update(bytes).digest("hex"));
});

test("ClamD replies distinguish detection, encrypted files and exhausted scan limits", () => {
  assert.deepEqual(parseScanReply("stream: Win.Test FOUND"),
    { outcome: "infected", reason: "malware_detected" });
  assert.deepEqual(parseScanReply("stream: Heuristics.Encrypted.PDF FOUND"),
    { outcome: "error", reason: "encrypted_document" });
  assert.deepEqual(parseScanReply("stream: Heuristics.Limits.Exceeded.MaxRecursion FOUND"),
    { outcome: "error", reason: "scan_limit_exceeded" });
  assert.deepEqual(parseScanReply("INSTREAM size limit exceeded. ERROR"),
    { outcome: "error", reason: "scan_limit_exceeded" });
  assert.throws(() => parseScanReply("OK"), { code: "clamd_bad_reply" });
  assert.throws(() => parseScanReply("stream: OK\nstream: Bad FOUND"), { code: "clamd_bad_reply" });
});

test("ClamD rejects malformed or unfinished replies and limits reply allocation", async () => {
  for (const response of ["stream: OK", "a".repeat(8193) + "\0", "stream: OK\0extra"]) {
    await daemon((socket) => socket.once("data", () => socket.end(response)), async (options) => {
      await assert.rejects(createClamdClient(options).version(), { code: "clamd_bad_reply" });
    });
  }
});

test("ClamD timeout is absolute even when a daemon sends partial reply bytes", async () => {
  await daemon((socket) => {
    const timer = setInterval(() => socket.write("x"), 5);
    socket.on("close", () => clearInterval(timer));
  }, async (options) => {
    await assert.rejects(createClamdClient({ ...options, timeoutMs: 45 }).version(),
      { code: "clamd_timeout" });
  });
});

test("ClamD transport closes on cancellation and rejects originals over 25 MiB before connecting", async () => {
  await daemon(() => {}, async (options) => {
    const controller = new AbortController();
    const result = createClamdClient(options).version({ signal: controller.signal });
    controller.abort();
    await assert.rejects(result, { code: "worker_stopped" });
    await assert.rejects(createClamdClient(options).scan(Buffer.alloc(MAX_ORIGINAL_BYTES + 1)),
      { code: "original_too_large" });
  });
});

test("Definitions must be parseable, at most 48 hours old and not future-dated", () => {
  const info = parseVersion(version);
  const built = Date.parse(info.definitionsUpdatedAt);
  assert.equal(requireFreshDefinitions(info, { now: built + MAX_DEFINITIONS_AGE_MS }), info);
  assert.throws(() => requireFreshDefinitions(info, { now: built + MAX_DEFINITIONS_AGE_MS + 1 }),
    { code: "definitions_stale" });
  assert.throws(() => requireFreshDefinitions(info, { now: built - 61_000 }),
    { code: "definitions_future" });
  assert.throws(() => parseVersion("ClamAV unknown/unknown/unknown"), { code: "clamd_bad_reply" });
  assert.throws(() => requireFreshDefinitions(info, { now: built, maxAgeMs: MAX_DEFINITIONS_AGE_MS + 1 }),
    { code: "configuration_invalid" });
});
