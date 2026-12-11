# Calibugan · Questionnaire data durability and recovery

## Problem being corrected

The original discovery form buffered typed answers only in browser memory until a 1.25-second autosave. A refresh, phone/browser closure or network failure could discard unsubmitted typing. Saves also had no server revision comparison, so a delayed or second-tab request could overwrite newer content.

## Durable behavior

- **Server database:** Each accepted save records an incrementing server revision and a historical snapshot in \`calibugan_portal.discovery_answer_versions\`. The original \`discovery_answers\`, \`discovery_invites\`, and media remain intact. Historical rows are append-only from the application: no update/delete RPC. A submitted response cannot be edited. The 30-day invite expiry stops the invite from reading/writing but never automatically deletes the saved answers or original evidence.
- **No silent overwrites:** \`expectedRevision\` is checked inside the existing invitation-row transaction lock. An outdated tab receives HTTP 409 \`PDI06\`, the unsynced draft stays encrypted locally, and the respondent explicitly chooses which version to make current after reviewing differences. Same-content retry is idempotent.
- **On-device encrypted recovery:** Each edit is saved to IndexedDB using AES-GCM and a key derived from the unpersisted private invitation fragment. No plaintext answers, original file blobs or tokens are stored in local storage. The browser can restore a draft after tab closure or a network outage as long as the same browser storage and original invitation link are available.
- **Screenshots and voice:** Selected evidence and finished voice recordings are encrypted in IndexedDB *before* upload begins, then sent through the existing 512 KiB checksummed server transfer. Interrupted uploads resume on reconnect or page reopen using the original attachment ID. On a successful server acknowledgement, the device copy is removed. A recording that is still active must be stopped to become recoverable; browser/OS crashes during a live recording can still lose its unfinished audio.
- **Submission:** Requires the latest server revision and all attachments in ready state. The server confirms submission before the screen shows success. Encrypted device recovery copies are **not automatically cleared** on submission, because another open tab may still hold unsynced text or media; clearing them would destroy that work. Server-confirmed revisions and evidence remain independently stored in Calibugan.
- **Reviewer reference:** The existing MFA-authorized live attorney review screen can retrieve the most recent 50 preserved revisions for an invitation, without exposing any other practice's records. Older historical revisions remain stored in the database even when no longer listed by that bounded view.
- **Truthy status:** The UI distinguishes \`Saved to Calibugan\` from \`Protected on this device · syncing\` and \`Not yet saved to server\`. No unconfirmed remote save is represented as successful. Offline typing/navigation continue when the encrypted device copy is confirmed.

## Limits and privacy

The private invitation is still required to decrypt device recovery data. If browser site storage is manually cleared, the device is lost, the link is lost or revoked, the site is accessed from a different device, or the invite expires, local recovery may not be available. Server-confirmed answers stay available to the authorized attorney in the database. Recording is explicitly activated by the respondent and no AI transcription is performed.

Quota-restricted or private-browsing modes can disable IndexedDB; in that state the questionnaire warns that the device backup is unavailable and the respondent must obtain a confirmed server save before leaving. No system can guarantee survival of a power/device failure before the first encryption or server acknowledgement.

## Verification

- New migration: \`supabase/calibugan_discovery_durable_answers.sql\`. Additive schema and RPC replacement; preserves all original questionnaire records, documents and invitations.
- Existing review and private session authorization unchanged.
- \`npm run check\`, \`npm test\`, \`npm run build\`.
- Existing Chromium/WebKit phone and desktop discovery journey.
- Additional Chromium/WebKit test for abrupt tab close, encrypted recovery, offline navigation, two-tab revision conflict, interrupted image/audio uploads and confirmed final submission.
- Direct synthetic transaction on the dedicated Calibugan Supabase database: initial save, amended save, stale conflict, exact retry, submit, history read and rollback without persisting synthetic data.
- Verify commit, CI, Mbanatao Vercel deployment status and real deployed endpoint. Full physical-device/offline OS behavior remains outside simulated browser test coverage.
