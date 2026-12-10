# Private originals, quarantine and recovery

This capability is staged behind an operator activation gate. It preserves the existing practice and file identities. It must not be described as operational merely because its source or migrations are present.

## User workflow

An authorized attorney chooses an original PDF, PNG or JPEG of at most 25 MiB. The browser sends the existing one-MiB chunks through the authenticated application. Completion saves an immutable original and queues its security check. A pending or blocked file stays visible in its matter, with download and release actions unavailable. Refresh shows the latest availability; the screen does not imply that an unfinished check has succeeded.

Only an exact-byte clean scan enables protected reads. The attorney must still separately approve the recipient-bound release. Each client chunk request checks the current account, membership, release, original and scan evidence; revocation or expiry during a transfer stops subsequent bytes. The server repeats authorization after its Storage read before returning the part.

A recovery copy remains a complete encrypted v1 bundle of one selected matter. If any original is unavailable, the operation fails instead of silently omitting it. The passphrase remains in the browser. Reconstructing that bundle restores inert release history in an isolated database, never live memberships, scanner trust or client permissions.

## Storage and authority

Two private buckets separate one-MiB staging objects from originals up to 25 MiB:

| Bucket | Immutable key | Access |
| --- | --- | --- |
| `calibugan-private-staging` | `<scope>/<owner UUID>/<matter UUID>/<file UUID>/parts/<index>-<SHA-256>` | Gateway only, for a live authorized capture/finalization. |
| `calibugan-private-originals` | `<scope>/<owner UUID>/<matter UUID>/<file UUID>/original-<SHA-256>` | Gateway during its exact finalization lease, or for a current clean original; scanner only for its active claimed job. |

Provider locators, tokens and upload leases stay on the server. Ordinary attorney/client JWTs receive no direct Storage read or signed-URL capability. Operation-aware policies allow only the narrow authenticated upload/info/download operations. Restrictive policies protect these buckets even if an unrelated permissive policy is later added. Neither machine can overwrite or delete an object.

The gateway and scanner are different verified, nonanonymous Supabase Auth accounts registered by the database operator in `document_principals`. They must have no practice memberships. The database derives each machine identity from `auth.uid()`, checks that it is current and active, and grants only its specific procedures. Browser input never supplies a trusted actor, path, verdict or object binding. The runtime accepts a publishable/anon project key, not a service-role key.

Each upload/migration lease records a fingerprint of the approving owner’s current verified TOTP factor IDs. Removing or replacing a factor invalidates previous leases; the owner must authorize a fresh lease from a currently verified AAL2 session to resume the same immutable upload. Machine accounts remain AAL1 without portal memberships or human TOTP factors. Machine readiness, owner authority and wall-clock expiry are rechecked after blocking locks and before mutation.

The gateway validates part size/hash, writes without upsert, reads back the stored bytes and commits a receipt through the trusted procedure. Finalization assembles the bounded ordered manifest, checks size, signature and complete SHA-256, writes the immutable original, reads it back, and atomically commits the file binding, quarantine job and audit. Retry capabilities are random, short-lived and bound to the approved owner/matter. Current authority is checked again at commit.

The scanner obtains a five-minute job lease, reads the bound stored original, measures its full and per-part hashes and sends those same bytes to ClamD. Clean evidence includes object identity, hashes, size, policy, current engine and definitions, observation time and the completed command. The database computes the canonical report hash and commits evidence, availability, command receipt and audit together. A stale worker cannot complete a reclaimed lease. There is no mark-clean operation.

The initial policy permits definitions at most 48 hours old, clean evidence lasting at most 30 days, and rescan eligibility one day before expiry. Encrypted/uninspectable documents, limits, corruption, scanner failure or stale evidence remain unavailable. Dependency errors have bounded retries; documented operator remediation can schedule another real scan without granting access.

## Source and migration order

Apply the existing hosted baseline, including chunked private documents, matter recovery export and the required-authenticator migration, before these additive migrations:

1. `supabase/calibugan_private_object_documents.sql`
2. `supabase/calibugan_document_scan_worker.sql`
3. `supabase/calibugan_private_document_capacity.sql`

Apply `supabase/calibugan_current_sessions.sql` after mandatory MFA and `supabase/calibugan_document_sessions.sql` after step 3 and the current-session patch. Both are included in the combined Review staging and upgrade transactions. The first can also protect an existing portal before object storage is installed. Check the Auth schema and MFA path on an isolated copy before rollout. Reissue in-flight transfer leases through the authenticated flow. Existing leases without a session binding cannot authorize access. Never backfill a session from the last login or disable the check. See [isolated acceptance](ISOLATED-ACCEPTANCE.md).

Defaults leave staging and new object uploads disabled and the old working path intact. The policy cannot be removed or have its activation undone after cutover. A rollback can pause new uploads while retaining scan-gated reads, original bytes, objects and release history.

Capacity accounting must include retained staging and possible final originals after canceled or expired uploads, as well as active reservations. Copying to private Storage does not authorize higher allowances. Prepared immutable objects remain charged; this release does not delete or forgive those holds. Any later cleanup requires exact object/lease reconciliation and its own approved retention decision. See the scanner runbook for the capacity procedure.

## Runtime configuration

The existing `CALIBUGAN_AUTH_URL` and public `CALIBUGAN_AUTH_KEY` remain the bound project. The application additionally needs these server-only values through its authorized secret/runtime provider:

- `CALIBUGAN_DOCUMENT_GATEWAY_USER_ID`
- `CALIBUGAN_DOCUMENT_GATEWAY_EMAIL`
- `CALIBUGAN_DOCUMENT_GATEWAY_PASSWORD` — a generated machine secret of at least 24 characters.

No browser bundle consumes these values. The gateway caches and refreshes only its exact verified machine session. Partial configuration fails closed on document operations. The worker has separate mounted secret files and no practice membership; its configuration and private container topology are in [the scanner runbook](../services/document-scanner/README.md).

Do not add a machine principal to a practice membership to make a failed request work. Do not substitute a service-role key, a public bucket, a signed URL or a manual clean flag.

## Copy-first migration

The migration script reads a paginated, current-owner inventory and compares canonical file metadata before and after copying. It never changes file IDs, releases, memberships or the activation policy.

`scripts/migrate-documents-to-private-storage.mjs` defaults to a read-only inventory report. A copy run requires `--apply`, a short-lived owner access-token file and a separate gateway-secret file, all outside the repository. Its named `object_migrate_prepare` call authorizes each existing original. The gateway reads old bytes through the narrowly bound migration lease, copies the exact original and queues the actual scan. Database originals remain retained. Names, document contents and credentials are omitted from the resulting report.

The script's gateway secret JSON contains only `machineUserId`, `machineEmail` and `machinePassword`. Never commit it or the access-token file. It writes a new report with restrictive permissions and refuses to overwrite an existing report. A report's completed copy is not a clean verdict or activation proof.

Before cutover, reconcile every original and all open old-style captures. The activation trigger requires the real scanner procedures, registered principals, an acceptance-evidence digest and complete copy/scan coverage. A proven infected original is blocked even during staging. No legacy original is automatically marked clean. The exact deployment, genuine hosted provider flows, persistent host and migration parity remain separate required evidence; a digest field alone is not that evidence.

## Verification boundaries

Unit/protocol tests, actual SQL role tests in PGlite, intercepted browser acceptance and a real local ClamAV process answer different questions. The release report must identify each boundary. A local clean/EICAR/encrypted-file test does not establish a deployed worker or actual Supabase Storage permissions. A real hosted attorney/client-only journey and actual human pilot remain necessary before broader client use.

Primary provider references checked for this implementation:

- [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
- [Operation-aware Storage policy helpers](https://supabase.com/docs/guides/storage/schema/helper-functions)
- [Authenticated Storage downloads](https://supabase.com/docs/guides/storage/serving/downloads)
- [Official ClamAV releases](https://www.clamav.net/downloads)
- [ClamD protocol](https://docs.clamav.net/manual/Usage/ClamdProtocol.html)
