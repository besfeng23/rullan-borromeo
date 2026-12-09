# Scanner monitoring and migration rehearsal

The scanner and the database answer different questions. The local worker can tell whether its latest poll succeeded. The database can tell whether an original is still waiting or unavailable. A quiet worker can coexist with a failed original, an expired lease or disabled staging.

## Observe the worker

The internal listener binds to 127.0.0.1 inside the worker container. Keep it private. The process emits completion outcomes and fixed reason codes. It omits job identifiers, object paths, filenames, report bodies, provider replies and credentials.

- `GET /healthz` reports whether the process can answer. It stays available during dependency outages.
- `GET /readyz` returns HTTP 503 until a valid ClamD check and a provider poll finish. Failed claims, failed leases, processing outages, stale definitions and stalled polling also return 503. The existing container health probe checks this route.
- A poll lasting over five minutes raises a stall warning. The idle heartbeat expires after three normal polling intervals or 30 seconds, whichever is longer. These thresholds indicate a need to inspect the process. They do not revoke a lease or allow a second completion.
- The response includes the latest poll, completion and failure times, definitions age, fixed failure reason and process-lifetime counters. A reset in counters can mean a restart. Inspect the database after any outage. An idle poll can show that the worker has reconnected while earlier failed objects still need remediation.
- After cutover, an encrypted, infected, uninspectable or integrity-blocked original remains unavailable even if the worker is functioning. Before cutover, existing legacy reads follow the staged policy. Check changes in the error, infected and integrity counters independently of HTTP status. Only a fresh, bound database scan report authorizes access.

Capture a limited worker snapshot from the private operator environment. Keep output in a restricted working directory outside the source tree.

```sh
umask 077
docker compose --env-file /approved/scanner/deployment.env -f services/document-scanner/compose.yaml exec -T worker node services/document-scanner/src/healthcheck.mjs --snapshot > "$EVIDENCE/worker.json"
```

Use an existing, authorized operator connection to the intended database. The statements below contain only reads. They require full visibility for the specific inventory they summarize. A missing row, permission denial, timeout or missing schema is an unavailable observation. Never substitute zeroes, grant an application identity additional privileges or send raw database errors to the practice interface.

## Rehearse a migration

1. Record the exact project, operator, build, backup and restoration receipt inside the authorized environment. Confirm a stable UTC session and a quiet interval with no active uploads or ordinary edits. The check covers the whole bound practice project, including Review and Live. It does not authorize access to a second project.
2. Run [the parity query](../supabase/operations/calibugan_document_parity.sql) on the existing required-authenticator baseline **before** any authorized copying. Save the single JSON value in the `parity` column as `before.json`. The query hashes the original database bytes or individual retained chunks, upload ledger, file metadata, case records, docket, entries, matter events, Google references, releases and release audit in a stable order. Only aggregate counts and the combined digest leave the query. Treat even that digest as restricted.
3. After a separately approved copy and the three document migrations, repeat the parity query as `after.json`. Run [the scan health query](../supabase/operations/calibugan_scan_health.sql) and save the single `scan_health` JSON value as `scan.json`. The query checks current scan evidence and ordered part manifests, object identity and size, registered principals, private buckets, queue delays, failed or missing scans, untracked objects, transfer leases, unavailable releases and aggregate physical capacity. It never downloads an object. Use the authenticated exact-byte and client revocation tests to validate provider behavior.
4. Capture the worker snapshot above. Run the check below within two minutes of the three final observations. An operator must bind receipts to the same database and host independently. This script cannot authenticate a copied JSON file, establish which project issued it or validate a backup.

```sh
node scripts/check-document-readiness.mjs "$EVIDENCE/before.json" "$EVIDENCE/after.json" "$EVIDENCE/scan.json" "$EVIDENCE/worker.json"
```

Exit 0 means the supplied observations passed these comparisons. Exit 1 means review is required, including an empty inventory, an unavailable release, mismatched records, stale observations, unfinished scans or exhausted capacity. Exit 2 means a receipt was absent, unreadable or invalid. The command emits fixed issue codes. It never changes a provider, activates a gate or authorizes publication.

This is a document cutover comparison. The digest excludes authentication data, other services and the separate matter-review extension. Use the recovery and hosted acceptance procedures as well. When legitimate edits change the manifest during the window, reconcile them and establish a fresh documented baseline. Do not discard the earlier receipt or assume every mismatch is expected.

## Respond to an alert

| Observation | Operator response |
| --- | --- |
| Stopped worker, failed poll, invalid receipt or stale definitions | Keep the scan gate. Restore the dependency and check the next valid poll. Confirm the daemon version, policy and exact host. |
| Waiting longer than a policy lease, expired lease or pending file with no active job | Inspect the private queue and the current machine registration. Verify that a subsequent poll reclaims the job and that the delayed completion cannot replace the new result. |
| Failed or blocked originals, overdue rescans or unavailable released documents | Keep the affected document unavailable. Review the cause and retry policy. A documented remediation may schedule another scan for an error. It cannot make a file clean. |
| Untracked objects, missing parts, manifest drift or conflicting receipts | Suspend new processing or cutover as needed. Preserve the bytes, releases, previous receipts and audit. Reconcile through the authorized operator path. |
| Capacity exhausted | Pause uploads and review the separate charged pools. The readout does not authorize cleanup or an increase in storage expenditure. |

Recheck the queue and the client view after remediation. The local checks do not establish that a persistent scanner host, alert forwarding, a production recovery exercise or a hosted client journey is running.
