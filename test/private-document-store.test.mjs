import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createPrivateDocumentStore, documentStorageConfiguration } from "../app/private-document-store.mjs";
import { documentAction, documentError } from "../app/portal-documents.mjs";

const id = "a0000000-0000-4000-8000-000000000001", objectId = "a0000000-0000-4000-8000-000000000002";
const content = Buffer.from("%PDF-1.7\nSynthetic private object fixture\n%%EOF\n");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ownerId = "a0000000-0000-4000-8000-000000000003", caseId = "a0000000-0000-4000-8000-000000000004";
const prefix = `live/${ownerId}/${caseId}/${id}`;
const bucket = "calibugan-private-originals", path = prefix + "/original-" + hash(content);
const stagingBucket = "calibugan-private-staging";
const stagingPath = prefix + "/parts/0-" + hash(content);
const cfg = { authUrl: "https://example.supabase.co", authKey: "synthetic-public-key" };
const leaseToken = "a".repeat(64), leaseExpiresAt = new Date(Date.now() + 300000).toISOString();
const info = (target, size) => ({ id: target.objectId || objectId, name: target.path, bucket_id: target.bucket,
  size, version: "synthetic-immutable-version", etag: "synthetic-etag", last_modified: "2026-12-09T00:00:00Z" });
const part = { storage: "object", index: 0, bucket, path, objectId, sha256: hash(content), bytes: content.length,
  offset: 0, totalBytes: content.length, fullSha256: hash(content) };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

function fixture({ actual = content, changedInfo = false, range = true, duplicate = false, rpcResult } = {}) {
  const requests = [], rpcCalls = [], objects = new Map(), headers = [];
  let infos = 0;
  const auth = { getToken: async () => "synthetic-machine-token", invalidate() {} };
  const store = createPrivateDocumentStore(cfg, { auth,
    provider: async (url, options) => {
      rpcCalls.push({ name: url.split("_").slice(-3).join("_"), url, args: JSON.parse(options.body) });
      return { ok: true, status: 200, data: rpcResult || (url.endsWith("attest_document_read")?leaseToken: url.endsWith("object_part_commit")
        ? { id, index: 0, received: true, path: "must-not-leak" }
        : { id, state: "complete", availability: "quarantined", path: "must-not-leak" }) };
    },
    fetchImpl: async (url, options) => {
      requests.push({ url, method: options.method || "GET" }); headers.push(options.headers);
      const objectBucket = url.includes(stagingBucket + "/") ? stagingBucket : bucket;
      const objectPath = url.split(objectBucket + "/")[1];
      if (url.includes("/object/info/authenticated/")) {
        infos++;
        return json({ ...info({ bucket: objectBucket, path: objectPath }, (objects.get(objectPath) || content).length),
          ...(changedInfo && infos > 1 ? { etag: "changed" } : {}) });
      }
      if (options.method === "POST") {
        assert.equal(options.headers["x-upsert"], "false");
        objects.set(objectPath, Buffer.from(options.body));
        return duplicate ? json({ code: "Duplicate", statusCode: "409" }, 400) : json({ Id: objectId });
      }
      const bytes = objects.get(objectPath) || actual;
      if (options.headers.Range && range) return new Response(bytes, { status: 206,
        headers: { "content-length": String(bytes.length), "content-range": `bytes 0-${bytes.length - 1}/${bytes.length}` } });
      return new Response(bytes, { status: 200, headers: { "content-length": String(bytes.length) } });
    },
  });
  return { store, requests, rpcCalls, headers };
}

test("object download verifies stored identity and exact range, then rechecks permission before returning bytes", async () => {
  const f = fixture(); let checks = 0;
  const result = await f.store.downloadPart({ rpc: async () => { checks++; return part; }, name: "document_part",
    args: { s: "live", release: id, part_index: 0 }, descriptor: part });
  assert.deepEqual(result, { index: 0, bytes: content.length, sha256: hash(content), base64: content.toString("base64") });
  assert.equal(checks, 1);
  assert.equal(f.requests.length, 3);
  assert.ok(f.headers.every((h) => h.Authorization === "Bearer synthetic-machine-token"));
  assert.ok(!JSON.stringify(result).includes(path));
  assert.ok(!JSON.stringify(result).includes("synthetic-machine-token"));
});

test("revocation during object download, corruption and replacement fail closed", async () => {
  await assert.rejects(fixture().store.downloadPart({ rpc: async () => null, name: "document_part",
    args: { part_index: 0 }, descriptor: part }), (e) => e.status === 404);
  for (const f of [fixture({ actual: Buffer.from(content.toString().replace("Synthetic", "Changed__")) }), fixture({ changedInfo: true })]) {
    await assert.rejects(f.store.downloadPart({ rpc: async () => part, name: "document_part", args: { part_index: 0 }, descriptor: part }),
      (e) => e.publicCode === "DOCUMENT_INTEGRITY_BLOCKED");
  }
  await assert.rejects(fixture().store.downloadPart({ rpc: async () => ({ ...part, fullSha256: "a".repeat(64) }),
    name: "document_part", args: { part_index: 0 }, descriptor: part }), (e) => e.status === 409);
});

test("object download rejects forged locations, malformed byte ranges and wrong requested index before storage I/O", async () => {
  for (const changes of [{ bucket: "public" }, { path: "https://attacker.example/secret" },
    { path: "originals/../secret" }, { index: 1 }, { offset: -1 }, { totalBytes: 999999999 },
    { bytes: 999 }, { objectId: "forged" }, { fullSha256: "bad" }]) {
    const f = fixture();
    await assert.rejects(f.store.downloadPart({ rpc: async () => part, name: "document_part",
      args: { part_index: 0 }, descriptor: { ...part, ...changes } }), (e) => e.status === 409);
    assert.equal(f.requests.length, 0);
  }
});

test("immutable part writes verify stored bytes before trusted commit and exact duplicate upload is safe", async () => {
  for (const duplicate of [false, true]) {
    const f = fixture({ duplicate });
    const result = await f.store.uploadPart({ scope: "live", id, index: 0, bytes: content,
      rpc: async (name, args) => {
        assert.equal(name, "object_part_prepare");
        assert.deepEqual(args, { s: "live", target: id, idx: 0, bytes: content.length, sha256: hash(content) });
        return { id, index: 0, bytes: content.length, sha256: hash(content), bucket: stagingBucket,
          path: stagingPath, leaseToken, leaseExpiresAt, state: "pending" };
      } });
    assert.deepEqual(result, { id, index: 0, received: true });
    assert.equal(f.requests.length, 4);
    assert.equal(f.rpcCalls.length, 1);
    assert.equal(f.rpcCalls[0].args.observed_sha256, hash(content));
    assert.equal(f.rpcCalls[0].args.lease_token, leaseToken);
    assert.ok(!JSON.stringify(result).includes(leaseToken));
  }
});

test("finalization checks every immutable part and saved original, returning quarantine only", async () => {
  const f = fixture();
  const result = await f.store.complete({ scope: "live", id, rpc: async (name) => {
    assert.equal(name, "object_finalize_prepare");
    return { id, state: "finalizing", leaseToken, leaseExpiresAt, bucket, path, size: content.length,
      sha256: hash(content), mime: "application/pdf", parts: [{ index: 0, bucket: stagingBucket,
        path: stagingPath, objectId, bytes: content.length, sha256: hash(content) }] };
  } });
  assert.deepEqual(result, { id, state: "complete", availability: "quarantined" });
  assert.equal(f.rpcCalls.length, 1);
  assert.match(f.rpcCalls[0].url, /object_finalize_commit$/);
  assert.equal(f.requests.length, 7);
});

test("already committed finalization is replayed without rewriting, malformed manifests cannot commit", async () => {
  const f = fixture();
  assert.deepEqual(await f.store.complete({ scope: "live", id, rpc: async () => ({ id, state: "complete", availability: "quarantined", secret: "hidden" }) }),
    { id, state: "complete", availability: "quarantined" });
  assert.equal(f.requests.length, 0);
  await assert.rejects(f.store.complete({ scope: "live", id, rpc: async () => ({ id, state: "finalizing", leaseToken,
    leaseExpiresAt, bucket, path, size: content.length, sha256: hash(content), mime: "application/pdf", parts: [] }) }), (e) => e.status === 409);
  assert.equal(f.rpcCalls.length, 0);
});

test("existing public document operations route objects internally and do not expose provider metadata", async () => {
  const member = { scope: "live", role: "attorney" };
  const f = fixture();
  const result = await documentAction("office.file.part", { scope: "live", id, index: 0 }, {
    membership: member, objectStore: f.store, rpc: async () => part,
  });
  assert.deepEqual(Object.keys(result).sort(), ["base64", "bytes", "index", "sha256"]);
  await assert.rejects(documentAction("office.file.part", { scope: "live", id, index: 0 }, {
    membership: member, rpc: async () => part,
  }), (e) => e.status === 503);
  const started = await documentAction("office.upload.begin", { scope: "live", id, caseId: objectId,
    name: "synthetic.pdf", mime: "application/pdf", size: content.length, sha256: hash(content) }, {
    membership: member, rpc: async () => ({ id, state: "uploading", received: [], leaseToken, bucket, path }),
  });
  assert.deepEqual(started, { id, state: "uploading", received: [] });
});

test("capability configuration is opt-in and quarantine errors retain actionable public codes", () => {
  assert.equal(documentStorageConfiguration({}), null);
  assert.equal(documentStorageConfiguration({ CALIBUGAN_DOCUMENT_GATEWAY_USER_ID: id }).machineUserId, id);
  assert.equal(documentError("PDS01").publicCode, "DOCUMENT_SECURITY_PENDING");
  assert.equal(documentError("PDS02").publicCode, "DOCUMENT_INTEGRITY_BLOCKED");
});
