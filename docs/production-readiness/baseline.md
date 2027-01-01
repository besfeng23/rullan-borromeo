# Rullan-Borromeo Law (Nomothea) — Production Readiness Baseline

**Audit & Remediation Date:** 2026-12-27  
**Canonical Repository:** `https://github.com/besfeng23/rullan-borromeo`  
**Production Branch:** `main`  
**Audited Commit SHA:** `a0a44b8a87684dc94ccd7b8ce0dc0121f75d1dff`  
**Remediation Branch:** `fix/production-readiness-remediation`  
**Production URL:** `https://rullan-borromeo.vercel.app`  
**Vercel Project:** `rullan-borromeo` (`prj_GS2srK6aAbV8Ydg14JelxlGNxQqG`, Hobby plan)  
**Production Deployment ID:** `dpl_GennnaANywgxrUdTZEdxyizechEE` (`READY`, 0 commit drift)  
**Previous Production Deployment ID:** `dpl_F4u6udGgKkkPJDSEszx3Fx2ZZJfB` (`f2f100b`)  
**Supabase Project Reference:** `upvrrdllwmcrpugwwibi` (`ap-south-1`, PostgreSQL `17.12.0.002`, Free plan)  
**Active Application Schema:** `nomothea_portal` (`64` tables, `64` RLS enabled, `0` `calibugan_portal` tables)

## Stack Summary
- Static frontend + Vercel Node.js 24 serverless endpoints (`api/*.mjs`), bundled via `esbuild@0.28.2`, tested via `node:test`, `PGlite@0.6.2`, `pg@8.23.1`, and Playwright (`1.58.2` in CI).
- Zero AWS services or AWS connectors.
- Preserves existing Rullan-Borromeo Law visual identity (`Instrument Serif`, `Instrument Sans`, `Newsreader`, `Inter`) and Google Workspace/Sheets companion model.

## Live Infrastructure State at Baseline
- **Production Environment Variables (Vercel):** `NOMOTHEA_AUTH_URL`, `NOMOTHEA_AUTH_KEY`, `NOMOTHEA_SESSION_KEY`, `NOMOTHEA_INQUIRY_KEY`, `RULLAN_BORROMEO_PORTAL_HOST`, `NOMOTHEA_EMAIL_READY`. Preview and Development environments had 0 configured variables. Google Workspace OAuth variables and `CRON_SECRET` were absent.
- **Database Migrations:** `26` versions recorded in `supabase_migrations.schema_migrations` vs only `6` files committed in `supabase/migrations/`.
- **Memberships:** `7` rows (`3` `attorney` live active, `1` `paralegal` live active, `3` `review_operator` review active).
- **Philippine Holiday Calendars:** `PH-2026-v1` (21 entries) and `PH-2027-v1` (19 entries; Eid'l Fitr / Eid'l Adha pending separate Malacañang proclamations).
- **Storage Buckets:** `client-releases` and `matter-originals` (`public: false`, 50 MiB limit, strict MIME allowlists, MFA + `scan_status = 'clean'` read policies).
- **Supabase Security Advisor Issues at Baseline:** `auth_leaked_password_protection` (1 warning), `anon_security_definer_function_executable` (6 warnings), `authenticated_security_definer_function_executable` (10 warnings), `rls_enabled_no_policy` (62 info — fail-closed default deny), `unused_index` (76 info).
