# Incident Response Plan — Rullan-Borromeo Law (Nomothea)

## 1. Severity Levels
- **SEV-1 (Critical / Confidentiality or Data Loss):** Suspected unauthorized client data exposure, RLS bypass, leaked secret/key, database corruption, or complete portal outage during court filing hours (Asia/Manila). Response SLA: **15 minutes**.
- **SEV-2 (High / Core Workflow Degraded):** Authentication/MFA failures, deadline scheduler failure, public inquiry submission errors, or document upload/release failures. Response SLA: **1 hour**.
- **SEV-3 (Medium / Non-Blocking):** UI layout defects, single-user workspace sync issues, or non-critical advisor warnings. Response SLA: **1 business day**.

## 2. Immediate Containment Playbook
1. **Suspected Credential or Session Compromise:**
   - Instruct affected user(s) to sign out with global scope (`auth.logout` with `{ scope: "global" }`) or revoke sessions in Supabase Auth dashboard.
   - Disable affected membership row (`UPDATE nomothea_portal.memberships SET active = false WHERE user_id = ...`).
   - Rotate compromised Vercel environment secrets (`NOMOTHEA_SESSION_KEY`, `NOMOTHEA_INQUIRY_KEY`, `CRON_SECRET`, `GOOGLE_WORKSPACE_SESSION_KEY`) and redeploy.
2. **Bad Application Deployment:**
   - Immediately promote the previous known-good Vercel production deployment (e.g., `dpl_F4u6udGgKkkPJDSEszx3Fx2ZZJfB` or latest verified release) via Vercel Instant Rollback.
3. **Database Anomaly:**
   - Halt any in-flight migrations, capture `nomothea_portal.audit_events` and `deadline_reminder_events` logs, and restore to a clean point-in-time snapshot in an isolated database before cutting over.

## 3. Data Privacy & Notification (Philippine Data Privacy Act — RA 10173)
- For any confirmed personal data breach involving sensitive personal information or client records, notify the firm's Data Protection Officer (DPO) immediately and assess mandatory 72-hour notification to the National Privacy Commission (NPC) and affected data subjects under NPC Circular 16-03.
- Preserve immutable audit tables (`audit_events`, `office_events`, `deadline_reminder_events`) as forensic evidence; never delete or alter audit logs.
