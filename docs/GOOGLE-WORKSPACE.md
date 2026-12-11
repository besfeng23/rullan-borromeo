# Firm-wide Google Workspace connection

The attorney navigation and Desk link to `/#workspace`, independently of any matter. The connected view reads recent accessible Drive files (including shared drives), upcoming Calendar events in Manila time, and recent Gmail sender/subject metadata. It opens originals in Google. It does not copy files, read message bodies, or change sharing. Google is authoritative for access.

The server also supports optional actions: create a native Doc, Sheet or Slide in one configured Drive folder; create a private event without sending updates or inviting attendees in one configured calendar; or save an unsent Gmail draft. These actions require a firm account, operation-specific Google consent, and an explicit button press. The app does not send email, publish a file, or invite a guest. A file created in Drive inherits the configured folder's permissions.

## Activation boundary

Deployment without the values below returns `not_configured`. It doesn't attempt sign-in or read a Google account. The browser-local legal workspace remains independent and must not be used for real case data. Google sign-in here authorizes the Google Workspace screen only; it does not provision live attorney workspaces, client accounts, or actual inquiry delivery.

The intended firm's Google Workspace administrator must authorize the web OAuth client, configured scopes, exact permitted accounts and any write targets. Do not copy credentials from another firm or a personal account. Use test data and the target organization's authorized test accounts before live use.

Production environment names (no values are placed in this repository):

- `GOOGLE_WORKSPACE_ORIGIN`: exact HTTPS production origin. Register its `/api/google-workspace-callback` URL as Google's redirect URI.
- `GOOGLE_WORKSPACE_CLIENT_ID` and `GOOGLE_WORKSPACE_CLIENT_SECRET`: Google web OAuth client.
- `GOOGLE_WORKSPACE_SESSION_KEY`: 32 random bytes as 64 hex characters, stored only server-side.
- `GOOGLE_WORKSPACE_DOMAIN` and `GOOGLE_WORKSPACE_ALLOWED_EMAILS`: trusted hosted domain and comma-separated firm email allowlist. Both are enforced against signed Google identity claims.
- Optional `GOOGLE_WORKSPACE_SHARED_FOLDER_ID`, `GOOGLE_WORKSPACE_OFFICE_CALENDAR_ID`, and `GOOGLE_WORKSPACE_ENABLE_DRAFTS`. Do not enable until the folder/calendar/mail behavior has been verified for the target office.
- Optional `GOOGLE_WORKSPACE_ENABLE_CONTACTS=true` and `GOOGLE_WORKSPACE_ENABLE_TASKS=true`. Off by default. Enable only after the firm approves the respective read-only OAuth scopes and enables the People API / Tasks API. Contacts return names and email addresses only; Tasks return at most 12 incomplete tasks from up to four accessible lists. No contacts or tasks are modified. Existing sessions must reconnect to grant newly approved scopes.
- The attorney Desk displays a bounded, read-only Calendar, Gmail and Drive feed after authorized sign-in. It does not write Google records to the browser sample database, merge legal and Google dates, or fetch Google data on the client or public surfaces.

OAuth uses verified Google ID-token signatures, CSRF state, PKCE and a nonce. The Google access token is kept in a short-lived encrypted, HttpOnly cookie; refresh tokens are not requested or stored. The endpoint uses fixed Google API endpoints and does not cache responses. A fresh login is needed after the session expires. Google scope approval and administrator consent are distinct from deploying this code.

The staff portal’s Workspace page uses identity-only consent (OpenID and email) and does not request mailbox, Drive, Contacts, Tasks or Calendar access. It verifies the provider session, shows when it expires, and returns the user to the staff Workspace page after reconnecting. In the separate reference office, connecting an individual service requests the permission for that action plus the session’s previously selected permissions. Optional writes still require the configured targets and their own explicit action. A cancelled consent change preserves the existing session. A previously bundled session must reconnect once.

The Sheet ledger endpoint is read-only. Its server-owned adapter requires an approved firm artifact and a versioned mapping. Without those it returns `awaiting_firm_artifact` before contacting Google. Missing, moved, renamed, ambiguous and changed rows enter review. An incomplete snapshot cannot mark rows missing. Import never edits the source Sheet, changes matter ownership, archives a matter or publishes an update. Creating a new blank Google file from the legacy reference office is separate from this ledger.
