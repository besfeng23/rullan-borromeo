import { createHash, randomUUID } from "node:crypto";
import { Problem, providerJson, requireThat } from "./common.mjs";
import { documentMachineAuth } from "./document-machine-auth.mjs";
import { DOCUMENT_LIMITS, documentError } from "./portal-documents.mjs";

const originalBucket = "calibugan-private-originals";
const stagingBucket = "calibugan-private-staging";
const hashPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const uuidSegment = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const objectPathPattern = new RegExp("^(?:review|live)/" + uuidSegment + "/" + uuidSegment + "/" + uuidSegment +
  "/(?:original-[a-f0-9]{64}|parts/(?:[0-9]|1[0-9]|2[0-4])-[a-f0-9]{64})$");
const checksum = (bytes) => createHash("sha256").update(bytes).digest("hex");
const unavailable = () => new Problem(503, "The private document service is temporarily unavailable.");
const integrity = () => Object.assign(new Problem(409, "The stored document could not be verified. It remains unavailable."),
  { publicCode: "DOCUMENT_INTEGRITY_BLOCKED" });
const publicCompletion = (r, id) => {
  requireThat(r?.id === id && r.state === "complete" && typeof r.availability === "string", 503,
    "The saved document could not be confirmed. Refresh before retrying.");
  return { id, state: "complete", availability: r.availability };
};

export function documentStorageConfiguration(env) {
  const values = [env.CALIBUGAN_DOCUMENT_GATEWAY_USER_ID, env.CALIBUGAN_DOCUMENT_GATEWAY_EMAIL,
    env.CALIBUGAN_DOCUMENT_GATEWAY_PASSWORD];
  if (values.every((v) => !v)) return null;
  // Partial rollout configuration fails closed when a document operation uses
  // it, without preventing unrelated sign-in or practice workflows.
  return { machineUserId: values[0], machineEmail: values[1], machinePassword: values[2] };
}

function location(x) {
  if (![originalBucket, stagingBucket].includes(x?.bucket) || typeof x.path !== "string" ||
      !objectPathPattern.test(x.path) || (x.objectId !== undefined && !uuidPattern.test(x.objectId))) throw integrity();
  if ((x.bucket === stagingBucket) !== x.path.includes("/parts/")) throw integrity();
  return x.bucket + "/" + x.path.split("/").map(encodeURIComponent).join("/");
}

function lease(x) {
  if (typeof x?.leaseToken !== "string" || !/^[a-zA-Z0-9_-]{32,256}$/.test(x.leaseToken) ||
      !Number.isFinite(Date.parse(x.leaseExpiresAt)) || Date.parse(x.leaseExpiresAt) <= Date.now()) throw unavailable();
}

async function boundedBytes(response, max) {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > max)) {
    await response.body?.cancel().catch(() => {});
    throw integrity();
  }
  if (!response.body) throw integrity();
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw integrity();
      chunks.push(Buffer.from(value));
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  return Buffer.concat(chunks, size);
}

function matchingInfo(info, target, bytes) {
  return info && uuidPattern.test(info.id) && (!target.objectId || info.id === target.objectId) &&
    info.bucket_id === target.bucket && info.name === target.path && info.size === bytes;
}

export function createPrivateDocumentStore(cfg, {
  auth = documentMachineAuth({ ...cfg, ...cfg.documentGateway }),
  fetchImpl = globalThis.fetch, provider = providerJson, commandId = randomUUID,
} = {}) {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(cfg.authUrl || "") || !cfg.authKey) throw unavailable();

  async function request(path, options = {}, signal) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const access = await auth.getToken();
      let response;
      try {
        response = await fetchImpl(cfg.authUrl + "/storage/v1/" + path, {
          ...options, redirect: "error", cache: "no-store",
          headers: { ...options.headers, apikey: cfg.authKey, Authorization: "Bearer " + access },
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
        });
      } catch { throw unavailable(); }
      if (response.status !== 401 || attempt === 1) return response;
      await response.body?.cancel().catch(() => {});
      auth.invalidate(access);
    }
    throw unavailable();
  }

  async function machineRpc(name, args) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const access = await auth.getToken();
      let result;
      try {
        result = await provider(cfg.authUrl + "/rest/v1/rpc/calibugan_portal_" + name, {
          method: "POST", headers: { apikey: cfg.authKey, Authorization: "Bearer " + access,
            "Content-Type": "application/json" }, body: JSON.stringify(args),
        });
      } catch { throw unavailable(); }
      if (result.ok) return result.data;
      if (result.status === 401 && attempt === 0) { auth.invalidate(access); continue; }
      const known = documentError(result.data?.code);
      if (known) throw known;
      throw unavailable();
    }
    throw unavailable();
  }

  async function info(target, expectedBytes, signal) {
    const response = await request("object/info/authenticated/" + location(target), {}, signal);
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw unavailable(); }
    let data;
    try { data = JSON.parse((await boundedBytes(response, 16384)).toString("utf8")); }
    catch { throw integrity(); }
    if (!matchingInfo(data, target, expectedBytes)) throw integrity();
    return data;
  }

  async function readObject(target, expectedBytes, expectedHash, signal, range) {
    if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > DOCUMENT_LIMITS.fileBytes ||
        !hashPattern.test(expectedHash)) throw integrity();
    const before = await info(target, range?.totalBytes || expectedBytes, signal);
    const headers = range ? { Range: `bytes=${range.offset}-${range.offset + expectedBytes - 1}` } : {};
    const response = await request("object/authenticated/" + location(target), { headers }, signal);
    const completeRange = range && range.offset === 0 && expectedBytes === range.totalBytes;
    if (!response.ok || (range && response.status !== 206 && !(response.status === 200 && completeRange))) {
      await response.body?.cancel().catch(() => {}); throw unavailable();
    }
    if (response.status === 206 && (!range || response.headers.get("content-range") !==
        `bytes ${range.offset}-${range.offset + expectedBytes - 1}/${range.totalBytes}`)) {
      await response.body?.cancel().catch(() => {}); throw integrity();
    }
    const bytes = await boundedBytes(response, expectedBytes);
    if (bytes.length !== expectedBytes || checksum(bytes) !== expectedHash) throw integrity();
    const after = await info({ ...target, objectId: before.id }, range?.totalBytes || expectedBytes, signal);
    for (const field of ["version", "etag", "last_modified"]) {
      if ((before[field] ?? null) !== (after[field] ?? null)) throw integrity();
    }
    return { bytes, objectId: before.id };
  }

  async function putObject(target, bytes, mime, signal) {
    const response = await request("object/" + location(target), {
      method: "POST", headers: { "Content-Type": mime, "x-upsert": "false", "cache-control": "0" }, body: bytes,
    }, signal);
    if (response.ok) { await response.body?.cancel().catch(() => {}); return; }
    let data;
    try { data = JSON.parse((await boundedBytes(response, 16384)).toString("utf8")); }
    catch { throw unavailable(); }
    // A retry may find the immutable object already written. The caller MUST
    // re-read and verify the exact bytes; duplicate status is never proof.
    if ((response.status === 409 || response.status === 400) &&
        (data.code === "Duplicate" || data.error === "Duplicate" || String(data.statusCode) === "409")) return;
    throw unavailable();
  }

  async function finalize(prepared, id, loadParts) {
    if (prepared?.state === "complete") return publicCompletion(prepared, id);
    lease(prepared); location(prepared);
    if (prepared.id !== id || !Number.isSafeInteger(prepared.size) || prepared.size < 1 ||
        prepared.size > DOCUMENT_LIMITS.fileBytes || !hashPattern.test(prepared.sha256) ||
        !["application/pdf", "image/png", "image/jpeg"].includes(prepared.mime)) throw integrity();
    const signal = AbortSignal.timeout(45000);
    const bytes = await loadParts(prepared, signal);
    const signatures = { "application/pdf": "255044462d", "image/png": "89504e470d0a1a0a", "image/jpeg": "ffd8ff" };
    const signature = signatures[prepared.mime];
    if (bytes.length !== prepared.size || checksum(bytes) !== prepared.sha256 ||
        bytes.toString("hex", 0, signature.length / 2) !== signature) throw integrity();
    await putObject(prepared, bytes, prepared.mime, signal);
    await readObject(prepared, prepared.size, prepared.sha256, signal);
    const result = await machineRpc("object_finalize_commit", {
      lease_token: prepared.leaseToken, observed_bytes: bytes.length,
      observed_sha256: checksum(bytes), command_id: commandId(),
    });
    return publicCompletion(result, id);
  }

  return Object.freeze({
    async enabled(rpc, scope) { return await rpc("object_mode", { s: scope }) === true; },

    async uploadPart({ rpc, scope, id, index, bytes }) {
      const sha256 = checksum(bytes);
      const prepared = await rpc("object_part_prepare", { s: scope, target: id, idx: index, bytes: bytes.length, sha256 });
      if (prepared?.id !== id || prepared.index !== index || prepared.bytes !== bytes.length ||
          prepared.sha256 !== sha256) throw integrity();
      if (prepared.state === "complete") return { id, index, received: true };
      lease(prepared); location(prepared);
      const signal = AbortSignal.timeout(30000);
      await putObject(prepared, bytes, "application/octet-stream", signal);
      const stored = await readObject(prepared, bytes.length, sha256, signal);
      const result = await machineRpc("object_part_commit", { lease_token: prepared.leaseToken,
        observed_bytes: stored.bytes.length, observed_sha256: checksum(stored.bytes), command_id: commandId() });
      if (result?.id !== id || result.index !== index || result.received !== true) throw unavailable();
      return { id, index, received: true };
    },

    async complete({ rpc, scope, id }) {
      const prepared = await rpc("object_finalize_prepare", { s: scope, target: id });
      return finalize(prepared, id, async (target, signal) => {
        const count = Math.ceil(target.size / DOCUMENT_LIMITS.chunkBytes);
        if (!Array.isArray(target.parts) || target.parts.length !== count) throw integrity();
        const chunks = new Array(count);
        // Bounded parallel reads keep a 25 MiB completion within a serverless
        // request while bounding memory. Host acceptance is required at rollout.
        for (let offset = 0; offset < count; offset += 4) {
          await Promise.all(target.parts.slice(offset, offset + 4).map(async (part, i) => {
            const index = offset + i, expected = Math.min(DOCUMENT_LIMITS.chunkBytes, target.size - index * DOCUMENT_LIMITS.chunkBytes);
            if (part.index !== index || part.bytes !== expected || !hashPattern.test(part.sha256) || !uuidPattern.test(part.objectId)) throw integrity();
            chunks[index] = (await readObject(part, expected, part.sha256, signal)).bytes;
          }));
        }
        return Buffer.concat(chunks, target.size);
      });
    },

    async attestText(id, bytes, sourceHash) {
      if(await machineRpc("attest_text_origin",{fid:id,digest:checksum(bytes),source_revision:sourceHash})!==true)throw integrity();
    },

    async downloadPart({ rpc, name, args, descriptor }) {
      const d = descriptor;
      if (d?.storage !== "object" || !Number.isSafeInteger(d.index) || d.index !== args.part_index ||
          d.offset !== d.index * DOCUMENT_LIMITS.chunkBytes || !Number.isSafeInteger(d.totalBytes) ||
          d.totalBytes < 1 || d.totalBytes > DOCUMENT_LIMITS.fileBytes ||
          d.bytes !== Math.min(DOCUMENT_LIMITS.chunkBytes, d.totalBytes - d.offset) ||
          !hashPattern.test(d.fullSha256) || !uuidPattern.test(d.objectId)) throw integrity();
      const stored = await readObject(d, d.bytes, d.sha256, AbortSignal.timeout(30000),
        { offset: d.offset, totalBytes: d.totalBytes });
      // A release revoked, membership removed or evidence expired while the
      // object was being fetched must prevent this part from leaving the server.
      const asRecipient = name === "document_part";
      const proof=await machineRpc("attest_document_read",{actor:d.actorId,s:args.s,target:asRecipient?args.release:args.target,
        as_recipient:asRecipient,object_id:d.objectId,idx:d.index,digest:d.sha256});
      if(!hashPattern.test(proof))throw unavailable();
      const current = await rpc("finish_document_read",{proof});
      if (!current) throw new Problem(404, "The document is unavailable or has been revoked.");
      for (const field of ["storage", "index", "bucket", "path", "objectId", "sha256", "bytes", "offset", "totalBytes", "fullSha256"]) {
        if (current[field] !== d[field]) throw integrity();
      }
      return { index: d.index, bytes: stored.bytes.length, sha256: checksum(stored.bytes), base64: stored.bytes.toString("base64") };
    },

    // Migration uses the same authenticated author and trusted finalizer path.
    // It copies the exact original and keeps old bytes and all release IDs.
    async migrate({ rpc, scope, id }) {
      const prepared = await rpc("object_migrate_prepare", { s: scope, target: id });
      return finalize(prepared, id, async (target, signal) => {
        const parts = target.source?.parts, count = Math.ceil(target.size / DOCUMENT_LIMITS.chunkBytes);
        if (target.source?.storage !== "database" || !Array.isArray(parts) || parts.length !== count) throw integrity();
        const chunks = [];
        for (let index = 0; index < count; index++) {
          signal.throwIfAborted();
          const expected = Math.min(DOCUMENT_LIMITS.chunkBytes, target.size - index * DOCUMENT_LIMITS.chunkBytes), part = parts[index];
          if (part.index !== index || part.bytes !== expected || !hashPattern.test(part.sha256)) throw integrity();
          const observed = await machineRpc("object_migrate_part", { lease_token: target.leaseToken, idx: index });
          if (observed?.index !== index || observed.bytes !== expected || observed.sha256 !== part.sha256 ||
              typeof observed.base64 !== "string" || observed.base64.length > Math.ceil(expected / 3) * 4 ||
              !/^[A-Za-z0-9+/]+={0,2}$/.test(observed.base64)) throw integrity();
          const bytes = Buffer.from(observed.base64, "base64");
          if (bytes.length !== expected || bytes.toString("base64") !== observed.base64 || checksum(bytes) !== part.sha256) throw integrity();
          chunks.push(bytes);
        }
        return Buffer.concat(chunks, target.size);
      });
    },
  });
}
