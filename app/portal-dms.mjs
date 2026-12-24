import { Problem, requireThat, value, uuid } from "./common.mjs";

export const FOLDER_TABS = [
  { key: "01_intake_engagement", label: "01 Intake & Engagement" },
  { key: "02_pleadings_filings", label: "02 Pleadings & Filings" },
  { key: "03_agency_submissions", label: "03 Agency Submissions" },
  { key: "04_official_receipts", label: "04 Official Receipts" },
  { key: "05_titles_certificates", label: "05 Titles & Certificates" },
  { key: "06_correspondence", label: "06 Correspondence" },
  { key: "07_field_evidence", label: "07 Field Evidence" },
  { key: "08_working_drafts", label: "08 Working Drafts" },
  { key: "09_client_releases", label: "09 Client Releases" }
];

const FOLDER_TAB_SET = new Set(FOLDER_TABS.map((t) => t.key));
const STAFF_ROLES = new Set(["review_operator", "managing_partner", "admin", "attorney", "associate", "paralegal", "coordinator"]);
const SUPERVISING_LAWYER_ROLES = new Set(["review_operator", "managing_partner", "admin", "attorney"]);
const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain"
]);

export const DMS_OPERATIONS = new Set([
  "ops.dms.folders",
  "ops.dms.register",
  "ops.dms.scan_verdict",
  "ops.dms.review_transition"
]);

export async function dmsAction(op, b, { membership, rawRpc }) {
  const s = b.scope;
  const role = membership?.role;
  const p = b.payload && typeof b.payload === "object" && !Array.isArray(b.payload) ? b.payload : b;

  requireThat(STAFF_ROLES.has(role), 403, "Staff access is required for document management.");

  if (op === "ops.dms.folders") {
    const folderTab = p.folderTab || p.folder_tab || null;
    if (folderTab) requireThat(FOLDER_TAB_SET.has(folderTab), 400, "Invalid folder tab.");
    const files = await rawRpc("nomothea_folder_list", {
      s,
      target_case: uuid(p.caseId || p.case_id),
      p_folder_tab: folderTab
    });
    return { tabs: FOLDER_TABS, files: Array.isArray(files) ? files : [] };
  }

  if (op === "ops.dms.register") {
    const bucket = value(p.storageBucket || p.storage_bucket || "matter-originals", 40);
    requireThat(["matter-originals", "client-releases"].includes(bucket), 400, "Invalid storage bucket.");
    if (bucket === "client-releases") {
      requireThat(SUPERVISING_LAWYER_ROLES.has(role), 403, "Only supervising lawyers may register files in client-releases.");
    }
    const folderTab = value(p.folderTab || p.folder_tab || "08_working_drafts", 40);
    requireThat(FOLDER_TAB_SET.has(folderTab), 400, "Invalid folder tab.");
    const mime = value(p.mime, 120);
    requireThat(ALLOWED_MIME.has(mime), 400, "Unsupported document MIME type.");
    const sha = value(p.contentSha256 || p.content_sha256, 64, 64).toLowerCase();
    requireThat(/^[0-9a-f]{64}$/.test(sha), 400, "Valid 64-character SHA-256 checksum is required.");
    const bytes = Number(p.byteCount ?? p.byte_count);
    requireThat(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= 52428800, 400, "File size must be between 1 byte and 50 MiB.");
    const storagePath = value(p.storagePath || p.storage_path, 400);
    requireThat(!storagePath.includes("..") && !storagePath.startsWith("/"), 400, "Invalid storage path.");

    return rawRpc("nomothea_file_register_storage", {
      s,
      b: {
        case_id: uuid(p.caseId || p.case_id),
        name: value(p.name, 160),
        mime,
        byte_count: bytes,
        content_sha256: sha,
        folder_tab: folderTab,
        storage_bucket: bucket,
        storage_path: storagePath,
        scan_status: value(p.scanStatus || p.scan_status || "pending_scan", 20),
        version_number: Number.isSafeInteger(Number(p.versionNumber ?? p.version_number)) ? Number(p.versionNumber ?? p.version_number) : 1,
        parent_file_id: p.parentFileId || p.parent_file_id ? uuid(p.parentFileId || p.parent_file_id) : null
      }
    });
  }

  if (op === "ops.dms.scan_verdict") {
    const status = value(p.status, 20);
    requireThat(["clean", "quarantined"].includes(status), 400, "Scan verdict must be clean or quarantined.");
    return rawRpc("nomothea_file_scan_verdict", {
      s,
      target_file: uuid(p.fileId || p.file_id),
      p_status: status,
      p_note: typeof p.note === "string" ? p.note.slice(0, 500) : ""
    });
  }

  if (op === "ops.dms.review_transition") {
    const toStatus = value(p.toStatus || p.to_status, 40);
    const validStates = ["draft", "ready_for_review", "changes_requested", "approved_for_signing", "signed_wet_ink", "signed_enf", "released"];
    requireThat(validStates.includes(toStatus), 400, "Invalid document review state.");

    // CPRA Canon II §§ 34-35 hard-block: paralegals may only submit draft -> ready_for_review
    if (["changes_requested", "approved_for_signing", "signed_wet_ink", "signed_enf", "released"].includes(toStatus)) {
      requireThat(
        SUPERVISING_LAWYER_ROLES.has(role),
        403,
        "Only supervising lawyers may approve, sign, or release legal documents (CPRA)."
      );
    }

    if (toStatus === "signed_enf") {
      requireThat(
        typeof (p.enfReferenceNo || p.enf_reference_no) === "string" &&
          (p.enfReferenceNo || p.enf_reference_no).trim().length > 0,
        400,
        "SC A.M. 24-10-14-SC ENF reference number is required for electronic notarization."
      );
    }

    return rawRpc("nomothea_file_review_transition", {
      s,
      b: {
        file_id: uuid(p.fileId || p.file_id),
        to_status: toStatus,
        signing_mode: p.signingMode || p.signing_mode || (toStatus === "signed_enf" ? "enf_am_24_10_14_sc" : toStatus === "signed_wet_ink" ? "wet_ink" : null),
        notary_roll_no: p.notaryRollNo || p.notary_roll_no || null,
        enf_reference_no: p.enfReferenceNo || p.enf_reference_no || null,
        note: typeof p.note === "string" ? p.note.slice(0, 1000) : ""
      }
    });
  }

  throw new Problem(404, "Unknown DMS action.");
}
