# Calibugan private document scanner

This is an executable Node 24 worker for the document quarantine contract. It
streams a private original into a bounded 25 MiB allocation, verifies its
immutable object identity, whole SHA-256, logical part hashes and PDF/PNG/JPEG
signature, then sends those same bytes through ClamD's real `INSTREAM` protocol.
A real, current clean result can be submitted only through the database's leased
completion transition.

Source, unit tests, and protocol tests do not establish an operational scanner.
The production activation gate remains closed until the persistent host, real
definitions, machine identity, exact deployed candidate, and complete hosted
journey have passed acceptance. Provisioning that host and its recurring cost
are a separate operational decision. This directory neither provisions a host
nor changes a provider.

## Monitoring and cutover

Use the [operator checks](../../docs/DOCUMENT-OPERATIONS.md) to compare the
private worker's readiness with the database queue and retained record manifest.
A worker can be idle while failed originals are awaiting review. The operator
queries add no permissions or background connections. Neither health route
returns a job identifier or document content.

## Boundaries and behavior

The worker has no browser endpoint, no direct table write, no service-role key,
no public Storage URL and no mark-clean operation. It uses a dedicated verified
Supabase Auth principal registered in `document_principals` as a scanner. That
principal must have **no practice membership**. Database RPCs derive identity
from `auth.uid()` and Storage RLS permits only the original of an active lease.
The normal account JWT is obtained and refreshed by
`app/document-machine-auth.mjs`; a 401 invalidates only the rejected token.

Originals remain unavailable on timeout, unavailable providers, invalid hashes,
stale definitions, changed object identity, expired/reclaimed leases, encrypted
documents or exceeded inspection limits. The worker never turns one of these
results into clean. ClamD detection names are reduced to fixed safe reason codes;
provider bodies, tokens, private locators and original contents are not logged.

ClamD's TCP protocol provides no encryption or authentication. The supplied
Compose topology therefore gives `clamd` only an **internal** network, with no
published port and no outbound network. The worker alone joins that network.
FreshClam has outbound connectivity and writes the persistent definitions volume;
ClamD mounts that volume read-only and checks it every minute. The worker uses
outbound HTTPS for its bound Supabase project. Worker health HTTP binds to
container loopback and is not published.

| Control | Implemented contract |
| --- | --- |
| Original | At most 25 MiB; PDF, PNG or JPEG; one-MiB logical parts |
| Storage identity | Fixed private bucket, object UUID, exact path, size, MIME; pre/post provider version and ETag equality |
| Exact bytes | Whole SHA-256 and every part hash computed from the downloaded bytes, then those same bytes sent to ClamD |
| Scanner | ClamAV VERSION before and after the scan; a definitions or engine change blocks the result |
| Definitions | At most 48 hours old; at most 60 seconds ahead of the worker clock |
| Lease | Five-minute database lease; periodic renewal, cancellation on loss, serialized renewal before completion |
| Completion | One random command UUID and the identical immutable evidence on retry; database canonical report hash and audit transition |
| Clean lifetime | Database policy: 30 days, with rescan eligibility one day before expiry; access gates remain authoritative |
| Uninspectable input | Encrypted, malformed or resource-limited inspection remains blocked |

The Storage metadata adapter uses
`GET /storage/v1/object/info/authenticated/{bucket}/{path}`. Its `size` and
`content_type` are **top-level** fields; `metadata` is caller metadata and is not
trusted for size. Original bytes use the authenticated object endpoint with no
transformations, signing URL or content encoding. The database's insert-only
object policies are mandatory; pre/post metadata checks supplement them.

## Repository and database interface

The dependency-injected interface allows protocol and orchestration tests
without authorizing a test to write provider data:

| Method | Authenticated RPC or operation |
| --- | --- |
| `claim({signal})` | `calibugan_portal_scan_claim({})` |
| `renew(job, {signal})` | `calibugan_portal_scan_renew({job_id, lease_token})` |
| `complete(job, {commandId, evidence}, {signal})` | `calibugan_portal_scan_complete({job_id, lease_token, command_id, evidence})` |
| `getOriginal(job, {signal})` | Authenticated metadata and byte requests; returns `{objectId, size, body, verifyBinding}` |

Claim returns `null` for no eligible work, otherwise:

```js
{
  jobId, leaseToken, leaseExpiresAt, fileId,
  bucket: "calibugan-private-originals", path, objectId,
  size, sha256, mime, policyVersion: "clamav-v1",
  parts: [{ index: 0, bytes, sha256 }] // contiguous zero-based indices
}
```

Renewal returns `{leaseExpiresAt}` and preserves the original claim start time.
Completion receives:

```js
{
  outcome: "clean" | "infected" | "integrity_blocked" | "error",
  sha256, bytes, objectId, policyVersion,
  engine, definitionsVersion, definitionsUpdatedAt, scannedAt,
  reason, // omitted for clean; a fixed code otherwise
  partHashes: [{ index, bytes, sha256 }]
}
```

Fields describing observations can be `null` on an error that occurred before
those observations existed. Expected values are never substituted for missing
observations. Clean and infected evidence require complete matching measurements.
The SQL transition revalidates current identity, lease, exact content binding,
time policy and evidence. It must accept an exact completed-command replay
before checking the now-consumed lease, while rejecting a changed payload.
Database policy owns retry eligibility and attempt limits; the worker does not
silently reclassify or requeue records.

## Configuration

Use the reviewed official `clamav/clamav:1.4.7_base` release. Compose supplies that
version as its default; **resolve and record its immutable image digest before
activation**, and set `CLAMAV_IMAGE` to that digest. Supply an approved Node 24
image by digest in `NODE_IMAGE`. The supplied daemon configuration is compatible
with 1.4.7; newer `Enable*Command` options are deliberately absent because that
LTS version does not recognize them.

The worker uses only Node built-ins. The Docker build copies only its source and
the two shared authentication files. `Dockerfile.dockerignore` limits the build
context to that allowlist. There is no npm install step and no original data in
the worker image.

| Variable | Source or default |
| --- | --- |
| `SUPABASE_URL` | Exact HTTPS project origin |
| `SUPABASE_ANON_KEY_FILE` | Mounted public/publishable key; never a service-role or secret key |
| `CALIBUGAN_SCANNER_USER_ID` | Exact registered nonhuman Auth UUID |
| `CALIBUGAN_SCANNER_EMAIL_FILE` | Mounted machine account email |
| `CALIBUGAN_SCANNER_PASSWORD_FILE` | Mounted password, at least 24 characters; plaintext environment passwords are rejected |
| `CLAMD_HOST`, `CLAMD_PORT` | `clamd`, `3310` on the private network |
| `CLAMD_TIMEZONE` | `UTC`; VERSION database timestamps require the daemon's UTC timezone |
| `CLAMD_TIMEOUT_MS` | `120000` absolute request duration |
| `SCANNER_PROVIDER_TIMEOUT_MS` | `120000` for original transfer and provider requests |
| `SCANNER_DEFINITIONS_MAX_AGE_SECONDS` | `172800`; worker accepts a stricter value but not a larger one |
| `SCANNER_POLL_INTERVAL_MS` | `5000` |
| `SCANNER_HEALTH_PORT` | `8787`, container loopback only |
| `SCANNER_ONCE` | `true` processes at most one eligible job; normally absent |

Compose additionally requires paths `SUPABASE_PUBLIC_KEY_FILE`,
`SCANNER_EMAIL_FILE` and `SCANNER_PASSWORD_FILE` on the approved host. Store these
outside the repository. Grant the container's unprivileged `node` user read
access to those files without making them world-readable. Local Compose file
secrets preserve host file permissions; do not assume a secret mount fixes an
unreadable host file. Never print secret values in a command or capture them in
deployment evidence.

The Compose limits are 4 GiB for ClamD, 2 GiB for FreshClam and 256 MiB for the
worker. Actual host memory and update/reload behavior must be measured during
acceptance. Definitions persist in one volume. ClamD temporary inspection files
use a 256 MiB tmpfs; the worker itself does not write originals to disk. Configure
outbound host rules for the exact Supabase HTTPS origin and FreshClam's documented
DNS/definition services. Exposing port 3310 is never an acceptance workaround.

## Deployment and activation sequence

1. Apply all three reviewed migrations in this exact order, preserving their
   disabled defaults: `calibugan_private_object_documents.sql`, then
   `calibugan_document_scan_worker.sql`, then
   `calibugan_private_document_capacity.sql`. Existing database originals and
   release identifiers must remain intact. Only after all three schemas are
   present may the authorized operator enable staging; keep new object uploads
   disabled until activation acceptance. Provision and register the dedicated
   scanner principal through the authorized operator path. The complete release
   sequence is recorded in `docs/PRIVATE-OBJECT-DOCUMENTS.md`.
2. Record the exact source commit, Node/ClamAV image digests, schema identity,
   daemon configuration hash, machine UUID and policy version. Place secret files
   outside the checkout and verify their read permissions without displaying
   contents. Preserve the reconciled required-authenticator baseline and verify
   current remote ancestry, exact-candidate CI and deployment evidence before
   claiming release completion.
3. On the approved persistent host, use an operator environment file outside the
   repository and start the supplied private topology:

   ```sh
   docker compose --env-file /approved/scanner/deployment.env -f services/document-scanner/compose.yaml build worker
   docker compose --env-file /approved/scanner/deployment.env -f services/document-scanner/compose.yaml up -d
   ```

4. Wait for real definitions and the actual daemon. Run the included acceptance
   probe inside the worker network:

   ```sh
   docker compose --env-file /approved/scanner/deployment.env -f services/document-scanner/compose.yaml exec worker node services/document-scanner/src/verify-clamd.mjs
   ```

   This probe checks current VERSION, a synthetic clean sample and the harmless
   EICAR antivirus test string through the actual TCP implementation. It reports
   `completeActivationAcceptance: false`: those checks alone do not prove Storage,
   database permissions or the application journey. A separately mounted synthetic
   password-protected PDF can be checked with `--encrypted-fixture /fixture.pdf`;
   a successful normal scan of that encrypted fixture is a release blocker.
5. With synthetic practice records, prove quarantine → exact real scan → explicit
   release → authorized client download → revocation → encrypted recovery. Cover
   stale definitions, stopped ClamD, exceeded archive/scan limits, wrong object or
   hash, expired/reclaimed lease and loss of the scanner principal. Demonstrate
   that ordinary accounts cannot claim, complete, read originals or sign URLs.
   Confirm an uninspectable fixture never becomes available.
6. Copy existing originals without deleting database bytes. Record the complete
   file/part/release manifest, verify exact hashes, scan the copied originals and
   compare record/release fingerprints. An infected, blocked or missing legacy
   original requires its own controlled resolution; it cannot be silently
   certified or omitted from recovery.
7. Activate only through the reviewed database policy after host evidence and the
   deployed application journey pass. Observe queue age, renewal failures,
   freshness, failures and capacity on the persistent host. Keep evidence bound
   to the exact deployed commit and policy.

## Failure and rollback

Stopping the worker, losing its principal or failing to update definitions keeps
unverified work unavailable. Restore the actual dependency and let the database's
controlled retry policy issue a new lease. A worker that loses its lease cancels
its requests and cannot complete that attempt. It never uses another identity
or bypasses RLS to finish a job.

After quarantine activation, disabling **new uploads** is an acceptable rollback.
Removing the scan gate or treating retained database originals as already clean
is not. Retained originals support controlled recovery; any storage rollback
must preserve the same scan and recipient authorization gates. No destructive
retention or object deletion is performed by this worker.

## Capacity and retained-transfer cleanup

The third migration prevents repeated upload/cancel attempts from accumulating
unaccounted append-only objects. Logical document allowances remain **100 MiB
per owner and 250 MiB for the practice**. Separate policy columns budget original
objects and staging objects; each defaults to the same 100/250 MiB limits:

| Physical pool | Owner limit | Practice limit |
| --- | --- | --- |
| Originals | `original_owner_budget_bytes` | `original_total_budget_bytes` |
| Staging parts | `staging_owner_budget_bytes` | `staging_total_budget_bytes` |

Each new object upload reserves room for both copies under the existing common
quota lock. The object path retains the original logical checks but no longer
depends on the unrelated 400 MB PostgreSQL byte-size fuse. Legacy database
uploads retain that fuse and all their existing rules. Increasing a physical
budget requires an explicit operational capacity decision and does not increase
the user's logical document allowance.

Staging accounting includes every **prepared** part, even if its provider write
or completion response was never observed. It also reserves the remaining bytes
of active uploads. Cancellation and expiry release only that unallocated
remainder. Prepared parts remain charged after cancellation, expiry and successful
completion. This prevents a provider write that arrives late from escaping the
budget. Provider metadata alone is insufficient for this calculation.

Original accounting includes existing files, active upload reservations, and one
additional original-sized hold for each cancelled or expired object upload that
ever obtained a finalization lease. Multiple retries of that same immutable path
count once. This protects the interval in which an original may have been stored
but its database completion has not been confirmed. The schema serializes begin,
part preparation/commit, finalization, cancellation and activation using the same
quota lock. Exact retries reuse an existing reservation rather than charging a
second one.

Exhausted physical capacity returns `PDS08`; cleared documents remain readable.
An authorized database operator can inspect aggregate charged capacity without
downloading any document:

```sql
SELECT calibugan_portal.object_original_usage(NULL) AS original_bytes_charged,
       calibugan_portal.object_staging_usage(NULL) AS staging_bytes_charged;
```

**This release contains no deletion or hold-release command.** Before a separately
approved cleanup change, create a manifest of exact provider object IDs/paths,
sizes and hashes; match it to the upload/part/finalization ledger; identify every
outstanding lease; and preserve original/release identities and the audit trail.
Unknown provider objects block acceptance until reconciled. A completed upload's
staging copy may be a cleanup candidate only after its immutable original and
recovery route have been verified. A cancelled upload may also have an original
from an interrupted finalization, so inspecting staging alone is insufficient.

A future cleanup implementation must revoke or finish writers, allow their
bounded requests to settle, verify provider deletion, and record an audited
capacity reconciliation before releasing a hold. It must not delete retained
legacy originals, weaken the clean gate, erase accounting rows to create room,
or infer deletion from a timeout. Until that reviewed mechanism exists, stop new
uploads at the limit or approve additional physical capacity with recorded host
and storage evidence. Automatic cleanup is deliberately absent.

## Verification and evidence labels

Run local tests from the repository root:

```sh
node --test test/document-scanner*.test.mjs
node --test test/document-capacity-db.test.mjs
```

The protocol suite opens real local TCP sockets and validates NUL framing,
big-endian chunk lengths, exact transmitted bytes, reply bounds, malformed
responses, absolute timeout and cancellation against a deterministic daemon
double. Repository and worker suites cover Storage identity checks, restricted
RPC shapes, credential-safe errors, exact hashes, MIME binding, stale/changed
definitions, lease renewal/loss, and canonical completion retries. These tests
**do not contain an antivirus engine** and must be reported as protocol and
orchestration tests. Record real ClamAV acceptance separately, including engine,
definitions version/time, configuration, source and host identity.

Primary implementation references:

- [ClamD protocol](https://docs.clamav.net/manual/Usage/ClamdProtocol.html)
- [Official ClamAV containers](https://docs.clamav.net/manual/Installing/Docker.html)
- [ClamAV 1.4.7 daemon configuration](https://github.com/Cisco-Talos/clamav/blob/clamav-1.4.7/etc/clamd.conf.sample)
- [Supabase Storage authenticated object info](https://github.com/supabase/storage/blob/master/src/http/routes/object/getObjectInfo.ts)
- [Supabase Storage info response](https://github.com/supabase/storage/blob/master/src/storage/renderer/info.ts)
