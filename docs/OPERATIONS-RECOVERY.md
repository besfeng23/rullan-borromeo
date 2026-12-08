# Calibugan operations and recovery

## Verified provider baseline — 8 December 2026

This document distinguishes observed project state, provider entitlements, proposed application recovery, and evidence still required. It is not a claim that a new backup system or email sender is already active.

The current production source is `besfeng23/Calibugan`, branch `calibugan/private-chambers`, commit `9de68d5849f3cf937386daece63a90e900e7a752`, content tree `9db5dab523ac75692e1f01326b741ea5f49e58b6`. The completion work is isolated on `calibugan/completion-20261208`. The previous release and real authenticated journey are recorded in [PR #3](https://github.com/besfeng23/Calibugan/pull/3).

| Observed item | Provider readback |
| --- | --- |
| Supabase project | `upvrrdllwmcrpugwwibi`, Calibugan, ACTIVE_HEALTHY |
| Organization | `vercel_icfg_BhzOGEdaZnl6uPCzCaIMPBw0`, mbanatao |
| Subscription | `free` / `tier_free` |
| Database | Postgres 17.12.0.002; 12,408,499 bytes at 17:10:40 Manila |
| Storage | No buckets, objects or object access policies; zero known stored object bytes |
| Existing document register | Zero document rows at the same readback |
| Vercel project | `prj_FuL2JChR4yzwUj8Rafi0oRUys20q` under Mbanatao |
| Current deployment | `dpl_7Tbi4cKUmZ8bvWknJAKTbqKc4qNX`, exact production commit above |
| Public origin | `https://calibugan.vercel.app` |
| Application environment | Only the existing production-sensitive Auth URL, publishable key and session-key entries; metadata unchanged |
| Existing protection | SSO protection and Git fork protection unchanged |
| Connected Resend account | Domain listing succeeded and returned no domains |
| Named sender configuration | No SMTP/Resend/Mailgun/SendGrid/Postmark/SES/sender/email references matched in the established project Vault or the dedicated Calibugan Vault |

The Vault check inspected names and timestamps only. It did not retrieve a sender credential. The Vercel check projected environment metadata only; the sensitive existing Auth key was not readable, so the proposed public Auth-settings read did not execute.

### Capacity and backup entitlement

Current official documentation lists a 500 MB database quota per Free project, 1 GB Storage allowance, and a 50 MB maximum configurable Storage upload size. The actual Storage global upload setting was not read; there is no existing Calibugan bucket. See [billing quotas](https://supabase.com/docs/guides/platform/billing-on-supabase) and [Storage upload limits](https://supabase.com/docs/guides/storage/uploads/file-limits).

Database quota is distinct from physical disk. The current [database-size guide](https://supabase.com/docs/guides/platform/database-size) documents a fixed 2 GB Free disk, a best-effort read-only safeguard at 95% disk usage, and WAL usage in addition to application data. Raw file length therefore cannot be treated as the entire disk footprint. Aggregate application limits must include reservations and leave space for metadata, indexes, TOAST, WAL and cleanup. A per-owner limit alone is insufficient when three owners share one database.

Free does not include customer-accessible automatic daily backups or Point-in-Time Recovery. Current [backup guidance](https://supabase.com/docs/guides/platform/backups) recommends independent exports for Free projects; [the Free-plan FAQ](https://supabase.com/kb/faqs/platform/free-plan-backups) makes the paid-plan boundary explicit. No backup inventory was retrieved for this project, and no existing recovery point is asserted.

Database backups do not include Storage object bytes. Moving documents to Storage would require a separate object export/restore and consistency plan. The existing database-native document model keeps its originals and authorization metadata together, but a source deployment rollback still does not restore business data.

No paid plan, backup add-on, Storage bucket or external backup destination was created by this investigation.

## Email activation and password recovery

The connected Resend account has no verified sending domain. No relevant named sender credential was found in either checked Vault. These observations do **not** prove that Supabase's current custom SMTP configuration is absent: its actual Auth configuration has not been read.

The built-in Supabase connector does not expose Auth configuration or backup inventory. The separate management gateway only allowlists its existing Pandora projects, not Calibugan; that boundary was preserved. The Supabase dashboard opened at the project's Auth settings and redirected to an ordinary sign-in page. No credential prompt, sign-in attempt or secret-field inspection was performed.

Consequently, the following target settings remain unknown:

- Email signup enabled/disabled, email confirmation policy and OTP validity/rates.
- Site URL and the existing redirect allowlist.
- Confirmation and recovery template compatibility with links/codes.
- CAPTCHA, current-password and reauthentication requirements.
- Custom SMTP or Send Email hook readiness and real delivery.

[Supabase's SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp), updated 7 December 2026, says the built-in sender is limited to organization-team addresses and currently two messages per hour. It is not a production sender for arbitrary clients. A successful provider request or generated link is not inbox-delivery evidence.

### Provider-native implementation envelope

Client onboarding and recovery can use the provider's native signup/recovery flow, PKCE exchange, and authenticated password update without adding a service-role key. The app must continue to require an individually verified identity and an exact, expiring invitation before granting client membership. Account creation alone grants no portal authority.

Primary references:

- [Password-based Auth](https://supabase.com/docs/guides/auth/passwords)
- [Password recovery with PKCE](https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail)
- [Exchange an Auth code for a session](https://supabase.com/docs/reference/javascript/auth-exchangecodeforsession)
- [Redirect allowlist](https://supabase.com/docs/guides/auth/redirect-urls)

The configuration read route is `GET https://api.supabase.com/v1/projects/upvrrdllwmcrpugwwibi/config/auth`; the documented OAuth/permission scope is `auth:read` / `auth_config_read`. A future authorized update uses `PATCH` on the same exact project route. See [Auth configuration reference](https://supabase.com/docs/reference/api/v1-get-auth-service-config).

Before preparing an executable update, obtain a safe baseline projection of these exact fields: `external_email_enabled`, `disable_signup`, `mailer_autoconfirm`, `site_url`, `uri_allow_list`, `mailer_secure_email_change_enabled`, `security_captcha_enabled`, `security_update_password_require_current_password`, and `security_update_password_require_reauthentication`. Classify template support by placeholder-presence booleans; do not print full templates or configuration.

A sender update needs an approved sending address, proof of the domain's authorization/verification, and a server-side credential reference. The documented SMTP fields are `smtp_admin_email`, `smtp_host`, `smtp_port`, `smtp_user`, `smtp_pass`, and `smtp_sender_name`. These are field names, not a ready-to-apply payload. No values are invented here. Preserve unrelated security settings and existing authorized redirects when adding the exact canonical callback.

A public contact address and a transactional sender are separate decisions. An email account mentioned for access, or a private phone supplied for another purpose, is not automatically approved for publication.

## Selected-matter recovery copies

The completion source implements a recovery copy for one selected matter owned by the signed-in attorney. This is a complete, bounded matter export, not a full-project or identity backup. A separate isolated verifier reconstructs and compares the private business records against the committed PostgreSQL schema. There is no hosted import action and no conversion of real Live content into a fictional Review matter.

`office.export` calls the owner-only `calibugan_portal_export_matter` RPC. Its single database statement captures every selected-matter intake row, work item, private entry, office event, completed document descriptor, Google reference, release and release-audit record. It does not reuse the capped office/detail lists. Bigint event identifiers are serialized as strings, preserving values above JavaScript's exact numeric range. Document bytes are read through the existing authenticated file/part operations, which recheck current authority; originals remain immutable.

Each copy includes its original scope, owner and record identifiers, source timestamps, counts, document names/types/lengths and SHA-256 digests. Google references preserve their links but do not export the external file contents. Auth users, passwords, keys, cookies, memberships, invitations, unfinished uploads and provider settings are excluded. The export is capped at 2 MiB of metadata, 2,048 completed files and 100 MiB of original bytes; each original is at most 25 MiB under the document service. An oversized export is explicitly refused with HTTP 413, rather than returning a partial copy.

### Encryption format and handling

The passphrase stays in the browser: it is not sent to the API or provider, stored by the app, or included in the exported manifest. The user supplies 12–1,024 characters; leading and trailing spaces do not count toward the minimum, and the exact supplied string is used without normalization. There is no administrator decryption bypass or passphrase recovery. Keep the encrypted copy and its passphrase in separately controlled locations.

The version-one `.calibugan-backup` format uses PBKDF2-HMAC-SHA256 with 600,000 iterations and a fresh 16-byte random salt to derive a non-extractable AES-GCM-256 key. A fresh eight-byte random nonce prefix plus each record's four-byte index gives a unique nonce within the archive. The bounded plaintext header contains only format/KDF parameters, salt, nonce prefix and record count. The exact header and record index are authenticated as associated data for every encrypted record. Metadata is the first record; originals follow in 1 MiB segments in manifest order. This permits gathering and encrypting one original at a time instead of constructing a large base64 plaintext archive.

Readers enforce the fixed KDF parameters, a 110 MiB envelope limit, metadata/record bounds, exact record order and counts, strict version-one row fields, original ownership/scope, complete references and every SHA-256 digest. Wrong passphrases, changed ciphertext/header, reordered or missing segments and trailing bytes fail. Cancellation or a changed/unavailable source original produces no downloadable partial copy.

Algorithm references: [Web Crypto key derivation](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey), [authenticated encryption](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/encrypt), and the [OWASP PBKDF2 work-factor guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). These choices do not assert a cryptographic certification or independent security audit.

### Repeatable isolated restoration verification

With the repository's pinned dependencies installed, run:

```sh
node scripts/verify-portal-backup.mjs /secure/path/matter.calibugan-backup
```

The program prompts for the passphrase with terminal echo disabled. Do not place a passphrase in command arguments, shell history, reports or source files. A non-interactive caller may provide one line through a protected standard-input pipe. There is no database URL or provider credential argument.

After authenticating and validating the entire archive, the verifier creates an in-memory PGlite database and applies the actual committed Calibugan migrations. It inserts private matter/work/entry/event/Google-reference rows through fixed identifiers and parameterized values, compares their database-normalized semantic content, and restores inline or chunked originals with a fresh database SHA-256 comparison. Local chunk transport containers are reconstructed only to hold those exact bytes; they are not presented as recovered historical upload metadata.

Original releases and their approval/revocation history are stored in an inaccessible `recovery_evidence` schema. The application release table remains empty. The only local identity rows are unverified structural foreign-key placeholders with inactive memberships and no client capability; no password, real Auth session or authority is restored. The verifier proves that client projection is empty and author access is denied for those placeholders. Original scope labels are retained, including Live when that is the source scope. The database is closed after success or failure and no plaintext export file is written.

The output contains counts and integrity/authority results, not private record text. Database exception details are suppressed because they can contain row values. The checked-in tests exercise a complete snapshot with more than 500 notes, legacy and larger chunked PDF originals, current and revoked releases, exact bigint event identities, owner/role/scope/account denials, explicit size refusals, ciphertext integrity, cancellation and restoration with zero active releases. Final CI and production/browser results must be recorded separately in the release evidence.

This proof establishes the archive/schema transformation that was actually tested. It does not establish full hosted disaster recovery, Auth recovery, provider recovery points, scheduled backups or independent off-site redundancy. A downloaded encrypted copy becomes off-site protection only when the user retains it outside the original system's failure domain. A later authorized Live reconstruction needs a deliberate current identity, recipient and release decision; this verifier cannot perform it.

## Release record

Keep schema changes additive and reviewed, preserve the prior deployment, and use the normal candidate PR/CI/review path. Add actual export/restore and mail-delivery results here or in the release PR once executed. Do not replace unknown provider state with a successful mock.

Pandora's Calibugan writeback grant remains unresolved. Source documentation and the exact release PR are the durable evidence record until an authorized Memory write and readback succeeds.

