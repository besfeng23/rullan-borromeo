# Calibugan completion: independent code review

## Scope and provenance

Review date: 8 December 2026. Google Generative Language API, catalog-listed `gemini-3-flash-preview`, invoked through the existing `gemini_api_key` Vault reference. The credential was injected into the provider header entirely on the server; no secret value entered the prompt, repository, output or local artifacts. No persistent proxy/function was created.

The first request returned HTTP 200 with `MAX_TOKENS` and an incomplete answer. It is retained below as an incomplete attempt, not a completed gate. The second request returned HTTP 200, model `gemini-3-flash-preview`, finish reason `STOP`, with five allegations. Its supported `LOW` thinking setting and 12,000-token answer allowance avoided the earlier exhaustion. Provider usage: {"candidatesTokenCount": 1174, "promptTokenCount": 41576, "promptTokensDetails": [{"modality": "TEXT", "tokenCount": 41576}], "serviceTier": "standard", "totalTokenCount": 42750}.

First prompt SHA-256: `7b4defc4bef6b83ce18b1e6a057bfe0c94c4a1d7fa4688d33dc8de49339bf092`. Completed prompt SHA-256: `40cc93b47f800324d1af9cba13eee8f14ce3e2b0b42f877374433d4a9a5fbdf2`. Baseline production commit: `9de68d5849f3cf937386daece63a90e900e7a752`; baseline tree: `9db5dab523ac75692e1f01326b741ea5f49e58b6`. All 11 reviewed backend/recovery files below were rehashed after the combined source freeze and still matched the submitted bytes. UI changes are outside this code-only review; exact final Git SHA/tree, CI, rendered evidence and production receipts belong in the release PR.

The reviewer was given code, explicit product boundaries and local-test context. It did not execute the code, view screenshots, inspect hosted rows, sign in, test mail delivery or verify a deployment. The transfer consumer and legacy inline migration were not included in the main prompt; they were inspected directly while adjudicating findings. A missing source excerpt was not treated as proof that a control was absent.

## Adjudication

The implementing agent and root independently checked the supplied allegations against the source. None demonstrated an introduced blocker. No requested change was applied merely because the reviewer labeled it critical or high.

| Allegation | Source evidence and disposition |
| --- | --- |
| Global quota race because `upload_part` lacks the common lock | False: `upload_part`, `upload_begin`, finalization/cancellation and the inline adapter acquire `calibugan-document-budget`. Reservation size is counted before bytes arrive; fixed part size/index and immutable retries cannot increase it. The completed original replaces its already-counted reservation. Global/owner quota and retry tests cover this accounting. |
| No aggregate SHA-256 validation on downloads | Context omission: `preview/portal-transfer.js` verifies the combined bytes against the original descriptor before returning a Blob. It also checks every part. The browser helper was omitted from this backend prompt; the transfer tests explicitly reject a wrong aggregate digest. The backup reader independently verifies originals against its encrypted manifest. |
| A part read needs a release-row lock to enforce revocation | Each new `file_part` RPC reads current membership, exact recipient/scope/file relationship and `revoked_at IS NULL` in its statement snapshot. Requests after a committed revocation are denied, including after a prior descriptor was fetched. An already-authorized in-flight response cannot be recalled; a row lock would delay the revoke without retracting transmitted bytes. This ordinary in-flight boundary is preserved and not represented as instant erasure. |
| Existing-ID inline re-entry may enlarge an original without quota checks | Context omission: the unchanged inline adapter compares owner, scope, case, name, MIME and exact bytes, raising a conflict when any differ. Existing originals are immutable; there is no update path that grows them. The adapter remains private and the wrapper owns the common budget lock. |
| `.jpe` accepted by JavaScript but rejected by SQL | False: `/\.jpe?g$/i` matches `.jpg` and `.jpeg`; the final `g` is mandatory. SQL accepts the same two extensions, case-insensitively. |

The incomplete first attempt also alleged that retaining completed parts was a storage leak. The parts are the sole stored chunked original: `office_files.content` is null for that representation. Deleting them would destroy the original. Its partial quota claim assumed a mutable administrative quota endpoint or uncounted reservation; neither condition is in the supplied caller model.

## Reviewed file binding

| Source path | SHA-256 |
| --- | --- |
| `app/portal-documents.mjs` | `331da210cc08cee7f695afe5673efd5f6ac3caf1d405dfb9c85234e4267978c7` |
| `supabase/calibugan_chunked_private_documents.sql` | `c573255719d6cf4996c184a2d1d814777f9603674c82cca818d114bde2aa745f` |
| `app/portal-onboarding.mjs` | `e19df29aaad0a3705d28e037c4358dc003486a619a725fdabb773ab27ce3f985` |
| `supabase/calibugan_client_onboarding.sql` | `5ad673a7f7a61366c7bd05fe59494cbd1f86fb64738cd795aa3644341fdf468b` |
| `app/portal-service.mjs` | `91e181eba55bf99876019e39eb1944d80286ea995003fb2a1d8e53f4e92dcbf3` |
| `app/portal-session.mjs` | `1b39febf92c4a92e3df74c635bd369cc79953980c8e4f9c87239c14413a9afc9` |
| `api/client-portal.mjs` | `49b528b706cfec415ae785f192d9467283aaddd6e84d5374a5b9e10273b167a2` |
| `app/portal-recovery-bundle.mjs` | `8610d005f0dfd77950777bec716a9e33156643a11ce69bfd2baaf692bdb5be28` |
| `supabase/calibugan_matter_recovery_export.sql` | `a3571a2fa7890839d9baeef2d1c6356de3a69815072b8637a3ee2017a525ef3d` |
| `preview/portal-backup.js` | `63d150b7fc29aea8a902050a956f39a473e2d908df989c11bdc272b542e04a94` |
| `scripts/verify-portal-backup.mjs` | `9fb61c768749f0a4b24c1d8bb34d1d7546d5a5a8320ae58ee06cdae69ba0021c` |

## Completed reviewer output (verbatim)

The following is untrusted review output, retained for audit. The dispositions above determine the actual release decisions.

```text
### Actionable Findings

**1. Critical: Race Condition in Global Quota Enforcement**
*   **Path/Function:** `supabase/calibugan_chunked_private_documents.sql` / `upload_begin`, `upload_part`, `resource_change`
*   **Conditions:** High concurrency of `upload_begin` or `resource_change` (inline) calls across different owners.
*   **Impact:** The `calibugan_portal.document_usage(NULL)` check inside `upload_begin` (Line 96) and `resource_change` (Line 246) calculates aggregate usage across all owners. However, `pg_advisory_xact_lock` only serializes the *calculation* and *insertion* into `document_uploads` or `office_files`. A concurrent `upload_part` or `resource_change` (for an existing ID) does not hold this specific lock, allowing aggregate bytes to exceed `totalBytes` (250MiB) because the budget lock is only acquired during the *reservation/creation* phase, not the *data ingestion* phase for parts.
*   **Fix:** Ensure all operations that increase the physical byte count on disk (including `upload_part`) acquire the `calibugan-document-budget` advisory lock before checking and updating usage.

**2. High: Insufficient Validation of SHA-256 for Multi-Part Uploads**
*   **Path/Function:** `app/portal-documents.mjs` / `documentAction` (Line 87)
*   **Conditions:** A client/recipient downloads a document that was uploaded in multiple chunks.
*   **Impact:** The code verifies the hash of an *individual* part: `result.sha256 === createHash("sha256").update(content).digest("hex")`. It never verifies the *aggregate* file hash (`expected_sha256`) after all parts are downloaded. A malicious or compromised server could serve parts that are individually correct but combine into a file that does not match the original owner's intended `sha256`, breaking the "immutable hashes" requirement for recipients.
*   **Fix:** In the client-side/consumer logic (or the `documentAction` proxy), maintain a rolling hash or final validation of the concatenated stream against the file's primary `sha256` descriptor.

**3. Medium: Use-After-Revocation in Partial File Reads**
*   **Path/Function:** `supabase/calibugan_chunked_private_documents.sql` / `file_part` (Lines 211-230)
*   **Conditions:** A recipient attempts to read a chunk of a document via `document.part` while a concurrent attorney call to `revoke` is executing.
*   **Impact:** While `read_document` checks `revoked_at IS NULL`, the `file_part` function used for chunked retrieval performs a join on `releases` (Lines 218-220) but does not use `FOR SHARE` or `FOR UPDATE` on the release record. If a release is revoked between the client's initial metadata fetch and a subsequent chunk fetch, the chunk may still be served if the transaction isolation permits.
*   **Fix:** Add `FOR SHARE` to the release selection within `file_part` to ensure the revocation status is stable during the part read.

**4. Medium: Potential Over-Quota via Legacy `resource_change` Re-entry**
*   **Path/Function:** `supabase/calibugan_chunked_private_documents.sql` / `resource_change` (Lines 244-248)
*   **Conditions:** Calling `resource_change` with an existing `id`.
*   **Impact:** The quota check is bypassed if `EXISTS(SELECT 1 FROM office_files WHERE id=...)`. While intended to allow idempotent retries, if the underlying `resource_change_inline` (not provided) allows updating an existing file with larger content, the `n` byte increase is never checked against `ownerBytes` (100MiB) or `totalBytes`.
*   **Fix:** If `resource_change_inline` supports updates, the quota logic must calculate the *delta* and enforce limits regardless of whether the ID exists.

**5. Low: Weak MIME-to-Extension Enforcement**
*   **Path/Function:** `app/portal-documents.mjs` / `filename` (Line 18)
*   **Conditions:** Uploading a file with a mismatching case or non-standard extension (e.g., `.jpe`).
*   **Impact:** The regex `/\.jpe?g$/i` in JS and `lower(nm) LIKE '%.jpg'` in SQL are slightly inconsistent. A file named `test.jpe` might pass the JS `filename` check but fail the SQL `upload_begin` check (Line 79), leading to a 400 error only after a network round-trip.
*   **Fix:** Synchronize extension requirements between `portal-documents.mjs` and `upload_begin`.

### Conclusion
No blockers demonstrating total authorization bypass were found. The per-user/per-scope SQL gates effectively utilize `auth.uid()` and strict role checks. Actionable findings are limited to edge-case quota exhaustion and integrity verification of aggregate chunked streams.
```

## Incomplete first attempt (verbatim)

HTTP 200; `MAX_TOKENS`. This was not accepted as a complete review.

```text
The following actionable findings identify defects in the supplied Calibugan completion candidate.

### 1. Storage Leak of Completed Document Parts
**Severity:** Medium
**Path/Function:** `supabase/calibugan_chunked_private_documents.sql` / `calibugan_portal.upload_complete`
**Conditions:** A chunked document upload is successfully completed.
**Impact:** Document parts are never deleted from `calibugan_portal.document_parts` after being logically moved to `calibugan_portal.office_files`. This causes a permanent storage leak and unnecessary database growth, eventually hitting the 400MiB hard limit (line 128) even if the owner is within their 100MiB quota.
**Smallest Fix:** Add `DELETE FROM calibugan_portal.document_parts WHERE upload_id=target;` inside the `upload_complete` function before the `COMMIT` (around line 161).

### 2. Potential Quota Bypass via Concurrent Upload Completion
**Severity:** Medium
**Path/Function:** `supabase/calibugan_chunked_private_documents.sql` / `calibugan_portal.upload_complete`
**Conditions:** Multiple large chunked uploads are initiated within the quota, but their combined size exceeds the quota upon completion.
**Impact:** While `upload_begin` (line 95) checks the quota including "uploading" states, `upload_complete` does not re-verify the quota. If an owner has multiple pending uploads and the practice administrator reduces the quota or other files are added in the interim, `upload_complete` will finalize the file regardless of the current usage.
**Smallest Fix:** Add a quota check in `upload_complete` similar to line 95: `IF calibugan_portal.document_usage(u.
```

## Remaining release gates and limitations

At this source checkpoint, local combined checks reported 145 passing tests, syntax checks and a production build. The new Chromium/WebKit completion acceptance suite has not yet run remotely. Publish the candidate through its normal draft PR, verify exact content-tree binding, inspect successful CI and actual rendered artifacts, apply only reviewed additive migrations, then merge/deploy and exercise the real canonical Review workflow. Those outcomes must not be inferred from this code review.

Email setup remains honestly gated until an approved sender, target Auth settings, redirects/security requirements and actual delivery are verified. Public contact approval remains a separate unresolved input. The isolated recovery verifier restores selected private business data into memory only; it is neither hosted Auth recovery nor a full provider backup.
