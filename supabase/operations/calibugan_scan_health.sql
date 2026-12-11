-- Operator read only, after all three private document migrations. Run inside
-- the bound environment. No identifiers, filenames, paths or raw errors leave.
WITH policy AS (
  SELECT * FROM calibugan_portal.document_storage_policy WHERE singleton
), jobs AS (
  SELECT j.* FROM calibugan_portal.document_scan_jobs j WHERE j.state IN ('queued','leased')
), parts AS (
  SELECT file_id, count(*) AS n, sum(bytes) AS bytes, max(part_index) AS last_index,
    jsonb_agg(jsonb_build_object('index',part_index,'bytes',bytes,'sha256',sha256) ORDER BY part_index) AS evidence
  FROM calibugan_portal.document_original_parts GROUP BY file_id
), files AS (
  SELECT f.id, o.file_id IS NULL AS missing, o.scan_state,
    calibugan_portal.document_scan_current(f.id) AS current_scan,
    o.scan_state='pending' AND NOT EXISTS(SELECT FROM jobs j WHERE j.file_id=f.id) AS unqueued,
    o.scan_state='clean' AND o.scan_valid_until<=statement_timestamp()+make_interval(secs=>p.rescan_lead_seconds) AS due,
    o.file_id IS NOT NULL AND (
      o.bytes IS DISTINCT FROM coalesce(octet_length(f.content),f.byte_count)
      OR o.sha256 IS DISTINCT FROM coalesce(f.content_sha256,encode(sha256(f.content),'hex'))
      OR o.mime IS DISTINCT FROM f.mime
      OR o.object_path IS DISTINCT FROM concat_ws('/',f.scope,f.owner_id,f.case_id,f.id,'original-'||o.sha256)
      OR pt.n IS DISTINCT FROM (o.bytes+1048575)/1048576 OR pt.bytes IS DISTINCT FROM o.bytes
      OR pt.last_index IS DISTINCT FROM pt.n-1
      OR (o.scan_state='clean' AND r.evidence->'partHashes' IS DISTINCT FROM pt.evidence)
      OR NOT EXISTS (SELECT FROM storage.objects s WHERE s.id=o.object_id AND s.bucket_id=o.bucket
        AND s.name=o.object_path AND s.metadata->>'size'=o.bytes::text)
    ) AS mismatch
  FROM calibugan_portal.office_files f CROSS JOIN policy p
  LEFT JOIN calibugan_portal.document_originals o ON o.file_id=f.id
  LEFT JOIN parts pt ON pt.file_id=f.id
  LEFT JOIN calibugan_portal.document_scan_reports r ON r.report_sha256=o.scan_report_sha256
), inventory AS (
  SELECT count(*) AS files, count(*) FILTER (WHERE missing) AS absent, count(*) FILTER (WHERE mismatch) AS mismatched,
    count(*) FILTER (WHERE current_scan) AS usable, count(*) FILTER (WHERE unqueued) AS unqueued,
    count(*) FILTER (WHERE scan_state='pending') AS pending,
    count(*) FILTER (WHERE scan_state='error') AS failed,
    count(*) FILTER (WHERE scan_state IN ('infected','integrity_blocked')) AS blocked,
    count(*) FILTER (WHERE scan_state='clean' AND NOT current_scan) AS stale,
    count(*) FILTER (WHERE due) AS due FROM files
)
SELECT jsonb_build_object(
  'schema',1,'observedAt',statement_timestamp(),
  'staging',p.staging_enabled,'activated',p.gate_activated_at IS NOT NULL,'uploads',p.uploads_enabled,
  'supportedPolicy',p.policy_version='clamav-v1',
  'privateBuckets',(SELECT count(*)=2 FROM storage.buckets
    WHERE id IN ('calibugan-private-originals','calibugan-private-staging') AND public IS FALSE),
  'scannerRegistered',EXISTS(SELECT FROM calibugan_portal.document_principals
    WHERE kind='scanner' AND calibugan_portal.document_principal_ready(user_id,'scanner')),
  'gatewayRegistered',EXISTS(SELECT FROM calibugan_portal.document_principals
    WHERE kind='gateway' AND calibugan_portal.document_principal_ready(user_id,'gateway')),
  'queue',(SELECT jsonb_build_object(
    'waiting',count(*) FILTER(WHERE state='queued'),
    'leased',count(*) FILTER(WHERE state='leased' AND lease_expires_at>statement_timestamp()),
    'expiredLeases',count(*) FILTER(WHERE state='leased' AND lease_expires_at<=statement_timestamp()),
    'overdue',count(*) FILTER(WHERE queued_at<=statement_timestamp()-make_interval(secs=>p.scan_lease_seconds)),
    'oldestSeconds',coalesce(floor(extract(epoch FROM statement_timestamp()-min(queued_at))),0)
  ) FROM jobs),
  'inventory',to_jsonb(i),
  'untrackedObjects',(SELECT count(*) FROM storage.objects s WHERE
     (s.bucket_id='calibugan-private-originals' AND NOT EXISTS(SELECT FROM calibugan_portal.document_originals o
      WHERE o.object_id=s.id AND o.object_path=s.name))
     OR (s.bucket_id='calibugan-private-staging' AND NOT EXISTS(SELECT FROM calibugan_portal.document_parts_object d
      WHERE d.object_id=s.id AND d.path=s.name AND s.metadata->>'size'=d.bytes::text))),
  'missingStagingParts',(SELECT count(*) FROM calibugan_portal.document_parts_object d WHERE d.object_id IS NOT NULL
      AND NOT EXISTS(SELECT FROM storage.objects s WHERE s.bucket_id=d.bucket AND s.id=d.object_id
        AND s.name=d.path AND s.metadata->>'size'=d.bytes::text)),
  'unavailableReleases',(SELECT count(*) FROM calibugan_portal.releases r JOIN files f ON f.id=r.file_id
      WHERE r.revoked_at IS NULL AND NOT f.current_scan),
  'openUploads',(SELECT count(*) FROM calibugan_portal.document_uploads WHERE state='uploading'),
  'openLeases',(SELECT count(*) FROM calibugan_portal.document_object_leases
      WHERE completed_at IS NULL AND expires_at>statement_timestamp()),
  'originalBytesCharged',calibugan_portal.object_original_usage(NULL),'originalBytesLimit',p.original_total_budget_bytes,
  'stagingBytesCharged',calibugan_portal.object_staging_usage(NULL),'stagingBytesLimit',p.staging_total_budget_bytes
) AS scan_health
FROM policy p CROSS JOIN inventory i
WHERE NOT row_security_active('storage.objects'::regclass)
  AND NOT row_security_active('storage.buckets'::regclass)
  AND NOT EXISTS(SELECT FROM unnest(ARRAY['document_storage_policy','document_scan_jobs','document_scan_reports',
   'document_principals','document_originals','document_original_parts','document_uploads','document_object_leases',
   'document_parts_object','releases','office_files']) AS t(name)
   WHERE row_security_active(('calibugan_portal.'||t.name)::regclass));
