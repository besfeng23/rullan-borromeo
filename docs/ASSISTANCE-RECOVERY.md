# Assistance upgrade and rollback evidence

The 10 December Manila rehearsal supersedes the earlier digest. From the same predecessor, the session-aware upgrade SHA-256 was `c432e63fa3508c575b939dcb646d331f6692307ad88b59b3e81a7097cf3126ce`. The isolated runner read the pinned Git blobs from a verified local copy in place of the checkout. Seven earlier review rows, one active release and a 705-byte original survived. The subsequent paired history contained ten rows. Both isolated restores passed, with no restored access, live releases or scanner authority. A corrupted copy and stale scan were rejected. See [separate service checks](ISOLATED-ACCEPTANCE.md). No hosted backup or restore was performed.

## Earlier transaction

On 9 December 2026, a local rehearsal started from PR #9 commit `45dc1b6e31925c01a08677325a1e0249606556aa`, tree `f518efda32113664ee112d1afd8963ae1f873e02`. The staged upgrade transaction had SHA-256 `a6ffd9222ac6a7c41aad2e7a3b8f54a0bda5c5ad0e893f537c5d3a5a428e667b`. A different digest requires another rehearsal before relying on these results.

## Reproduce the database check

Use a checkout containing the predecessor tree and installed dependencies. The command reads the pinned migrations and fixture from local Git. It has no hosted target. A shallow checkout that lacks that tree cannot perform this comparison.

```sh
node scripts/upgrade-assistance.mjs
```

The fixture used one fictional Review matter, simulated identities, in-memory Storage HTTP and a synthetic scan verdict. PGlite ran the repository migrations, authenticated SQL functions, row policies and access checks. Two independent recovery databases verified encrypted copies before and after the upgrade.

| Check | Observed result |
| --- | --- |
| Previous records | One matter, two work items, one draft, fourteen events, seven review rows, one release and one release audit entry. All records matched after staging, excluding the export timestamp. |
| Original | The retained inline bytes, object-backed gateway download and both restored files matched the 705-byte fictional PDF. SHA-256 was `4358fa7cbb4ad27d3e2de8d7fc1963f8759ac4ac3746d9b0c4d571daece71d35`. |
| Access | Staging denied review operations. Unlock without a transaction-specific decision failed. A different author, a client and an AAL1 session could neither export nor reserve a check. Human scanner claims and direct ledger reads failed. |
| Assistance | A duplicate reservation was refused. With assistance disabled, a send was refused before transport. The ordinary review and exact client release were still readable. |
| Paired findings | Two fictional comparisons for one draft survived the second encrypted restore. The original corrected decision and release remained intact. The second archive held ten review rows. This check supplied known pairs directly to SQL and did not invoke Gemini. |
| Recovery | A one-byte archive alteration failed authentication. Both restores recorded zero active permissions and zero active releases. Machine principals, leases and operational reservations stayed outside the recovery data. |
| Suspension | Locking the review commands and pausing uploads preserved the owner's encrypted export and the client's previously approved update. A changed scan policy then blocked document reads and the whole export. |

## Separate local scanner run

At 13:21 UTC on 9 December, a loopback ClamD 1.4.7 daemon used verified definition files, daily version 28206 dated 06:24:59 UTC. The package signature matched the previously pinned local signing key. The scanner accepted a clean sample, detected the harmless EICAR test and returned the encrypted-document error for a synthetic protected PDF. A separate two-part PDF passed the document pipeline with this daemon. Mid-download client revocation stopped delivery and preserved the attorney's original. The process was stopped and its loopback port confirmed closed.

For another local check with a loopback daemon and a known synthetic encrypted file, use the scanner's configured port for both commands.

```sh
CLAMD_HOST=127.0.0.1 CLAMD_PORT="$port" node services/document-scanner/src/verify-clamd.mjs --encrypted-fixture "$fixture"
CALIBUGAN_TEST_CLAMD_PORT="$port" node --test test/private-documents-integration.test.mjs
```

The daemon run used simulated Auth and Storage HTTP and real local SQL. The deployed scanner identity, queue, private storage, authorization, backups and restoration remain separate hosted checks.

## Suspension sequence

1. Disable `CALIBUGAN_ASSISTANCE` in the serving runtime. Confirm that a previously eligible fictional preview can no longer be submitted. Leave the reservation ledger and previously selected evidence intact.
2. If the wider workflow must stop, disable new review actions and apply [the command lock](../supabase/operations/calibugan_matter_lock.sql). Keep the extended export, scanner enforcement and original objects in place. Pause new uploads separately if needed.
3. Verify the exact existing recipient view and compare a new owner archive with the saved inventory. Preserve the evidence and investigate any discrepancy before reactivation. Follow [matter recovery](REVIEW-RECOVERY.md) for the scope of one archive. A separate verified hosted backup and restoration process is required for the full deployment.
