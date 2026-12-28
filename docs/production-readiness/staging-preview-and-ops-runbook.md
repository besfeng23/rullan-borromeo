# Nomothea / Rullan-Borromeo Law — Staging Preview & Operational Readiness Runbook

This runbook captures the Phase 4 operational controls, isolated Vercel Preview configuration, sub-daily deadline scheduler design, non-AWS Storage binary backup procedure, actionable monitoring matrix, and real staging verification checklist. **None of these procedures have been activated in production.**

## 1. Vercel Preview Environment Configuration Specification

Align Vercel Project Settings -> General -> Node.js Version to `24.x` (matching `package.json` `"engines": { "node": "24.x" }` and `.github/workflows/preview-check.yml`).

Configure the following environment variables scoped strictly to **Preview** (`target: ["preview"]`), pointing **only** to an isolated staging Supabase project (never copy production secrets into Preview):

| Variable | Scope | Example / Placeholder Value | Notes |
|---|---|---|---|
| `NOMOTHEA_AUTH_URL` | `preview` | `https://<staging-project-ref>.supabase.co` | Isolated staging Supabase URL only. |
| `NOMOTHEA_AUTH_KEY` | `preview` (Secret) | `<staging-publishable-or-anon-key>` | Staging project key only. |
| `NOMOTHEA_SESSION_KEY` | `preview` (Secret) | `<32-byte-random-hex-staging-only>` | Independent session cookie encryption key (`openssl rand -hex 32`). |
| `NOMOTHEA_INQUIRY_KEY` | `preview` (Secret) | `<32-byte-random-hex-staging-only>` | Independent inquiry signing/encryption key. |
| `RULLAN_BORROMEO_PORTAL_HOST` | `preview` | `<preview-branch-alias>.vercel.app` | Matches the Preview deployment hostname. |
| `NOMOTHEA_EMAIL_READY` | `preview` | `false` | **Keep `false`** until staging custom SMTP delivery and password recovery are live-verified. |
| `CRON_SECRET` | `preview` (Secret) | `<32-byte-random-hex-staging-only>` | Used by `/api/deadline-scheduler` Bearer auth; never commit or print. |

## 2. Sub-Daily Deadline Scheduler (`pg_cron` + `pg_net` + `supabase_vault`)

Vercel Hobby cron is limited to once daily (`0 23 * * *` UTC). Both `pg_cron` (`1.6.4`) and `pg_net` (`0.20.4`) are confirmed available on the PostgreSQL 17 instance, and `supabase_vault` (`0.3.2`) is already installed.

Once approved for staging (and later production), enable sub-daily execution every 30 minutes (`*/30 * * * *`) so transient dispatch failures retry with bounded backoff (`15m`, `60m`, `240m`) and missed runs escalate cleanly in Asia/Manila time:

```sql
-- Execute in STAGING first; never run in production without explicit cutover approval.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Store secrets in Supabase Vault (never hardcode in SQL migrations or source code):
-- SELECT vault.create_secret('<32-byte-staging-cron-secret>', 'nomothea_cron_secret');
-- SELECT vault.create_secret('https://<staging-preview-host>/api/deadline-scheduler', 'nomothea_scheduler_url');

SELECT cron.schedule(
  'nomothea_deadline_scheduler_30m',
  '*/30 * * * *',
  $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'nomothea_scheduler_url' LIMIT 1),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'nomothea_cron_secret' LIMIT 1)
    ),
    body := jsonb_build_object('source', 'supabase_pg_cron')
  );
  $$
);
```

Operational guarantees enforced by `app/deadline-scheduler.mjs` + Migration #27:
- **Approved-only gate:** Unapproved/proposed deadlines are skipped (`skippedUnapproved`).
- **Asia/Manila calendar boundary:** All `due_7d`, `due_3d`, `due_1d`, `due_today`, and `overdue` classifications use UTC+8 without DST.
- **Idempotency & same-day deduplication:** Deterministic `idempotency_key` prevents duplicate notifications across 30-minute sweeps.
- **Retry & dead-letter:** Transient failures retry up to 3 times with bounded backoff, then transition to `dead_letter` with immutable rows in `nomothea_portal.deadline_reminder_events`.

## 3. Non-AWS Storage Binary Backup & Restore Procedure (Cloudflare R2)

PostgreSQL backups do **not** back up binary files stored in Supabase Storage private buckets (`matter-originals` and `client-releases`, both `public: false`, 50 MB limit).

### Backup Design (Non-AWS)
1. **Destination:** Private Cloudflare R2 bucket (e.g., `nomothea-storage-backups-staging` / `nomothea-storage-backups-prod`) with object versioning enabled and zero public access.
2. **Manifest & Metadata Preservation:** Every scheduled backup run (daily, triggered via GitHub Actions or Cloudflare Worker using short-lived credentials) exports:
   - Exact binary object bytes from `matter-originals` and `client-releases`.
   - Original bucket ID, object key path (`storage_path`), MIME type, byte count, and SHA-256 checksum.
   - Relational ownership mapping snapshot (`nomothea_portal.office_files`: `id`, `case_id`, `owner_id`, `uploaded_by`, `storage_bucket`, `storage_path`, `content_sha256`, `folder_tab`, `review_status`).
3. **Retention:** 30 days daily snapshots + 12 monthly snapshots for legal record retention alignment.
4. **Verification Rule:** A backup is **not** considered verified until an isolated staging restore drill downloads objects from R2, verifies every SHA-256 checksum against `office_files.content_sha256`, restores them into staging `matter-originals` and `client-releases`, and confirms:
   - Authorized attorney/assigned paralegal can download the restored object.
   - Unassigned paralegal, unauthorized client, and `anon` are denied (`403`/`404`).

## 4. Actionable Monitoring & Alerting Matrix

Connect operational signals to Sentry (API/browser errors + cron heartbeat monitor) or Better Stack (uptime + cron heartbeats + log alerts):

| Signal | Source | Threshold / Trigger | Severity | Owner Action |
|---|---|---|---|---|
| **Deadline scheduler failure / missed heartbeat** | `/api/deadline-scheduler` + `cron.job_run_details` | Any non-200 response or >45 min missed heartbeat | **P0 (Immediate)** | Inspect Vercel/pg_net logs, verify `CRON_SECRET`, trigger manual catch-up sweep. |
| **Deadline dead-letter event** | `nomothea_portal.deadline_reminder_jobs` (`status = 'dead_letter'`) | Count >= 1 | **P0 (Immediate)** | Notify managing attorney manually; fix downstream email/calendar error. |
| **Database or API availability failure** | Uptime monitor on `/` and `/api/public-inquiry?op=ready` | 2 consecutive failures (2 min) | **P0 (Immediate)** | Check Supabase & Vercel status; roll back Vercel deployment if release-induced. |
| **Backup or restore-drill failure** | Scheduled R2 backup job / Supabase backup status | Any failed backup run or overdue quarterly restore drill | **P0 (Same Day)** | Re-run backup, verify R2 credentials and bucket quotas. |
| **Authentication / MFA failure spike** | Supabase Auth logs | >10 failed logins or MFA failures in 15 min | **P1 (15 min)** | Review source IPs, verify no credential stuffing or broken SMTP/TOTP clock drift. |
| **RLS / authorization denial spike** | Postgres / API `403` / `42501` logs | Unexpected spike on `nomothea_portal` RPCs | **P1 (15 min)** | Audit caller identity and recent permission changes. |
| **Email delivery failure / bounce** | Custom SMTP provider webhooks (Resend/Postmark) | Any hard bounce or >2% soft-failure rate | **P1 (1 hour)** | Check SPF/DKIM/DMARC DNS records and provider quota. |
| **Storage upload/download 5xx** | Supabase Storage logs | >2% 5xx over 15 min | **P1 (15 min)** | Check bucket quota, MIME policy, and Storage service health. |
| **Deployment / CI failure** | Vercel & GitHub Actions | Any failed Preview or Production build | **P2 (Business Hours)** | Block promotion; fix on feature branch before re-running CI. |

## 5. Real Staging Verification Checklist (Execute Once Isolated Staging Exists)

Run all checks using **synthetic accounts and synthetic legal data only**:
- **Database (Real PostgreSQL 17):** Clean 1->27 bootstrap, 26->27 upgrade on pre-seeded data, migration ledger check, `SECURITY DEFINER` grant & `search_path` audit, `ALTER DEFAULT PRIVILEGES` probe, RLS cross-role tests, and pre-#27 rollback compatibility.
- **Authentication:** Attorney, paralegal, and client login; live password recovery email; email verification; TOTP MFA enrollment & `aal2` enforcement; global logout (`scope=global`) & refresh-session revocation; leaked-password rejection test.
- **Legal Workflows:** Public inquiry submission -> attorney review -> matter creation -> paralegal assignment -> restricted-matter denial for unassigned paralegal -> deadline creation & lawyer approval -> approved-only reminder execution -> immutable audit-event persistence -> client document release -> unauthorized client & paralegal denial.
- **Storage:** Upload & download in `matter-originals` and `client-releases`; verify unauthorized denial; run Cloudflare R2 backup & checksum-verified restore drill.
- **Browser E2E:** Desktop, tablet, and mobile across `320px`, `375px`, `768px`, `1024px`, and `1440px` against the live Vercel Preview URL with real CSP & `Permissions-Policy` headers enforced.
