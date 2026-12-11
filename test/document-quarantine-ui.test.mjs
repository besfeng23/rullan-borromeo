import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { documentAvailability, documentUploadMessage, uploadDocument, downloadDocument, DOCUMENT_CHUNK_BYTES } from "../preview/portal-transfer.js";
import { fileRows, fileReleaseOptions } from "../preview/portal-resources.js";
import { createRecoveryCopy, openRecoveryCopy } from "../preview/portal-backup.js";

const owner = "71000000-0000-4000-8000-000000000001", caseId = "71000000-0000-4000-8000-000000000002", fileId = "71000000-0000-4000-8000-000000000003";
const at = "2026-12-09T00:00:00+00:00", passphrase = "Synthetic quarantine recovery phrase 2026";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const original = Buffer.alloc(DOCUMENT_CHUNK_BYTES + 47, 120);
original.write("%PDF-1.7\nSynthetic original; no client information\n");
const file = { id: fileId, case_id: caseId, name: "synthetic-original.pdf", mime: "application/pdf", bytes: original.length, created_at: at };
const descriptor = () => ({ name: file.name, mime: file.mime, transfer: "chunks", size: original.length, sha256: hash(original), chunkSize: DOCUMENT_CHUNK_BYTES, parts: 2 });
function snapshot() {
  return {
    schemaVersion: 1, kind: "calibugan-matter-recovery", exportedAt: at, scope: "live", ownerId: owner,
    case: { id: caseId, scope: "live", owner_id: owner, recipient_id: null, file_ref: "SYNTHETIC-QUARANTINE", title: "Synthetic recovery matter", category: "Synthetic", parties: "Fictional parties", summary: "No actual client information", stage: "engaged", conflict_reason: "Synthetic review", engagement_reason: "Synthetic approval", created_at: at, updated_at: at },
    work: [], entries: [], events: [], googleRefs: [], releases: [], releaseAudit: [],
    files: [{ ...file, scope: "live", owner_id: owner, sha256: hash(original), storage: "chunks" }],
    exclusions: ["authentication_and_permissions", "unfinished_uploads", "external_google_file_contents"],
    counts: { cases: 1, work: 0, entries: 0, events: 0, files: 1, googleRefs: 0, releases: 0, releaseAudit: 0, fileBytes: original.length },
  };
}
function part(index) {
  const bytes = original.subarray(index * DOCUMENT_CHUNK_BYTES, (index + 1) * DOCUMENT_CHUNK_BYTES);
  return { result: { index, base64: bytes.toString("base64"), bytes: bytes.length, sha256: hash(bytes) } };
}

test("explicit pending, blocked and unknown availability never enables a UI action", () => {
  for (const availability of ["quarantined", "scanning", "infected", "integrity_blocked", "error", "scan_expired", "invalid", "expired", "legacy", "unknown", "constructor", null, false, ""]) {
    const state = documentAvailability({ availability, can_download: true, can_share: true });
    assert.equal(state.canDownload, false, String(availability));
    assert.equal(state.canShare, false, String(availability));
    assert.ok(state.label && state.message);
  }
  for (const row of [{}, { availability: "available" }, { availability: "clean_verified" }]) {
    assert.equal(documentAvailability(row).canDownload, true);
    assert.equal(documentAvailability(row).canShare, true);
  }
  for (const denied of [false, null, "true", 0]) {
    assert.equal(documentAvailability({ availability: "available", can_download: denied }).canDownload, false);
    assert.equal(documentAvailability({ availability: "available", can_share: denied }).canShare, false);
  }
  assert.doesNotMatch(documentAvailability({ availability: "available" }).label, /check passed/i, "Legacy availability must not fabricate scanner proof");
  assert.match(documentUploadMessage({ can_download: false }), /Access unavailable/);
  assert.doesNotMatch(documentUploadMessage({ availability: null }), /verified|check passed/i);
});

test("pending originals stay visible and escaped, with disabled download and release choices", () => {
  const files = [{ ...file, name: '<img data-injected="true">.pdf', availability: "quarantined" }];
  const rows = fileRows({ cases: [{ id: caseId, file_ref: "SYNTHETIC <matter>" }] }, files), choices = fileReleaseOptions(files);
  assert.match(rows, /&lt;img/); assert.match(rows, /SYNTHETIC &lt;matter&gt;/); assert.doesNotMatch(rows, /<img|data-op="office-download"/);
  assert.match(rows, /Security check pending/); assert.match(rows, /Refresh your records/);
  assert.match(rows, /disabled aria-disabled="true" aria-describedby="document-status-/);
  assert.match(choices, /<option[^>]+ disabled>/); assert.match(choices, /&lt;img/); assert.match(choices, /Security check pending/);
  assert.doesNotMatch(fileReleaseOptions([{ ...file, availability: "clean_verified" }]), /disabled/);
  assert.match(fileRows({ cases: [] }, [{ ...file, availability: "available" }]), /data-op="office-download"/);
  assert.match(fileRows({ cases: [] }, [{ ...file, availability: "available", can_download: false, can_share: true }]), /Download is unavailable/);
  assert.match(fileReleaseOptions([{ ...file, availability: "available", can_share: false }]), /disabled/);
});

test("completed and resumed uploads finish as saved with a pending security check", async () => {
  for (const resumed of [false, true]) {
    const progress = [], calls = [], complete = { id: fileId, state: "complete", availability: "quarantined" };
    const request = async (op, body) => {
      calls.push(op);
      if (op === "office.upload.begin") return { result: resumed ? complete : { id: fileId, state: "uploading", size: original.length, chunkSize: DOCUMENT_CHUNK_BYTES, received: [] } };
      if (op === "office.upload.part") { assert.deepEqual(Buffer.from(body.base64, "base64"), original.subarray(body.index * DOCUMENT_CHUNK_BYTES, (body.index + 1) * DOCUMENT_CHUNK_BYTES)); return { result: { id: fileId, index: body.index, received: true } }; }
      assert.equal(op, "office.upload.complete"); return { result: complete };
    };
    const result = await uploadDocument({ file: new File([original], file.name), id: fileId, caseId, scope: "live", request, onProgress: p => progress.push(p) });
    assert.deepEqual(result, complete); assert.match(progress.at(-1).phase, /saved; security check pending/);
    assert.equal(progress.at(-1).done, original.length); assert.equal(progress.at(-1).total, original.length);
    assert.match(documentUploadMessage(result), /Document saved\. Security check pending/);
    assert.match(documentUploadMessage(result), /Refresh/); assert.doesNotMatch(documentUploadMessage(result), /verified|ready to share/i);
    assert.deepEqual(calls, resumed ? ["office.upload.begin"] : ["office.upload.begin", "office.upload.part", "office.upload.part", "office.upload.complete"]);
  }
});

test("unavailable descriptors cannot return inline, text or chunked bytes", async () => {
  let requests = 0;
  for (const availability of ["quarantined", "scanning", "infected", "integrity_blocked", "error", "scan_expired", null, "legacy"]) {
    for (const content of [descriptor(), { name: file.name, mime: file.mime, base64: original.subarray(0, 32).toString("base64") }, { name: "synthetic.txt", mime: "text/plain", text: "Synthetic release" }])
      await assert.rejects(downloadDocument({ descriptor: { ...content, availability }, op: "office.file.part", scope: "live", id: fileId, request: async () => { requests++; } }), e => e.code === "document_unavailable");
  }
  assert.equal(requests, 0);
});

test("clean chunked originals retain exact bytes; a newly denied part never yields a partial download", async () => {
  const result = await downloadDocument({ descriptor: { ...descriptor(), availability: "clean_verified" }, op: "document.part", scope: "live", id: fileId, request: async (op, b) => part(b.index) });
  assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()), original);
  let reads = 0;
  await assert.rejects(downloadDocument({ descriptor: { ...descriptor(), availability: "available" }, op: "document.part", scope: "live", id: fileId, request: async (op, b) => {
    reads++; if (b.index === 1) throw Object.assign(Error("Release revoked."), { status: 403 }); return part(b.index);
  } }), /Release revoked/);
  assert.equal(reads, 2);
});

test("recovery rejects a pending original and coded security changes without an archive", async () => {
  for (const code of ["DOCUMENT_SECURITY_PENDING", "DOCUMENT_INTEGRITY_BLOCKED", "PDS01", "PDS02"]) {
    const calls = [];
    await assert.rejects(createRecoveryCopy({ scope: "live", id: caseId, passphrase, request: async op => {
      calls.push(op); throw Object.assign(Error("The security check is pending."), { code, status: 409 });
    } }), e => e.code === code && /security check is pending/.test(e.message) && /No partial copy/.test(e.message));
    assert.deepEqual(calls, ["office.export"]);
  }
  const calls = [];
  await assert.rejects(createRecoveryCopy({ scope: "live", id: caseId, passphrase, request: async op => {
    calls.push(op); return { result: op === "office.export" ? snapshot() : { ...descriptor(), availability: "quarantined" } };
  } }), /Security check pending.*No partial copy/);
  assert.deepEqual(calls, ["office.export", "office.file"]);
  await assert.rejects(createRecoveryCopy({ scope: "live", id: caseId, passphrase, request: async (op, body) => {
    if (op === "office.export") return { result: snapshot() };
    if (op === "office.file") return { result: { ...descriptor(), availability: "clean_verified" } };
    if (body.index === 1) throw Object.assign(Error("A new security check is required."), { code: "DOCUMENT_SECURITY_PENDING", status: 409 });
    return part(body.index);
  } }), /new security check.*No partial copy/);
});

test("object-backed transport stays recovery v1 with complete encrypted originals and no authority claims", async () => {
  const exact = snapshot(), calls = [];
  const copy = await createRecoveryCopy({ scope: "live", id: caseId, passphrase, request: async (op, body) => {
    calls.push(op); assert.equal(JSON.stringify(body).includes(passphrase), false);
    if (op === "office.export") return { result: structuredClone(exact) };
    if (op === "office.file") return { result: { ...descriptor(), availability: "clean_verified" } };
    assert.equal(op, "office.file.part"); return part(body.index);
  } });
  const restored = await openRecoveryCopy({ blob: copy.blob, passphrase });
  assert.deepEqual(restored.snapshot, exact); assert.equal(restored.snapshot.schemaVersion, 1);
  assert.equal(restored.snapshot.files[0].storage, "chunks"); assert.deepEqual(Buffer.from(restored.files.get(fileId)), original);
  assert.deepEqual(calls, ["office.export", "office.file", "office.file.part", "office.file.part"]);
  const plain = JSON.stringify(restored.snapshot);
  for (const authority of ["availability", "can_download", "can_share", "object_key", "scan_verdict", "service_role"]) assert.equal(plain.includes('"' + authority + '"'), false);
});
