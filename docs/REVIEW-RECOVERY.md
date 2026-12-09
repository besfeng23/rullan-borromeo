# Recovering a matter with a change history

An owner can keep an encrypted copy of one matter, including its decisions, unresolved work and original documents. An assignment gives the assignee no export permission.

## Release order

1. Confirm the target and verify a restorable backup before changing a hosted database. After the MFA and private document migrations, use `node scripts/stage-matter-sql.mjs` for a first installation. For an existing complete review installation with the earlier history extension, use `node scripts/stage-matter-sql.mjs --upgrade` instead. The upgrade checks its baseline and keeps the earlier data, original export and team grants. Both commands emit a transaction for review and neither connects to a database. The transaction locks the six review, team and research commands before commit. Leave them locked through acceptance. Existing pending proposals from the earlier version need a fresh comparison because the original document list is now part of the version check. Reject the stale proposal with a reason before resubmitting it.
2. Use the updated browser, service and verifier together. Confirm a fictional Review matter returns `reviewHistory.version = 2` and `counts.reviewRows`. Verify that a different owner, an assignee and an AAL1 session cannot export it.
3. Once the other release checks pass, the server setting `CALIBUGAN_MATTER_REVIEW=true` requires the history extension on every new export. An earlier database response then fails visibly. Previously saved archives with either version of the extension, or without any extension, remain readable using the updated verifier.

## What the copy contains

The archive retains its v1 encryption format. The review extension sits inside the authenticated metadata, with a total and separate counts for seven collections. It preserves proposals and corrections, findings and their resolutions, dependency links, decision receipts, research items, assignments and team events. The second version also records source details, reported receipt dates, reasons for deferral, supersession links and the paired evidence for new findings. A reported receipt is not a legal finding of service. Earlier findings can lack source quotations. Research includes retired items, sources and templates originating in this matter. The archive omits collections originating in other matters. Saved draft text and citations remain in the original entries.

Memberships, active grants, credentials, provider permissions, operational request limits and machine leases are excluded. Team activity identifies the historical participants. It conveys no authority.

The combined metadata limit remains 2 MiB. Up to 4,096 review records and 100 MiB of originals can be included, subject to the existing file limits. Oversized records, missing history, invalid links and unavailable originals prevent an export. The application never issues a partial copy.

## Verification and rollback

Run `node scripts/verify-portal-backup.mjs /path/to/copy.calibugan-backup` and enter the passphrase at the hidden prompt. The verifier opens the archive locally, restores the original records into an isolated database and compares every review collection against its ordered evidence. It never runs a historical command, restores a permission or republishes a release. The verification report contains counts and results only. A historical archive without the extension cannot recover later work.

For a rollback, disable the new commands and retain the extended export and verifier while review records exist. If the extended export is unavailable, use `supabase/rollback/calibugan_matter_recovery_export.sql` to stop exports until repaired. Never point an active review database back at the earlier export function. A full hosted restoration still requires a separate, authorized process with fresh checks on originals, identities and permissions.

Local regression command

```sh
node --test --test-concurrency=1 test/portal-backup.test.mjs test/portal-recovery-db.test.mjs test/review-recovery.test.mjs
```
