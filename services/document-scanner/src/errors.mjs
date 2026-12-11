// Only these fixed codes may leave the worker. Never log upstream bodies,
// credentials, object locators, original contents, or arbitrary Error.message.
const CODES = new Set([
  "configuration_invalid", "job_invalid", "lease_lost", "worker_stopped",
  "worker_failure", "provider_unavailable", "provider_denied", "provider_invalid",
  "storage_unavailable", "object_binding_mismatch", "object_size_mismatch",
  "object_hash_mismatch", "object_part_mismatch", "object_type_mismatch", "original_too_large",
  "original_incomplete", "clamd_unavailable", "clamd_timeout", "clamd_bad_reply",
  "clamd_early_reply", "clamd_unsupported", "clamd_error", "definitions_stale",
  "definitions_future", "definitions_changed", "encrypted_document",
  "scan_limit_exceeded", "scan_incomplete", "malware_detected",
]);

export class ScannerError extends Error {
  constructor(code, { retryable = false, measured } = {}) {
    super(CODES.has(code) ? code : "worker_failure");
    this.name = "ScannerError";
    this.code = CODES.has(code) ? code : "worker_failure";
    this.retryable = retryable;
    if (measured) this.measured = measured;
  }
}

export function safeReason(error) {
  return error instanceof ScannerError ? error.code : "worker_failure";
}

export function failUnless(condition, code) {
  if (!condition) throw new ScannerError(code);
}

export function checkAborted(signal) {
  if (signal?.aborted) {
    throw signal.reason instanceof ScannerError
      ? signal.reason : new ScannerError("worker_stopped");
  }
}
