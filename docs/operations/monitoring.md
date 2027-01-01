# Monitoring & Observability Guide — Rullan-Borromeo Law (Nomothea)

## 1. Health & Readiness Endpoints
- **Portal API Readiness (`GET /api/client-portal`)**: Verifies upstream Supabase connectivity and confirms anonymous RPC execution is denied (`200 {"status":"ready","anonymousAccess":"denied"}`). Monitor every 5 minutes with an external uptime check; alert on non-200 or latency > 3s.
- **Deadline Scheduler (`GET/POST /api/deadline-scheduler`)**: Runs daily at `23:00 UTC` (`07:00 Asia/Manila`) via Vercel Cron with `Authorization: Bearer $CRON_SECRET`. Emits structured JSON summary (`correlationId`, `manilaDate`, `evaluated`, `queued`, `dispatched`, `retrying`, `deadLettered`) with zero client PII or secrets.

## 2. Key Operational Signals & Alerts
| Signal | Source | Alert Condition | Action |
|---|---|---|---|
| Portal 5xx rate | Vercel Runtime Logs | > 1% over 5 min or any sustained 503 | Check Supabase health & env vars; prepare Vercel rollback |
| Auth / MFA failures | Supabase Auth Logs | Spike in 401/429 or failed TOTP verifications | Check brute-force activity or clock drift |
| Deadline dead-letters | `nomothea_portal.deadline_reminder_jobs` | `count(*) WHERE status = 'dead_letter' > 0` | Inspect `last_error_code` and `correlation_id`; manually verify docket deadline |
| Schema / Security Advisor | Supabase Security Advisor | Any new `ERROR` or `WARNING` (e.g., `anon` execute grant, leaked-password disabled) | Block next release until remediated |
| Migration Drift | CI `db-migration-gate` | `scripts/check-schema-drift.mjs` non-zero exit | Reconcile migration ledger before deploy |

## 3. Logging Hygiene
- Never log passwords, TOTP secrets, session cookies, JWTs, `CRON_SECRET`, or confidential client matter narratives.
- All scheduler notifications use sanitized docket-reference subjects (`[Nomothea] <tier> · Ref <fileRef>`).
