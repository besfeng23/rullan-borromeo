# Verification Report — Rullan-Borromeo Law (Nomothea)

**Branch:** `fix/production-readiness-remediation`  
**Base Commit:** `a0a44b8a87684dc94ccd7b8ce0dc0121f75d1dff`  
**Runtime:** Node.js `v24.1.0` (`npm 11.3.0`)  
**Verification Scope:** Repository static checks, schema drift checks, isolated PostgreSQL migration bootstrap (all 27 migrations), unit/integration/security regression suites, and production bundle build.

## Automated Checks Executed
1. **Syntax Check (`npm run check`)**: PASS — `Syntax checked 109 JavaScript files.`
2. **Migration Ledger Drift Check (`node scripts/check-schema-drift.mjs`)**: PASS — `{"localMigrations":27,"status":"ok"}`.
3. **Production Readiness Regression Suite (`node --test test/production-readiness.test.mjs`)**: PASS (6/6 tests):
   - `RB-002`: All 27 migrations present, monotonically ordered, zero duplicate timestamps.
   - `RB-001`, `RB-005`, `RB-008`: Clean bootstrap of all 27 migrations from empty database; `public_inquiries.intake_practice` defaults to `'rullan-borromeo'` and rejects `'calibugan'` / `'rullan_borromeo'`; `discovery_plan_sections` migrates all 8 baseline rows to `'nomothea-rullan-borromeo-v1'` and rejects `'calibugan-v3.0-20261210'`; `0` `nomothea_portal` functions executable by `anon`; `deadline_reminder_jobs` & `deadline_reminder_events` RLS-enabled and append-only trigger blocks `DELETE`.
   - `RB-005` Scheduler: `Asia/Manila` date boundary handling, lawyer-approval gate (never auto-approves `proposed` deadlines), idempotency deduplication, bounded exponential retry, dead-letter transition, non-confidential subject sanitization.
   - `RB-005` Cron Endpoint: Fail-closed `503` without `CRON_SECRET`, `401` on bad Bearer token, `405` on `DELETE`, `200` with `Cache-Control: no-store, private` on valid token.
   - `RB-004` Logout: `auth.logout` invokes `POST /auth/v1/logout?scope=global` when requested, reports `revocation: "revoked"`, clears all session/onboarding cookies.
   - `RB-007` & Brand Hygiene: Global `Content-Security-Policy` and `Permissions-Policy` present on `/(.*)` in `vercel.json`; zero `cali_workspace` cookie references remain in `app/google-workspace.mjs`.
4. **Full Repository Test Suite (`npm test`)**: See CI / local test log (all baseline + updated `nomothea_portal` recovery tests + new readiness tests).
5. **Production Build (`npm run build`)**: PASS — `Nomothea built in dist/.`.

## Items Explicitly Marked NOT VERIFIED / BLOCKED (External Infrastructure)
- **Live Staging Database & Preview Deployment**: Blocked pending owner provisioning of a dedicated staging Supabase project and Vercel Preview environment variables (and restoration of automated GitHub/Vercel MCP billing/quota).
- **Authenticated Live End-to-End Browser Flow**: Blocked in this session because synthetic staging test accounts and live staging URL are not yet provisioned; production accounts were intentionally not mutated or probed destructively.
- **Production Auth Settings (Leaked-Password Protection & Custom SMTP)**: Requires explicit owner action in the Supabase Auth dashboard.
