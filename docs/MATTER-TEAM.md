# Matter assignments

For staged installation, apply the combined transaction below after the required authenticator and private document migrations. Do not apply the feature files separately in production. The migration creates no account or team grants. It introduces four private tables with row security, an authenticated command and internal helpers. The existing office, file, client and release permissions stay unchanged.

## Who can do what

| Person | Available action | Boundary |
| --- | --- | --- |
| Matter owner | Add or remove a colleague on one matter, assign to self or an eligible colleague, reassign, accept a report or request further work | Assignment requires an engaged matter. A closed file still allows withdrawal of a delegation. |
| Named colleague | Acknowledge assigned work and submit a completion report | The colleague sees the file reference, instruction, due date, status, parties to the assignment and current feedback. The matter brief, case parties, documents, other assignments and recipient records stay private. |
| Client or anonymous visitor | None | Neither a released record nor a client account grants assignment access. |

Both staff and associate are task responsibilities with the same narrow authority. The person must already hold an eligible, verified practice account in the same scope with a verified authenticator. Live requires attorney membership and Review requires review operator membership. This feature cannot provision someone, convert a client into staff or authorize a non-attorney to work as an attorney. A non-attorney staff account type would require a separate membership design. Do not grant someone a broader practice role just to assign a task. A colleague bound as the matter recipient cannot receive a delegated assignment. The system permits the owner to follow up personally.

## Operating the workflow

Open an active matter, verify the colleague's account email, choose their responsibility, and explicitly approve task access. No directory is disclosed. Record only the instructions the colleague needs. The original instruction follows a reassignment. Prior reports remain in the protected event history. The new assignee does not receive prior reports or feedback. A submitted report remains open until the owner confirms completion. A return for further work requires written feedback. A closed task can be reopened from confirmed work on the active matter.

Removing a grant blocks new reads and reports for it. Tasks already delegated remain visible to the owner as unavailable and can be reassigned. A replacement grant never restores access to tasks bound to an old grant. Disabling a practice membership or removing an authenticator suspends access while the account is ineligible. For permanent removal, withdraw the delegation too. A previously viewed instruction cannot be recalled. The browser refreshes after edits and offers an explicit refresh on each list. There is no live push to another person's screen.

## Integration and proof

The public command is `calibugan_portal_team(s text, op text, b jsonb)`. Its authenticated private implementation independently validates owner, scope, current MFA, exact recipient and task ownership. No user can invoke the internal assignment helper directly. Use `list` for open assigned and owned work or `detail` with `caseId` for the owner's team and all task states on one matter. The response includes the total, offset, check time and up to 100 tasks. Concurrent changes can reorder pages. Refresh from the first page before acting on old information.

All writes require a UUID `requestId` and `caseId`. Exact retries return the saved receipt after authorization. A changed command reusing that reference fails. Grant and revoke also require boolean `confirmed`. Task updates require the exact task ID and version. The matter row serializes changes. The SQL decision helper creates the follow-up in the decision's transaction so a rejected assignment rolls the decision back as well.

Run `node --test test/matter-team-db.test.mjs` to replay the migrations and exercise role denial, task-only projection, admission, dual-role client exclusion, stale versions, retries, reassignment, revocation, owner confirmation, audit events and transaction rollback with synthetic records. Hosted multi-session contention, final role provisioning and real firm adoption need separate acceptance.

## Staging and suspension

The individual feature migrations grant execution to authenticated users for local integration tests. On a hosted database, generate the reviewed installation transaction with `node scripts/stage-matter-sql.mjs`. It emits SQL to standard output and never connects to a provider. The transaction installs session and transfer checks before the team, research, review and extended recovery changes. Unlock verifies the session column and the reviewed SQL bodies, privilege mode, stability and search paths of the account, session, MFA, lease and machine checks. If the definitions differ, reconcile the installation and repeat the rehearsal before release. It revokes execution of the six new public and private command functions before committing, so there is no interval in which a newly staged RPC can be called. The existing owner-only recovery export remains available. Apply the output only to the correct project at the verified baseline with the application feature disabled. Do not apply the individual files again.

For suspension, disable the portal operations and execute `supabase/operations/calibugan_matter_lock.sql` as the authorized migration owner. This operation preserves grants, evidence and work. It checks effective privileges for anonymous and authenticated users and may be repeated. A failed privilege check rolls back the statement. Inspect any inherited permissions before claiming suspension. Requests already in progress require separate reconciliation.

For activation, first verify the candidate, staging receipts, database roles, recovery, document safety and the approved operating scope. After a separate operator decision, the migration owner can run this sequence in one database transaction with errors set to stop.

1. Begin the transaction with `BEGIN;`.
2. Bind the operator's explicit decision to this transaction with `SELECT set_config('calibugan.approved_review_transaction', txid_current()::text, true);`.
3. Execute the contents of `supabase/operations/calibugan_matter_unlock.sql` in the same transaction. Its guard protects against accidental execution. Database ownership and the release decision provide the authority.
4. Commit only after the built-in privilege checks pass, then verify the approved authenticated journey and negative role tests. Enable the app separately. Unlocking these functions allows authenticated calls directly against Supabase, subject to their own scope, MFA, ownership and content checks. The application flag alone cannot suspend those calls.

The test suite replays the generated staging transaction with the actual migrations, checks all six execution privileges, rejects unconfirmed, expired-transaction and ordinary-user activation, verifies repeated suspension, and reads back an unchanged assignment after reactivation. The local fixture substitutes Auth and Storage. It does not prove a hosted migration.
