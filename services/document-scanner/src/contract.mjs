import { MAX_ORIGINAL_BYTES } from "./clamd.mjs";
import { failUnless } from "./errors.mjs";

export const ORIGINAL_BUCKET = "calibugan-private-originals";
export const POLICY_VERSION = "clamav-v1";
export const PART_BYTES = 1024 * 1024;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;

export function validateClaim(job, now = Date.now()) {
  failUnless(job && typeof job === "object" && !Array.isArray(job), "job_invalid");
  for (const name of ["jobId", "fileId", "objectId"]) {
    failUnless(typeof job[name] === "string" && UUID.test(job[name]), "job_invalid");
  }
  failUnless(typeof job.leaseToken === "string" &&
    /^[A-Za-z0-9_-]{32,256}$/.test(job.leaseToken) &&
    Number.isFinite(Date.parse(job.leaseExpiresAt)) &&
    Date.parse(job.leaseExpiresAt) > now &&
    job.bucket === ORIGINAL_BUCKET &&
    typeof job.path === "string" && job.path.length <= 1024 &&
    /^[A-Za-z0-9_./-]+$/.test(job.path) &&
    !job.path.split("/").some((part) => !part || part === "." || part === "..") &&
    Number.isInteger(job.size) && job.size > 0 && job.size <= MAX_ORIGINAL_BYTES &&
    SHA256.test(job.sha256) &&
    ["application/pdf", "image/png", "image/jpeg"].includes(job.mime) &&
    job.policyVersion === POLICY_VERSION &&
    Array.isArray(job.parts) && job.parts.length === Math.ceil(job.size / PART_BYTES),
  "job_invalid");
  for (let index = 0; index < job.parts.length; index++) {
    const part = job.parts[index];
    failUnless(part && part.index === index &&
      part.bytes === Math.min(PART_BYTES, job.size - index * PART_BYTES) &&
      SHA256.test(part.sha256), "job_invalid");
  }
  return job;
}

export function validateObjectInfo(info, job) {
  failUnless(info && info.id === job.objectId && info.name === job.path &&
    info.bucket_id === job.bucket && info.size === job.size &&
    info.content_type === job.mime &&
    info.is_delete_marker !== true &&
    (info.content_encoding == null || info.content_encoding === "identity"),
  "object_binding_mismatch");
  return Object.freeze({
    objectId: info.id, size: info.size,
    // Insert-only storage policies are the authority; these extra provider
    // markers also detect replacement between the pre/post metadata reads.
    version: info.version ?? null, etag: info.etag ?? null,
  });
}
