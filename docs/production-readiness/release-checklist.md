# Production Release Checklist — Rullan-Borromeo Law (Nomothea)

Every box below must be checked and evidenced before merging `fix/production-readiness-remediation` into `main` or promoting to production.

## 1. Repository & CI Gates
- [x] All 26 live Supabase migrations recovered verbatim into `supabase/migrations/`
- [x] Forward-only migration `20261228090000_nomothea_production_readiness_hardening.sql` authored and verified on clean bootstrap
- [x] `npm run check`, `node scripts/check-schema-drift.mjs`, `npm test`, and `npm run build` pass on Node 24
- [ ] Branch `fix/production-readiness-remediation` pushed to `besfeng23/rullan-borromeo` and PR opened against `main`
- [ ] GitHub Actions `verify` (including Playwright Chromium + WebKit acceptance) and `db-migration-gate` (PostgreSQL 17) both green
- [ ] `Supabase Preview` check green on PR commit SHA

## 2. Isolated Staging Verification (Owner Provisioned)
- [ ] Dedicated staging Supabase project provisioned (separate from `upvrrdllwmcrpugwwibi`)
- [ ] All 27 migrations applied cleanly to staging DB
- [ ] Vercel Preview environment variables configured (`NOMOTHEA_*`, `CRON_SECRET`, `GOOGLE_WORKSPACE_*`)
- [ ] Authenticated staging E2E test passed with synthetic `attorney`, `paralegal`, and `client` accounts (login, TOTP MFA, matter lifecycle, document upload/release, logout revocation)

## 3. Production Security & Operations Prerequisites (Owner Executed)
- [ ] Supabase Auth **Leaked Password Protection** enabled on `upvrrdllwmcrpugwwibi`
- [ ] Custom SMTP + SPF/DKIM/DMARC verified for password recovery and client invitations (`NOMOTHEA_EMAIL_READY=true` validated)
- [ ] Managed backup strategy active (Supabase Pro daily backups/PITR OR scheduled encrypted off-site `pg_dump` with tested restore)
- [ ] `CRON_SECRET` configured in Vercel Production before enabling `/api/deadline-scheduler` cron
- [ ] Pre-migration logical backup taken and verified before applying `20261228090000` to production
- [ ] Explicit owner sign-off recorded for production migration and Vercel promotion
