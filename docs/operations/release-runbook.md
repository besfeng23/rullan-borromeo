# Production Release & Rollback Runbook — Rullan-Borromeo Law (Nomothea)

## 1. Pre-Release Gate (No Exceptions)
1. Confirm PR checks are all green on the exact commit SHA:
   - `Private preview checks / verify` (syntax check, drift check, unit/integration tests, build, Chromium + WebKit Playwright acceptance).
   - `Private preview checks / PostgreSQL 17 migration & security gate` (full 27-migration bootstrap + `RB-001` / `RB-008` assertions).
   - `Supabase Preview` check.
2. Confirm staging rehearsal passed on a separate Supabase staging project and Vercel Preview deployment.
3. Confirm explicit owner approval is recorded.

## 2. Controlled Production Cutover Sequence
1. **Take Pre-Migration Backup:** Capture and verify a logical backup of `upvrrdllwmcrpugwwibi`.
2. **Apply Forward-Only Migration:** Apply `supabase/migrations/20261228090000_nomothea_production_readiness_hardening.sql` to `upvrrdllwmcrpugwwibi` (never rewrite historical `schema_migrations` entries).
3. **Verify Live Database Post-Migration:**
   - Confirm `public_inquiries.intake_practice` default is `'rullan-borromeo'` and CHECK matches.
   - Confirm `discovery_plan_sections` has 8 rows with `plan_key = 'nomothea-rullan-borromeo-v1'`.
   - Confirm `0` functions in `nomothea_portal` have `EXECUTE` granted to `anon`.
   - Confirm `deadline_reminder_jobs` and `deadline_reminder_events` exist with RLS enabled.
4. **Verify Vercel Production Environment Variables:** Ensure `CRON_SECRET` (≥ 32 random bytes) and any required `GOOGLE_WORKSPACE_*` variables are set in Vercel Production.
5. **Merge & Promote:** Merge PR into `main` and monitor Vercel Production deployment.
6. **Post-Deploy Smoke Verification:**
   - `GET https://rullan-borromeo.vercel.app/` returns `200` with `Content-Security-Policy` and `Permissions-Policy` headers.
   - `GET https://rullan-borromeo.vercel.app/api/client-portal` returns `200 {"status":"ready","anonymousAccess":"denied"}`.
   - `GET https://rullan-borromeo.vercel.app/api/deadline-scheduler` without auth returns `401`.

## 3. Rollback Procedure
- **Application Rollback (Instant):** In Vercel Dashboard (`rullan-borromeo`), click **Instant Rollback** to the previous verified production deployment (`dpl_GennnaANywgxrUdTZEdxyizechEE` or prior).
- **Database Rollback Policy:** Migration `20261228090000` is strictly forward-only and backward-compatible with active `nomothea_portal` application code. Do not run destructive `DROP TABLE` rollbacks on production; if a data anomaly occurs, restore the pre-migration snapshot to an isolated database first and follow `docs/operations/backup-and-recovery.md`.
