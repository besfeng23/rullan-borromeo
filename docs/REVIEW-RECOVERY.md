# Recovering a matter with a change history

An owner can keep an encrypted copy of one matter, including its decisions, unresolved work and original documents. An assignment gives the assignee no export permission.

## Release order

1. Apply the existing MFA and private document migrations, then the team, research and matter review migrations. Apply `supabase/calibugan_review_recovery.sql` last. The migration preserves the earlier document checks and disables direct calls to the older export function.
2. Use the updated browser, service and verifier together. Confirm a fictional Review matter returns `reviewHistory.version = 1` and `counts.reviewRows`. Verify that a different owner, an assignee and an AAL1 session cannot export it.
3. Once the other release checks pass, the server setting `CALIBUGAN_MATTER_REVIEW=true` requires the history extension on every new export. An earlier database response then fails visibly. Previously saved v1 archives remain readable using the updated verifier.

## What the copy contains

The archive retains its v1 encryption format. The review extension sits inside the authenticated metadata, with a total and separate counts for seven collections. It preserves proposals and corrections, findings and their resolutions, dependency links, decision receipts, research items, assignments and team events. Research includes retired items, sources and templates originating in this matter. The archive omits collections originating in other matters. Saved draft text and citations remain in the original entries.

Memberships, active grants, credentials, provider permissions, operational request limits and machine leases are excluded. Team activity identifies the historical participants. It conveys no authority.

The combined metadata limit remains 2 MiB. Up to 4,096 review records and 100 MiB of originals can be included, subject to the existing file limits. Oversized records, missing history, invalid links and unavailable originals prevent an export. The application never issues a partial copy.

## Verification and rollback

Run `node scripts/verify-portal-backup.mjs /path/to/copy.calibugan-backup` and enter the passphrase at the hidden prompt. The verifier opens the archive locally, restores the original records into an isolated database and compares every review collection against its ordered evidence. It never runs a historical command, restores a permission or republishes a release. The verification report contains counts and results only. A historical archive without the extension cannot recover later work.

For a rollback, disable the new commands and retain the extended export and verifier while review records exist. If the extended export is unavailable, use `supabase/rollback/calibugan_matter_recovery_export.sql` to stop exports until repaired. Never point an active review database back at the earlier export function. A full hosted restoration still requires a separate, authorized process with fresh checks on originals, identities and permissions.

Local regression command

```sh
node --test --test-concurrency=1 test/portal-backup.test.mjs test/portal-recovery-db.test.mjs test/review-recovery.test.mjs
```
