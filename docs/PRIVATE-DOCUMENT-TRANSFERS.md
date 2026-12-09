# Private document transfers

## Scope and capacity

The authenticated portal accepts PDF, PNG and JPEG originals up to **25 MiB**. Transfer parts are **1 MiB**, so base64 JSON requests and responses fit the existing 3,000,000-byte application limit and Vercel's default 4.5 MB request/response limit. This requires no larger-function setting, new API key, Storage bucket or paid plan.

The allocation is **100 MiB per owner across Live and Review combined**, with a **250 MiB total document budget** for the installation. Both limits count completed originals and the full reserved sizes of unfinished uploads. The total is shared; it is not 250 MiB per account. A common transaction advisory lock serializes reservations and legacy uploads. Before new writes, a conservative 400,000,000-byte database-size guard also protects remaining capacity. Actual database consumption includes indexes, TOAST and dead tuples, so the logical document allowance is not a promise of unlimited database capacity.

Provider metadata at design time identified the existing dedicated project as Free, approximately 12.4 MB, with no document rows or Storage objects. Supabase documents a 500 MB Free database allowance; disk and WAL consumption are separate. These are deployment observations and plan constraints, not an automatic upgrade authorization.

## Original and release model

Existing `office_files.content` rows remain byte-for-byte unchanged. Existing file IDs, matter bindings, release foreign keys and release snapshots are retained. Legacy inline downloads and text-document releases remain compatible.

New originals use immutable `document_parts` rows and a completed `office_files` metadata row. The database validates part indices and exact lengths, computes each part's SHA256, then verifies the ordered whole-file SHA256 and MIME signature before atomically creating the completed file and one upload event. Finalization does not store a second complete copy. Only a completed file can be selected for release.

The expected whole-file checksum is an integrity commitment, not proof of legal authenticity, document truth or malware scanning. The current application does not scan documents for malware or render their contents inline.

## API contract

All operations use the existing authenticated, same-origin, no-store JSON API. Actor, role and scope membership come from the verified server session. Request identity fields cannot grant access.

| Operation | Inputs besides `scope` | Result |
|---|---|---|
| `office.upload.begin` | `id`, `caseId`, `name`, `mime`, `size`, `sha256` | Upload state, part size, received indices and expiry |
| `office.upload.part` | `id`, `index`, `base64` | Exact part receipt |
| `office.upload.complete` | `id` | Completed immutable file ID |
| `office.upload.cancel` | `id` | Cancellation of an unfinished owned upload |
| `office.file` | File `id` | Legacy bytes or a chunk descriptor |
| `office.file.part` | File `id`, `index` | Current owner's authorized part |
| `document` | Release `id` | Approved legacy content or chunk descriptor |
| `document.part` | Release `id`, `index` | Current recipient's authorized part |

The chunk descriptor contains `name`, `mime`, `transfer: "chunks"`, `size`, `sha256`, `chunkSize`, and `parts`. Parts return `index`, `base64`, `sha256`, and `bytes`. The backend checks returned part integrity. The browser must verify the assembled whole-file hash before creating the requested download.

The register returns `file_bytes` for the current owner's completed and reserved usage across both scopes, `file_limit`, `file_max`, `file_usage_scope: "account"`, and `file_reserved_bytes`. It does not reveal another owner's usage or files.

## Retry, expiry and cancellation

Beginning the same upload ID with identical metadata returns its current received indices. A changed payload under that ID fails. Exact repeated parts return the same receipt; changed bytes at a previously used index fail, including after finalization. Completing an already completed upload returns its original ID without another event.

Only unfinished transfers expire after 24 hours. Expired parts are removed during a subsequent successful upload-begin or legacy upload operation under the shared budget lock, retaining the minimal upload state. An expired or cancelled ID cannot be reused. Cancelling a pending upload releases its reserved allowance and removes only its staging parts. Completed originals never expire or become deletable through cancellation.

An interrupted browser session can resume by presenting the same file and in-memory upload ID. The server protocol supports resume; durable browser persistence of private file bytes or identifiers is not required or claimed.

## Access and revocation

Every part request checks current membership and owner or recipient authority. Private tables deny direct authenticated/anonymous reads and writes. New helper functions are private or explicitly role-gated, with fixed search paths. The old internal upload helper is no longer directly executable by authenticated callers, so it cannot bypass the common budget.

Recipient requests identify a release, not an arbitrary original file. The database binds that release to the exact recipient, scope, author and matter, and requires it to remain unrevoked. Subsequent part requests fail after release revocation or recipient-capability removal. No public URL, signed download URL or reusable external bearer link is issued. Bytes already downloaded by an authorized recipient cannot be recalled.

## Recovery and rollback

Committed original parts are database rows and therefore belong in an authorized database export together with their metadata and releases. The local behavioral suite creates a valid synthetic three-page raster PDF at the exact 25 MiB boundary, uploads and reads its parts, snapshots the isolated PGlite database, restores it, and rechecks its whole hash, original ID, release metadata and wrong-recipient denial. This proves an application/schema restoration round trip using synthetic data. It does not prove that hosted provider backups exist or have been restored.

Supabase's Free plan does not include the documented Pro/Team/Enterprise daily backup entitlement. The provider recommends regular off-site logical exports for Free projects. Storage object bytes are excluded from database backups, which is one reason this bounded implementation keeps originals in the existing database rather than adding a separate object recovery system.

The additive rollback script disables new chunk upload writes. It retains all completed files, parts, release snapshots and audit records, and leaves current authenticated reads and unfinished-transfer cancellation available. A frontend rolled back to a version that predates chunk support cannot assemble new larger originals; retain the compatible download path when pausing uploads. No rollback script drops or rewrites originals.

## Evidence and sources

- `test/portal-documents.test.mjs`: service-side metadata, role/scope/capability and integrity checks.
- `test/portal-documents-db.test.mjs`: actual committed PostgreSQL functions, roles and RLS; legacy preservation, 25 MiB transfer, retry changes, quota reservations, competing requests, expiry/cancel, current membership, release revocation, snapshot restore and additive rollback.
- [Vercel function limits](https://vercel.com/docs/functions/limitations): default payload limits and paid large-request opt-in.
- [Supabase plan allowances](https://supabase.com/docs/guides/platform/billing-on-supabase) and [database versus disk size](https://supabase.com/docs/guides/platform/database-size).
- [Supabase backup scope](https://supabase.com/docs/guides/platform/backups): plan entitlement and exclusion of Storage object bytes.
- [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control): signed URLs are authorized when issued rather than rechecking policy on each use.

Documentation records implemented contracts. Hosted migration, exact release CI, canonical deployment and an actual authenticated transfer require separate release evidence.
