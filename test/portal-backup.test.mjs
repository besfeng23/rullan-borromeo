import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRecoveryCopy, openRecoveryCopy, validateRecoverySnapshot, validateRecoveryPassphrase } from "../preview/portal-backup.js";
import { recoveryExport, recoveryError } from "../app/portal-recovery-bundle.mjs";

const owner = "70000000-0000-4000-8000-000000000001", caseId = "70000000-0000-4000-8000-000000000002", fileId = "70000000-0000-4000-8000-000000000003";
const at = "2026-12-08T00:00:00+00:00", passphrase = "A private recovery phrase 2026";
const bytes = Buffer.from("%PDF-1.7\nSynthetic confidential original\n%%EOF\n");
const sha256 = createHash("sha256").update(bytes).digest("hex");
function fixture() {
  const snapshot = {
    schemaVersion: 1, kind: "calibugan-matter-recovery", exportedAt: at, scope: "live", ownerId: owner,
    case: { id: caseId, scope: "live", owner_id: owner, recipient_id: null, file_ref: "SYNTHETIC-1", title: "Private synthetic title", category: "Synthetic", parties: "Fictional parties", summary: "Private synthetic narrative", stage: "pending_conflict", conflict_reason: null, engagement_reason: null, created_at: at, updated_at: at },
    work: [], entries: [], events: [], googleRefs: [], releases: [], releaseAudit: [],
    files: [{ id: fileId, scope: "live", owner_id: owner, case_id: caseId, name: "synthetic.pdf", mime: "application/pdf", bytes: bytes.length, sha256, storage: "inline", created_at: at }],
    exclusions: ["authentication_and_permissions", "unfinished_uploads", "external_google_file_contents"],
    counts: { cases: 1, work: 0, entries: 0, events: 0, files: 1, googleRefs: 0, releases: 0, releaseAudit: 0, fileBytes: bytes.length },
  };
  const calls = [];
  const request = async (op, body) => {
    calls.push({ op, body });
    assert.ok(!JSON.stringify(body).includes(passphrase));
    if (op === "office.export") return { result: structuredClone(snapshot) };
    assert.equal(op, "office.file"); assert.deepEqual(body, { scope: "live", id: fileId });
    return { result: { name: "synthetic.pdf", mime: "application/pdf", base64: bytes.toString("base64") } };
  };
  return { snapshot, request, calls, create: extra => createRecoveryCopy({ scope: "live", id: caseId, passphrase, request, ...extra }) };
}

test("owner-only recovery service forwards only exact scoped matter identity", async () => {
  const f = fixture(), calls = [];
  const rpc = async (name, body) => { calls.push({ name, body }); return f.snapshot; };
  assert.deepEqual(await recoveryExport({ scope: "live", id: caseId, passphrase, owner_id: "forged", role: "attorney" }, { membership: { scope: "live", role: "attorney" }, rpc }), f.snapshot);
  assert.deepEqual(calls, [{ name: "export_matter", body: { s: "live", target: caseId } }]);
  for (const membership of [undefined, { scope: "live", role: "client" }, { scope: "review", role: "review_operator" }, { scope: "live", role: "review_operator" }])
    await assert.rejects(recoveryExport({ scope: "live", id: caseId, role: "attorney" }, { membership, rpc }), e => e.status === 403);
  assert.equal(calls.length, 1);
  for (const code of ["PRB01", "PRB02"]) { assert.equal(recoveryError(code).status, 413); assert.match(recoveryError(code).message, /No partial copy/); }
  for (const code of ["constructor", "__proto__", "unknown"]) assert.equal(recoveryError(code), null);
});

test("encrypted copy round trips complete metadata and exact original; passphrase stays local", async () => {
  const f = fixture(), progress = [], first = await f.create({ onProgress: p => progress.push(p) }), second = await f.create();
  assert.match(first.name, /^calibugan-live-SYNTHETIC-1-2026-12-08\.calibugan-backup$/);
  assert.deepEqual(first.counts, f.snapshot.counts);
  const raw = Buffer.from(await first.blob.arrayBuffer());
  for (const privateText of [passphrase, owner, caseId, "Private synthetic title", "Private synthetic narrative", "Synthetic confidential original"])
    assert.equal(raw.includes(privateText), false);
  assert.notDeepEqual(raw, Buffer.from(await second.blob.arrayBuffer()), "Fresh salt and nonce prefix for every copy");
  const result = await openRecoveryCopy({ blob: first.blob, passphrase });
  assert.deepEqual(result.snapshot, f.snapshot); assert.deepEqual(Buffer.from(result.files.get(fileId)), bytes);
  assert.equal(progress.at(-1).phase, "Recovery copy ready");
  assert.deepEqual(f.calls.map(c => c.op), ["office.export", "office.file", "office.export", "office.file"]);
});

test("wrong passphrase, modified header/body, truncation and appended data fail closed", async () => {
  const { blob } = await fixture().create(), raw = new Uint8Array(await blob.arrayBuffer());
  await assert.rejects(openRecoveryCopy({ blob, passphrase: "A different long passphrase" }), /passphrase is incorrect/);
  const changed = raw.slice(); changed[changed.length - 1] ^= 1;
  await assert.rejects(openRecoveryCopy({ blob: new Blob([changed]), passphrase }), /passphrase is incorrect/);
  const headerChanged = raw.slice(), headerLength = new DataView(raw.buffer).getUint32(9);
  const header = JSON.parse(new TextDecoder().decode(raw.subarray(13, 13 + headerLength)));
  header.noncePrefix = (header.noncePrefix[0] === "A" ? "B" : "A") + header.noncePrefix.slice(1);
  headerChanged.set(new TextEncoder().encode(JSON.stringify(header)), 13);
  await assert.rejects(openRecoveryCopy({ blob: new Blob([headerChanged]), passphrase }), /passphrase is incorrect/);
  await assert.rejects(openRecoveryCopy({ blob: blob.slice(0, blob.size - 3), passphrase }), /incomplete/);
  await assert.rejects(openRecoveryCopy({ blob: new Blob([blob, Uint8Array.of(0)]), passphrase }), /incomplete/);
  const forgedWorkFactor = raw.slice(), text = new TextDecoder().decode(forgedWorkFactor.subarray(13, 13 + headerLength)).replace('"iterations":600000', '"iterations":999999');
  forgedWorkFactor.set(new TextEncoder().encode(text), 13);
  await assert.rejects(openRecoveryCopy({ blob: new Blob([forgedWorkFactor]), passphrase }), /incomplete/);
});

test("cancellation or changed original never returns a partial recovery copy", async () => {
  const f = fixture(); let stop = false;
  await assert.rejects(f.create({ shouldCancel: () => stop, request: async (op, body) => { const r = await f.request(op, body); stop = true; return r; } }), e => e.cancelled === true);
  assert.equal(f.calls.length, 1);
  const g = fixture(); g.snapshot.files[0].sha256 = "0".repeat(64);
  await assert.rejects(g.create(), /incomplete/);
  const h = fixture();
  await assert.rejects(h.create({ request: async (op, body) => { const result = await h.request(op, body); if (op === "office.file") result.result.name = "different.pdf"; return result; } }), /incomplete/);
});

test("snapshot validation rejects authority fields, foreign rows, inconsistent counts and oversize metadata", () => {
  const valid = fixture().snapshot; assert.equal(validateRecoverySnapshot(valid), valid);
  const mutations = [
    s => { s.memberships = []; }, s => { s.case.owner_id = fileId; }, s => { s.files[0].case_id = fileId; },
    s => { s.files.push(s.files[0]); s.counts.files++; }, s => { s.counts.fileBytes++; },
    s => { s.files[0].bytes = 25 * 1024 * 1024 + 1; }, s => { s.files[0].name = "../escape.pdf"; },
    s => { s.events = [{ id: 1, scope: s.scope, owner_id: owner, case_id: caseId, event: "x", reason: "", created_at: at }]; s.counts.events = 1; },
    s => { s.case.conflict_reason = "x".repeat(2 * 1024 * 1024); },
  ];
  for (const mutate of mutations) { const s = structuredClone(valid); mutate(s); assert.throws(() => validateRecoverySnapshot(s), /incomplete/); }
  for (const p of ["short", "              ", "x".repeat(1025), null]) assert.throws(() => validateRecoveryPassphrase(p), /12 to 1,024/);
  validateRecoveryPassphrase("  twelve words long  ");
});

test("record ordering is authenticated, and empty-document matter copies remain complete", async () => {
  const f = fixture(), { blob } = await f.create(), raw = new Uint8Array(await blob.arrayBuffer());
  const headerEnd = 13 + new DataView(raw.buffer).getUint32(9), firstLength = new DataView(raw.buffer).getUint32(headerEnd);
  const firstEnd = headerEnd + 4 + firstLength;
  const reordered = new Blob([raw.subarray(0, headerEnd), raw.subarray(firstEnd), raw.subarray(headerEnd, firstEnd)]);
  await assert.rejects(openRecoveryCopy({ blob: reordered, passphrase }));
  const empty = fixture(); empty.snapshot.files = []; empty.snapshot.counts.files = 0; empty.snapshot.counts.fileBytes = 0;
  const copy = await empty.create(), opened = await openRecoveryCopy({ blob: copy.blob, passphrase });
  assert.equal(opened.files.size, 0); assert.deepEqual(opened.snapshot, empty.snapshot); assert.equal(empty.calls.length, 1);
});

test("encrypted recovery accepts the reauthorized chunk reader for existing inline and private Storage originals", async () => {
  for (const storage of ["inline", "chunks"]) {
    const f = fixture();
    f.snapshot.files[0].storage = storage;
    const ops = [];
    const request = async (op, input) => {
      ops.push(op);
      if (op === "office.export") return { result: structuredClone(f.snapshot) };
      if (op === "office.file") return { result: { name: "synthetic.pdf", mime: "application/pdf",
        transfer: "chunks", size: bytes.length, sha256, chunkSize: 1048576, parts: 1 } };
      assert.equal(op, "office.file.part");
      assert.deepEqual(input, {scope:"live", id:fileId, index:0});
      return { result: {index:0, bytes:bytes.length, sha256, base64:bytes.toString("base64")} };
    };
    const protectedCopy = await f.create({request});
    const verified = await openRecoveryCopy({blob:protectedCopy.blob, passphrase});
    assert.deepEqual(verified.snapshot, f.snapshot);
    assert.deepEqual(Buffer.from(verified.files.get(fileId)), bytes);
    assert.deepEqual(ops, ["office.export","office.file","office.file.part"]);
  }
});
