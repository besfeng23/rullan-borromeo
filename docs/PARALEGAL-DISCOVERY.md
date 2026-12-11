# Calibugan · Paralegal discovery (five-question pilot)

Private mobile-friendly paralegal discovery integrated into Calibugan's **existing Vercel project and dedicated Supabase database**. The questionnaire uses the agreed five questions (not the rejected 97-question interview) and supports typed answers, screenshots and optional voice notes.

## Routes

- **Attorney reviewer:** `/discovery-review.html` — existing approved live-practice attorney authentication, MFA session and role gate. Create a private invitation, inspect drafts and submitted answers, view screenshots, play recorded audio, revoke invites. Reviewers access records only for their own live practice owner identity.
- **Invite recipient:** `/discovery.html#<private-token>` — token contains 256 bits of entropy, is not included in the HTTP path/query/referrer, and is stored only as a SHA-256 hash in the database. Each invitation expires after 30 days; submitting locks editing. The reviewer can revoke a link earlier.

This is not a law-firm client portal, and no invited respondent receives a staff, attorney or client membership.

## Data model and access

Migration: `supabase/calibugan_paralegal_discovery.sql`.

Private RLS-enabled tables in `calibugan_portal`: `discovery_invites`, `discovery_answers`, `discovery_media`, `discovery_media_parts`, `discovery_events`. These do not replace any existing practice data, cases, releases, or documents.

Two narrow public-schema RPC entry points:
- `calibugan_discovery_public` verifies an expiring capability token for one respondent questionnaire, supports draft save/one-way submission and file transfer. No unrestricted listing.
- `calibugan_discovery_admin` requires an authenticated live-practice author, provider-verified MFA and the existing `calibugan_portal.can_author('live')` check. Only the matching owner may list, invite, revoke and retrieve evidence. The existing `/api/client-portal` session is reused; no service-role secret or new OAuth scope.

`/api/discovery` is same-origin, size-bounded, rejects disallowed methods and operations, and sanitizes database errors. Private reviewer file playback checks whole-file SHA-256 after fetching authorized chunks.

## Attachments

- Screenshots: PNG, JPEG or WebP up to 5 MiB each.
- Audio: WebM, MP4/M4A, MP3, OGG or WAV up to 10 MiB each.
- At most 12 files / 32 MiB total per invitation.
- Transfers in 512 KiB chunks with whole-file hash and header-signature validation; original bytes remain within the Calibugan database. Retrying an interrupted upload does not duplicate a completed attachment; an incomplete upload can be removed.
- Browser voice recording uses `MediaRecorder`, a clear start/stop control and a two-minute ceiling. On unsupported devices, the user may attach an existing audio recording. No recording begins without microphone consent.
- **Audio is preserved, not automatically transcribed.** Any future transcription requires additional approved processing and review.

Do **not** upload unredacted client documents, IDs, credentials or privileged case details. This is a discovery form, not a matter evidence intake. The respondent is asked to anonymize screenshots.

## Owner operating procedure

1. Attorney opens `/portal.html#office`, signs in and completes existing MFA.
2. Opens **Paralegal discovery** from the Resources menu, or `/discovery-review.html`.
3. Creates one labeled invitation and shares the one-time displayed link privately with MJ.
4. MJ opens it on a phone or computer, types or records each answer, attaches screenshots, and presses Submit. Drafts save in the dedicated database, not local browser storage.
5. Attorney revisits the reviewer to inspect the original answers and files over time. Revocation stops new reads with the invitation; retained records stay audit-controlled.

## Release/verification contract

- Run `npm run check && npm test && npm run build`.
- Run `scripts/discovery-browser.mjs` on Chromium and WebKit at 320, 390 and 1440 pixels using intercepted synthetic API fixtures. This tests rendering, resuming, uploading, and submission (not hosted authentication or database).
- Apply the additive migration once to the dedicated Calibugan Supabase project. Verify RLS, function grants, anonymous denial, token expiration/revocation, draft/submit, attachment integrity and owner access.
- Verify the actual GitHub commit and Vercel project/team binding. Deploy only to authorized Calibugan production. Test live route, live authorized invite issuance and media round trip before claiming end-to-end success.
- Monitor error logs and preserve production rollback target. A 404 from a mismatched Vercel account must not trigger deployment to a different Calibugan-named project.

## Limitations

A copied link grants its holder narrow access to that single questionnaire until expiry, submission or revocation. Do not share it publicly. The invite creator and firm are responsible for appropriate consent and retention. No automatic notification or AI transcription is implemented.

Existing Calibugan client, practice, Google-link and research features remain unchanged.
