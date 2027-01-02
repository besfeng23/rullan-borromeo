import { createHash } from "node:crypto";
import { Problem, requireThat, value, uuid } from "./common.mjs";

export const DOCUMENT_LIMITS = Object.freeze({
  fileBytes: 25 * 1024 * 1024,
  chunkBytes: 1024 * 1024,
  ownerBytes: 100 * 1024 * 1024,
  totalBytes: 250 * 1024 * 1024,
});
export const DOCUMENT_OPERATIONS = new Set([
  "office.upload.begin", "office.upload.part", "office.upload.complete", "office.upload.cancel",
  "office.file.part", "document.part",
]);
const FOLDER_TABS = new Set([
  "01_intake_engagement", "02_pleadings_filings", "03_agency_submissions",
  "04_official_receipts", "05_titles_certificates", "06_correspondence",
  "07_field_evidence", "08_working_drafts", "09_client_releases",
]);
const LIVE_STAFF_ROLES = new Set(["managing_partner", "admin", "attorney", "associate", "paralegal", "coordinator"]);
const SUPERVISING_ROLES = new Set(["managing_partner", "admin", "attorney"]);
const types = new Set(["application/pdf", "image/png", "image/jpeg"]);
const hashPattern = /^[a-f0-9]{64}$/;
const filename = (name, mime) => typeof name === "string" && name.length >= 1 && name.length <= 160 &&
  !/[\x00-\x1f\x7f/\\]/.test(name) && types.has(mime) &&
  (mime === "application/pdf" ? /\.pdf$/i : mime === "image/png" ? /\.png$/i : /\.jpe?g$/i).test(name);
const index = (input) => {
  requireThat(Number.isInteger(input) && input >= 0 && input < 25, 400, "Choose a valid document part.");
  return input;
};
const bytes = (input) => {
  requireThat(typeof input === "string" && input.length > 0 && input.length <= 1398104 &&
    input.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(input), 400, "The document part is invalid or too large.");
  const decoded = Buffer.from(input, "base64");
  requireThat(decoded.length > 0 && decoded.length <= DOCUMENT_LIMITS.chunkBytes && decoded.toString("base64") === input,
    400, "The document part is invalid or too large.");
  return decoded;
};

export function documentError(code) {
  const known = {
    PDC01: [409, "Your document allowance is full. Contact the practice administrator before adding more files."],
    PDC02: [409, "The practice document allowance is full. Existing files remain available."],
    PDC03: [410, "This unfinished upload has expired. Choose the file again to restart."],
    PDC04: [410, "This unfinished upload was cancelled. Choose the file again to restart."],
    PDC05: [409, "Some document parts are missing. Retry this upload before completing it."],
    PDC06: [400, "Document integrity could not be verified. Choose the original file and try again."],
    PDC07: [503, "New document uploads are temporarily unavailable. Existing files remain available."],
  };
  return Object.hasOwn(known, code) ? new Problem(...known[code]) : null;
}

export function isChunkedDocument(input) {
  return !!input && input.transfer === "chunks" && filename(input.name, input.mime) &&
    Number.isInteger(input.size) && input.size > 0 && input.size <= DOCUMENT_LIMITS.fileBytes &&
    typeof input.sha256 === "string" && hashPattern.test(input.sha256) && input.chunkSize === DOCUMENT_LIMITS.chunkBytes &&
    input.parts === Math.ceil(input.size / DOCUMENT_LIMITS.chunkBytes);
}

// membership and rpc are supplied by the authenticated service, never request fields.
export async function documentAction(op, body, { membership, rpc }) {
  requireThat(DOCUMENT_OPERATIONS.has(op), 404, "Unknown document action.");
  requireThat(["review", "live"].includes(body.scope) && membership?.scope === body.scope,
    403, "This account has no access to this practice.");
  const staff = (membership.scope === "review" && membership.role === "review_operator") ||
    (membership.scope === "live" && LIVE_STAFF_ROLES.has(membership.role));
  const supervising = (membership.scope === "review" && membership.role === "review_operator") ||
    (membership.scope === "live" && SUPERVISING_ROLES.has(membership.role));
  const recipient = membership.role === "client" || (membership.scope === "review" && membership.role === "review_operator") ||
    (membership.scope === "live" && SUPERVISING_ROLES.has(membership.role) && membership.client_access === true);
  requireThat(op === "document.part" ? recipient : staff, 403, "This account is not permitted to access those records.");
  const s = body.scope, id = uuid(body.id);
  if (op === "office.upload.begin") {
    const name = value(body.name, 160), mime = body.mime;
    requireThat(filename(name, mime), 400, "Choose a PDF, PNG or JPEG with a matching filename.");
    requireThat(Number.isInteger(body.size) && body.size > 0 && body.size <= DOCUMENT_LIMITS.fileBytes,
      400, "Choose a file up to 25 MiB.");
    requireThat(typeof body.sha256 === "string" && hashPattern.test(body.sha256), 400, "The document checksum is invalid.");
    const rawFolder = body.folderTab || body.folder_tab;
    let folderTab;
    if (rawFolder !== undefined && rawFolder !== null && String(rawFolder).trim() !== "") {
      folderTab = value(rawFolder, 40);
      requireThat(FOLDER_TABS.has(folderTab), 400, "Select a valid matter folder tab.");
      if (folderTab === "09_client_releases") {
        requireThat(supervising, 403, "Only supervising lawyers may upload directly to Client Releases.");
      }
    }
    const payload = { id, caseId: uuid(body.caseId), name, mime, size: body.size, sha256: body.sha256 };
    if (folderTab) payload.folderTab = folderTab;
    return rpc("upload_begin", { s, p: payload });
  }
  if (op === "office.upload.part") {
    bytes(body.base64);
    return rpc("upload_part", { s, upload_id: id, part_index: index(body.index), chunk_base64: body.base64 });
  }
  if (op === "office.upload.complete" || op === "office.upload.cancel") {
    return rpc(op.endsWith("complete") ? "upload_complete" : "upload_cancel", { s, upload_id: id });
  }
  const partIndex = index(body.index);
  const result = await rpc(op === "document.part" ? "document_part" : "file_part", {
    s, [op === "document.part" ? "release" : "target"]: id, part_index: partIndex,
  });
  requireThat(result, 404, "The document is unavailable or has been revoked.");
  let content;
  try { content = bytes(result.base64); }
  catch { throw new Problem(503, "The document part could not be verified. Try again."); }
  requireThat(result.index === partIndex && result.bytes === content.length &&
    result.sha256 === createHash("sha256").update(content).digest("hex"), 503, "The document part could not be verified. Try again.");
  return { index: result.index, base64: result.base64, sha256: result.sha256, bytes: result.bytes };
}
