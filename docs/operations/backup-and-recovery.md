# Backup & Recovery Runbook — Rullan-Borromeo Law (Nomothea)

## 1. Recovery Objectives
- **Target RPO (Recovery Point Objective):** ≤ 15 minutes (with Supabase Pro PITR) or ≤ 24 hours (with daily encrypted logical `pg_dump` backups prior to Pro upgrade).
- **Target RTO (Recovery Time Objective):** ≤ 2 hours for full database + Vercel application restoration to an isolated verified instance.

## 2. Two-Layer Backup Strategy (Zero AWS)
1. **Database-Level Backups (Supabase PostgreSQL 17 — `upvrrdllwmcrpugwwibi`)**:
   - **Recommended Production Standard:** Enable Supabase Pro Managed Daily Backups + Point-in-Time Recovery (PITR).
   - **Interim / Supplementary Logical Backups:** Run nightly encrypted `pg_dump --format=custom --schema=nomothea_portal --schema=public` from a secure non-AWS host or CI runner using read-only backup credentials, encrypt with `age` or `gpg`, and store in a restricted firm Google Workspace Shared Drive or Vault-backed archive with SHA-256 checksums.
2. **Matter-Level Encrypted Recovery Exports (In-App)**:
   - Attorneys can export individual matters with all notes, work items, events, Google Workspace links, and chunked/inline original documents into a passphrase-encrypted `.nomothea-backup` archive.
   - Verify any archive offline without touching production using:
     ```bash
     node scripts/verify-portal-backup.mjs /path/to/matter.nomothea-backup
     ```
   - The verifier boots an isolated in-memory PostgreSQL database on the active `nomothea_portal` schema, validates SHA-256 hashes of every file, verifies exact row parity, and confirms restored records carry `0` active permissions or release authority.

## 3. Restore Verification Drill Schedule
- **Monthly:** Run `node --test test/portal-recovery-db.test.mjs` and a full `pg_restore` of the latest logical dump into a disposable staging database, then run `node scripts/check-schema-drift.mjs`.
- **Pre-Migration:** Always take a verified logical snapshot before applying any production DDL migration.
