import { assertDocumentAvailable, downloadDocument, DOCUMENT_CHUNK_BYTES, MAX_DOCUMENT_BYTES } from "./portal-transfer.js";

// A passphrase never leaves this module. Metadata and every original are
// authenticated separately; one original at a time is held in plaintext.
const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true });
const MAGIC = encoder.encode("CBRECOV1\n"), ITERATIONS = 600000;
const METADATA_LIMIT = 2 * 1024 * 1024, FILE_LIMIT = 100 * 1024 * 1024;
const ARCHIVE_LIMIT = 110 * 1024 * 1024;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const digestPattern = /^[a-f0-9]{64}$/;
const exclusions = ["authentication_and_permissions", "unfinished_uploads", "external_google_file_contents"];
export const RECOVERY_COLUMNS = Object.freeze({
  case: "id scope owner_id recipient_id file_ref title category parties summary stage conflict_reason engagement_reason created_at updated_at".split(" "),
  work: "id scope owner_id case_id kind label due source state created_at updated_at".split(" "),
  entries: "id scope owner_id case_id kind title body amount created_at".split(" "),
  events: "id scope owner_id case_id event reason created_at".split(" "),
  files: "id scope owner_id case_id name mime bytes sha256 storage created_at".split(" "),
  googleRefs: "id scope owner_id case_id title url created_at".split(" "),
  releases: "id scope author_id recipient_id kind matter_label title body release_date fee_centavos document_text approved_at revoked_at case_id work_id request_id file_id".split(" "),
  releaseAudit: "id release_id actor_id event happened_at".split(" "),
});
const collections = ["work", "entries", "events", "files", "googleRefs", "releases", "releaseAudit"];
const invalid = () => Error("This recovery copy is incomplete or has an unsupported format. No records were restored.");
const need = condition => { if (!condition) throw invalid(); };
const cancelled = () => Object.assign(Error("Recovery copy cancelled."), { cancelled: true });
const checkCancel = fn => { if (fn()) throw cancelled(); };
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value, expected) => object(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
const str = (value, min, max) => typeof value === "string" && value.length >= min && value.length <= max;
const date = value => typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));
const nullable = (value, predicate) => value === null || predicate(value);
const money = value => Number.isSafeInteger(value) && value > 0 && value <= 99999999999;
const id = value => typeof value === "string" && uuid.test(value);
const longId = value => typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");

export function validateRecoveryPassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.trim().length < 12 || passphrase.length > 1024)
    throw Error("Use a recovery passphrase of 12 to 1,024 characters. Leading and trailing spaces do not count toward the minimum.");
}

export function validateRecoverySnapshot(snapshot) {
  need(keys(snapshot, ["schemaVersion", "kind", "exportedAt", "scope", "ownerId", "case", ...collections, "exclusions", "counts"]));
  need(snapshot.schemaVersion === 1 && snapshot.kind === "calibugan-matter-recovery" && date(snapshot.exportedAt));
  need(["review", "live"].includes(snapshot.scope) && id(snapshot.ownerId));
  need(JSON.stringify(snapshot.exclusions) === JSON.stringify(exclusions));
  need(encoder.encode(JSON.stringify(snapshot)).length <= METADATA_LIMIT);
  const c = snapshot.case;
  need(keys(c, RECOVERY_COLUMNS.case) && id(c.id) && c.scope === snapshot.scope && c.owner_id === snapshot.ownerId);
  need(nullable(c.recipient_id, id) && str(c.file_ref, 1, 40) && str(c.title, 1, 140) && str(c.category, 1, 100));
  need(str(c.parties, 1, 1000) && str(c.summary, 1, 4000) && ["pending_conflict", "conflict_cleared", "declined", "engaged", "closed"].includes(c.stage));
  need(nullable(c.conflict_reason, x => typeof x === "string") && nullable(c.engagement_reason, x => typeof x === "string") && date(c.created_at) && date(c.updated_at));
  for (const name of collections) {
    need(Array.isArray(snapshot[name]));
    const seen = new Set();
    for (const row of snapshot[name]) {
      need(keys(row, RECOVERY_COLUMNS[name]) && !seen.has(row.id)); seen.add(row.id);
      need(["events", "releaseAudit"].includes(name) ? longId(row.id) : id(row.id));
      if (!["releases", "releaseAudit"].includes(name))
        need(row.scope === snapshot.scope && row.owner_id === snapshot.ownerId && row.case_id === c.id && date(row.created_at));
    }
  }
  for (const w of snapshot.work) {
    need(["task", "deadline", "hearing", "appointment"].includes(w.kind) && str(w.label, 1, 200) && str(w.source, 1, 1000));
    need(nullable(w.due, x => /^\d{4}-\d{2}-\d{2}$/.test(x) && date(x)) && (w.kind === "task" || w.due !== null));
    need(["open", "proposed", "confirmed", "done"].includes(w.state) && date(w.updated_at));
  }
  for (const e of snapshot.entries) {
    need(["note", "draft", "fee", "expense"].includes(e.kind) && str(e.title, 1, 160) && str(e.body, 1, 10000));
    need(["fee", "expense"].includes(e.kind) ? money(e.amount) : e.amount === null);
  }
  for (const e of snapshot.events) need(typeof e.event === "string" && typeof e.reason === "string");
  for (const f of snapshot.files) {
    need(str(f.name, 1, 160) && !/[\x00-\x1f\x7f/\\]/.test(f.name) && ["application/pdf", "image/png", "image/jpeg"].includes(f.mime));
    need(Number.isSafeInteger(f.bytes) && f.bytes > 0 && f.bytes <= MAX_DOCUMENT_BYTES && digestPattern.test(f.sha256));
    need(["inline", "chunks"].includes(f.storage) && (f.storage !== "inline" || f.bytes <= 2097152));
  }
  for (const g of snapshot.googleRefs) {
    need(str(g.title, 1, 160) && str(g.url, 1, 1600));
    need(/^https:\/\/(docs\.google\.com\/(document|spreadsheets|presentation)\/d\/[A-Za-z0-9_-]{10,180}\/edit|drive\.google\.com\/(file\/d\/[A-Za-z0-9_-]{10,180}\/view|drive\/folders\/[A-Za-z0-9_-]{10,180}))(\?resourcekey=[A-Za-z0-9_-]{1,200})?$/.test(g.url));
  }
  const workIds = new Set(snapshot.work.map(w => w.id)), fileIds = new Set(snapshot.files.map(f => f.id));
  for (const r of snapshot.releases) {
    need(r.scope === snapshot.scope && r.author_id === snapshot.ownerId && r.case_id === c.id && id(r.recipient_id));
    need(["update", "milestone", "fee", "document"].includes(r.kind) && str(r.matter_label, 1, 140) && str(r.title, 1, 160) && str(r.body, 1, 10000));
    need(date(r.approved_at) && nullable(r.revoked_at, date) && nullable(r.work_id, x => id(x) && workIds.has(x)) && nullable(r.request_id, id) && nullable(r.file_id, x => id(x) && fileIds.has(x)));
    need(r.kind === "fee" ? money(r.fee_centavos) : r.fee_centavos === null);
    need(r.kind === "milestone" ? typeof r.release_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.release_date) && date(r.release_date) : r.release_date === null);
    need(r.kind === "document" ? (r.file_id !== null && r.document_text === null) || (r.file_id === null && str(r.document_text, 1, 100000)) : r.file_id === null && r.document_text === null);
  }
  const releaseIds = new Set(snapshot.releases.map(r => r.id));
  for (const a of snapshot.releaseAudit)
    need(releaseIds.has(a.release_id) && id(a.actor_id) && ["release.approved", "release.revoked"].includes(a.event) && date(a.happened_at));
  need(snapshot.files.length <= 2048 && keys(snapshot.counts, ["cases", ...collections, "fileBytes"]));
  need(snapshot.counts.cases === 1 && collections.every(name => snapshot.counts[name] === snapshot[name].length));
  const fileBytes = snapshot.files.reduce((sum, f) => sum + f.bytes, 0);
  need(fileBytes <= FILE_LIMIT && snapshot.counts.fileBytes === fileBytes);
  return snapshot;
}

function base64(bytes) { return btoa(String.fromCharCode(...bytes)); }
function unbase64(value, size) {
  need(typeof value === "string" && value.length === Math.ceil(size / 3) * 4 && /^[A-Za-z0-9+/]+={0,2}$/.test(value));
  let decoded; try { decoded = Uint8Array.from(atob(value), c => c.charCodeAt(0)); } catch { throw invalid(); }
  need(decoded.length === size && base64(decoded) === value); return decoded;
}
function uint32(value) { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value); return bytes; }
function join(a, b) { const value = new Uint8Array(a.length + b.length); value.set(a); value.set(b, a.length); return value; }
const recordsFor = snapshot => 1 + snapshot.files.reduce((n, f) => n + Math.ceil(f.bytes / DOCUMENT_CHUNK_BYTES), 0);
async function keyFor(passphrase, salt, usage) {
  const source = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, source,
    { name: "AES-GCM", length: 256 }, false, [usage]);
}
function cipherOptions(prefix, header, index) {
  const number = uint32(index);
  return { name: "AES-GCM", iv: join(prefix, number), additionalData: join(header, number), tagLength: 128 };
}

export async function createRecoveryCopy({ scope, id: matterId, passphrase, request, onProgress = () => {}, shouldCancel = () => false }) {
  validateRecoveryPassphrase(passphrase); checkCancel(shouldCancel);
  if (!["live", "review"].includes(scope) || !id(matterId) || typeof request !== "function") throw invalid();
  // One unavailable original blocks the whole archive, including a change in
  // availability after export. Never omit a file or return an encrypted subset.
  const originalRequest = request;
  request = async (...args) => {
    try { return await originalRequest(...args); }
    catch (error) {
      if (["PDS01", "PDS02", "DOCUMENT_SECURITY_PENDING", "DOCUMENT_INTEGRITY_BLOCKED", "document_unavailable"].includes(error.code))
        throw Object.assign(new Error("A complete recovery copy is unavailable. " + error.message + " No partial copy was created."), { code: error.code, status: error.status });
      throw error;
    }
  };
  onProgress({ phase: "Preparing complete matter records", done: 0, total: 1 });
  const response = await request("office.export", { scope, id: matterId }); checkCancel(shouldCancel);
  const snapshot = validateRecoverySnapshot(response?.result);
  need(snapshot.scope === scope && snapshot.case.id === matterId);
  const salt = crypto.getRandomValues(new Uint8Array(16)), prefix = crypto.getRandomValues(new Uint8Array(8));
  const header = encoder.encode(JSON.stringify({ format: "calibugan-encrypted-recovery", version: 1, kdf: "PBKDF2-SHA256", iterations: ITERATIONS, salt: base64(salt), noncePrefix: base64(prefix), records: recordsFor(snapshot) }));
  onProgress({ phase: "Protecting recovery copy", done: 0, total: snapshot.counts.fileBytes });
  const key = await keyFor(passphrase, salt, "encrypt"); checkCancel(shouldCancel);
  const pieces = [MAGIC, uint32(header.length), header]; let record = 0, done = 0;
  async function encrypt(bytes) {
    checkCancel(shouldCancel);
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt(cipherOptions(prefix, header, record++), key, bytes));
    checkCancel(shouldCancel); pieces.push(uint32(ciphertext.length), ciphertext);
  }
  await encrypt(encoder.encode(JSON.stringify(snapshot)));
  for (const file of snapshot.files) {
    checkCancel(shouldCancel);
    const { result: descriptor } = await request("office.file", { scope, id: file.id }); checkCancel(shouldCancel);
    assertDocumentAvailable(descriptor, "recovery");
    need(descriptor?.name === file.name && descriptor.mime === file.mime);
    // Stored representation and delivery can differ during cutover. Verify the
    // authorized chunk descriptor against this exact original before reading it.
    if (descriptor.transfer === "chunks") {
      need(descriptor.size === file.bytes && descriptor.sha256 === file.sha256);
    } else {
      need(file.storage === "inline" && typeof descriptor.base64 === "string");
    }
    const original = await downloadDocument({ descriptor, op: "office.file.part", scope, id: file.id, request, shouldCancel,
      onProgress: value => onProgress({ phase: "Gathering original documents", done: done + value.done, total: snapshot.counts.fileBytes }) });
    const bytes = new Uint8Array(await original.blob.arrayBuffer()); checkCancel(shouldCancel);
    need(bytes.length === file.bytes && await hash(bytes) === file.sha256); checkCancel(shouldCancel);
    for (let offset = 0; offset < bytes.length; offset += DOCUMENT_CHUNK_BYTES) {
      const part = bytes.subarray(offset, offset + DOCUMENT_CHUNK_BYTES); await encrypt(part); done += part.length;
      onProgress({ phase: "Protecting recovery copy", done, total: snapshot.counts.fileBytes });
    }
  }
  need(record === recordsFor(snapshot)); checkCancel(shouldCancel);
  const blob = new Blob(pieces, { type: "application/octet-stream" }); need(blob.size <= ARCHIVE_LIMIT);
  const reference = snapshot.case.file_ref.replace(/[^a-zA-Z0-9_-]/g, "_") || "matter";
  onProgress({ phase: "Recovery copy ready", done: snapshot.counts.fileBytes, total: snapshot.counts.fileBytes });
  return { blob, name: `calibugan-${scope}-${reference}-${new Date(snapshot.exportedAt).toISOString().slice(0, 10)}.calibugan-backup`, counts: snapshot.counts };
}

// Used by the isolated local verifier, never as a hosted import capability.
export async function openRecoveryCopy({ blob, passphrase, onProgress = () => {} }) {
  validateRecoveryPassphrase(passphrase);
  need(blob && Number.isSafeInteger(blob.size) && blob.size > MAGIC.length + 4 && blob.size <= ARCHIVE_LIMIT && typeof blob.slice === "function");
  let offset = 0;
  async function take(length) {
    need(Number.isSafeInteger(length) && length > 0 && offset + length <= blob.size);
    const bytes = new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()); offset += length; need(bytes.length === length); return bytes;
  }
  const magic = await take(MAGIC.length); need(magic.every((byte, index) => byte === MAGIC[index]));
  const lengthBytes = await take(4), headerLength = new DataView(lengthBytes.buffer).getUint32(0); need(headerLength <= 1024);
  const header = await take(headerLength); let settings;
  try { settings = JSON.parse(decoder.decode(header)); } catch { throw invalid(); }
  need(keys(settings, ["format", "version", "kdf", "iterations", "salt", "noncePrefix", "records"]));
  need(settings.format === "calibugan-encrypted-recovery" && settings.version === 1 && settings.kdf === "PBKDF2-SHA256" && settings.iterations === ITERATIONS);
  need(Number.isSafeInteger(settings.records) && settings.records > 0 && settings.records <= 4096);
  const salt = unbase64(settings.salt, 16), prefix = unbase64(settings.noncePrefix, 8), key = await keyFor(passphrase, salt, "decrypt"); let record = 0;
  async function decrypt(maximum, exact) {
    need(record < settings.records);
    const length = new DataView((await take(4)).buffer).getUint32(0); need(length >= 17 && length <= maximum + 16);
    if (exact !== undefined) need(length === exact + 16);
    const ciphertext = await take(length);
    try { return new Uint8Array(await crypto.subtle.decrypt(cipherOptions(prefix, header, record++), key, ciphertext)); }
    catch { throw Error("The passphrase is incorrect or the recovery copy has been changed. No records were restored."); }
  }
  let snapshot;
  try { snapshot = JSON.parse(decoder.decode(await decrypt(METADATA_LIMIT))); } catch (error) { if (error.message?.includes("passphrase")) throw error; throw invalid(); }
  validateRecoverySnapshot(snapshot); need(settings.records === recordsFor(snapshot));
  const files = new Map(); let done = 0;
  for (const file of snapshot.files) {
    const bytes = new Uint8Array(file.bytes);
    for (let start = 0; start < file.bytes; start += DOCUMENT_CHUNK_BYTES) {
      const expected = Math.min(DOCUMENT_CHUNK_BYTES, file.bytes - start), part = await decrypt(DOCUMENT_CHUNK_BYTES, expected);
      bytes.set(part, start); done += expected;
      onProgress({ phase: "Checking recovery originals", done, total: snapshot.counts.fileBytes });
    }
    need(await hash(bytes) === file.sha256); files.set(file.id, bytes);
  }
  need(record === settings.records && offset === blob.size);
  return { snapshot, files };
}
