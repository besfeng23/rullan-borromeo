# Known Limitations & Deferred Items — Rullan-Borromeo Law (Nomothea)

1. **Supabase Free Plan Operational Limits (`upvrrdllwmcrpugwwibi`)**:
   - The current production Supabase project is on `tier_free`, which does not include managed daily backups, Point-in-Time Recovery (PITR), or managed database branching. Upgrading to Supabase Pro is strongly recommended before onboarding real client matters.
2. **Vercel Hobby Plan Cron Frequency**:
   - `vercel.json` schedules `/api/deadline-scheduler` once daily at `23:00 UTC` (`07:00 Asia/Manila`), which is compatible with Vercel Hobby limits. Sub-daily reminder sweeps require Vercel Pro or an external non-AWS cron trigger invoking `/api/deadline-scheduler` with `Authorization: Bearer $CRON_SECRET`.
3. **Google Workspace OAuth & Shared Folder/Calendar Configuration**:
   - `app/google-workspace.mjs` fails closed until `GOOGLE_WORKSPACE_CLIENT_ID`, `GOOGLE_WORKSPACE_CLIENT_SECRET`, `GOOGLE_WORKSPACE_SESSION_KEY`, `GOOGLE_WORKSPACE_DOMAIN`, `GOOGLE_WORKSPACE_ALLOWED_EMAILS`, `GOOGLE_WORKSPACE_ORIGIN`, and optional folder/calendar IDs are provisioned in Vercel.
4. **2027 Philippine Movable Holidays**:
   - `PH-2027-v1` contains 19 fixed/proclaimed holidays; Eid'l Fitr and Eid'l Adha dates must be added via a forward-only calendar migration once Malacañang issues the corresponding 2027 proclamations.
5. **Legacy Historical Migration Filenames**:
   - The 20 recovered historical migrations (`20261208`–`20261224`) intentionally preserve their exact original version timestamps and names to match `supabase_migrations.schema_migrations` 1:1 without rewriting production migration history. All new code, cookies, tables, and migrations strictly use `nomothea` / `rullan-borromeo` naming.
6. **External Automation Blocker During Remediation Session**:
   - Automated remote GitHub/Vercel MCP calls returned `402 Payment Required` / `403 Forbidden` during this session, so the remediation branch is exported as a verified `git format-patch` artifact for owner push and PR creation.
