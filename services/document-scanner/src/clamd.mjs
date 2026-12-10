import { createConnection } from "node:net";
import { ScannerError, checkAborted, failUnless } from "./errors.mjs";

export const MAX_ORIGINAL_BYTES = 25 * 1024 * 1024;
export const MAX_DEFINITIONS_AGE_MS = 48 * 60 * 60 * 1000;

// ClamD VERSION renders its database timestamp in the daemon's local time.
// The supplied daemon deployment explicitly uses TZ=UTC. Other timezones are
// unsupported: guessing one would manufacture freshness evidence.
export function parseVersion(reply) {
  const match = /^ClamAV ([0-9]+\.[0-9]+\.[0-9]+(?:[-+.][A-Za-z0-9.-]+)?)\/([0-9]+)\/((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})$/.exec(reply.trim());
  failUnless(match, "clamd_bad_reply");
  const timestamp = Date.parse(`${match[3]} UTC`);
  failUnless(Number.isFinite(timestamp), "clamd_bad_reply");
  return Object.freeze({
    engine: `ClamAV ${match[1]}`,
    definitionsVersion: match[2],
    definitionsUpdatedAt: new Date(timestamp).toISOString(),
  });
}

export function requireFreshDefinitions(info, {
  now = Date.now(), maxAgeMs = MAX_DEFINITIONS_AGE_MS,
} = {}) {
  failUnless(Number.isFinite(maxAgeMs) && maxAgeMs > 0 &&
    maxAgeMs <= MAX_DEFINITIONS_AGE_MS, "configuration_invalid");
  const age = now - Date.parse(info.definitionsUpdatedAt);
  failUnless(Number.isFinite(age), "clamd_bad_reply");
  failUnless(age >= -60_000, "definitions_future");
  failUnless(age <= maxAgeMs, "definitions_stale");
  return info;
}

export function parseScanReply(reply) {
  if (reply === "stream: OK") return Object.freeze({ outcome: "clean" });
  const found = /^stream: ([^\r\n\0]{1,512}) FOUND$/.exec(reply);
  if (found) {
    if (/^Heuristics\.Encrypted(?:\.|$)/i.test(found[1])) {
      return Object.freeze({ outcome: "error", reason: "encrypted_document" });
    }
    if (/^Heuristics\.Limits\.Exceeded(?:\.|$)/i.test(found[1])) {
      return Object.freeze({ outcome: "error", reason: "scan_limit_exceeded" });
    }
    if (/^Heuristics\.(?:Broken|Malformed|Truncated)(?:\.|$)/i.test(found[1])) {
      return Object.freeze({ outcome: "error", reason: "scan_incomplete" });
    }
    return Object.freeze({ outcome: "infected", reason: "malware_detected" });
  }
  if (/^(?:INSTREAM size limit exceeded\.?|stream: .+) ERROR$/.test(reply)) {
    return Object.freeze({ outcome: "error", reason:
      /limit|maximum|exceed/i.test(reply) ? "scan_limit_exceeded" : "clamd_error" });
  }
  throw new ScannerError("clamd_bad_reply");
}

/** Real ClamD NUL-framed TCP transport; no shell process or filename command. */
export function createClamdClient({ host, port = 3310, timeoutMs = 120_000,
  maxBytes = MAX_ORIGINAL_BYTES, chunkBytes = 64 * 1024 } = {}) {
  failUnless(typeof host === "string" && host.length > 0 &&
    Number.isInteger(port) && port > 0 && port <= 65535 &&
    Number.isFinite(timeoutMs) && timeoutMs > 0 && timeoutMs <= 300_000 &&
    Number.isInteger(maxBytes) && maxBytes > 0 && maxBytes <= MAX_ORIGINAL_BYTES &&
    Number.isInteger(chunkBytes) && chunkBytes > 0 && chunkBytes <= 1024 * 1024,
  "configuration_invalid");

  async function exchange(command, bytes, signal) {
    checkAborted(signal);
    const socket = createConnection({ host, port });
    socket.setNoDelay(true);
    let responseBytes = 0, replyChunks = [], eofQueued = bytes === undefined;
    let resolveReply, rejectReply, resolveConnect, rejectConnect;
    const reply = new Promise((resolve, reject) => {
      resolveReply = resolve; rejectReply = reject;
    });
    const connected = new Promise((resolve, reject) => {
      resolveConnect = resolve; rejectConnect = reject;
    });
    // Handle failures even while another phase is awaiting a socket callback.
    reply.catch(() => {});
    connected.catch(() => {});
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      rejectReply(error); rejectConnect(error);
      socket.destroy();
    };
    const onAbort = () => fail(signal.reason instanceof ScannerError
      ? signal.reason : new ScannerError("worker_stopped"));
    const timer = setTimeout(() => fail(new ScannerError("clamd_timeout",
      { retryable: true })), timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    socket.once("connect", resolveConnect);
    socket.on("error", () => fail(new ScannerError("clamd_unavailable", { retryable: true })));
    socket.on("data", (chunk) => {
      if (settled) return;
      responseBytes += chunk.length;
      if (responseBytes > 8192) return fail(new ScannerError("clamd_bad_reply"));
      replyChunks.push(chunk);
      const all = Buffer.concat(replyChunks);
      const end = all.indexOf(0);
      if (end < 0) return;
      if (end !== all.length - 1) return fail(new ScannerError("clamd_bad_reply"));
      if (!eofQueued) return fail(new ScannerError("clamd_early_reply"));
      settled = true;
      resolveReply(all.subarray(0, end).toString("utf8"));
    });
    socket.once("close", () => {
      if (!settled) fail(new ScannerError("clamd_bad_reply"));
    });
    const write = (chunk) => new Promise((resolve, reject) => {
      if (socket.destroyed) return reject(new ScannerError("clamd_unavailable", { retryable: true }));
      socket.write(chunk, (error) => error
        ? reject(new ScannerError("clamd_unavailable", { retryable: true })) : resolve());
    });
    try {
      await connected;
      checkAborted(signal);
      await write(Buffer.from(`z${command}\0`));
      if (bytes !== undefined) {
        for (let offset = 0; offset < bytes.byteLength; offset += chunkBytes) {
          checkAborted(signal);
          const part = bytes.subarray(offset, offset + chunkBytes);
          const length = Buffer.allocUnsafe(4);
          length.writeUInt32BE(part.byteLength, 0);
          await write(length);
          await write(part);
        }
        eofQueued = true;
        await write(Buffer.alloc(4));
      }
      return await reply;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      socket.destroy();
      replyChunks = [];
    }
  }

  return Object.freeze({
    async version({ signal } = {}) {
      return parseVersion(await exchange("VERSION", undefined, signal));
    },
    async checkCapabilities({ signal } = {}) {
      const reply = await exchange("VERSIONCOMMANDS", undefined, signal);
      failUnless(/(?:^|\s)COMMANDS:\s[^\0]*\bINSTREAM\b/.test(reply), "clamd_unsupported");
    },
    async scan(bytes, { signal } = {}) {
      failUnless(bytes instanceof Uint8Array && bytes.byteLength > 0 &&
        bytes.byteLength <= maxBytes, "original_too_large");
      return parseScanReply(await exchange("INSTREAM", bytes, signal));
    },
  });
}
