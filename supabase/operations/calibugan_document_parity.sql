-- Operator-only read. Use the same bound project and UTC session before and
-- after copying, in a quiet window. A missing result is a failed observation.
-- All private rows and per-original hashes stay inside the database.
WITH facts AS (
  SELECT 'cases' AS kind, id::text AS item, to_jsonb(c) AS payload
    FROM calibugan_portal.office_cases c
  UNION ALL SELECT 'work', id::text, to_jsonb(w) FROM calibugan_portal.office_work w
  UNION ALL SELECT 'entries', id::text, to_jsonb(e) FROM calibugan_portal.office_entries e
  UNION ALL SELECT 'events', id::text, to_jsonb(e) FROM calibugan_portal.office_events e
  UNION ALL SELECT 'links', id::text, to_jsonb(g) FROM calibugan_portal.office_google_refs g
  UNION ALL SELECT 'releases', id::text, to_jsonb(r) FROM calibugan_portal.releases r
  UNION ALL SELECT 'approval_history', id::text, to_jsonb(a) FROM calibugan_portal.audit_events a
  UNION ALL SELECT 'files', id::text, jsonb_build_array(
    scope, owner_id, case_id, name, mime, created_at, coalesce(octet_length(content),byte_count),
    coalesce(encode(sha256(content),'hex'),content_sha256),content IS NOT NULL)
    FROM calibugan_portal.office_files
  UNION ALL SELECT 'retained_parts', upload_id::text||'/'||part_index::text,
    jsonb_build_array(octet_length(content),encode(sha256(content),'hex'))
    FROM calibugan_portal.document_parts
  UNION ALL SELECT 'upload_ledger', id::text, to_jsonb(u)-'storage_mode'
    FROM calibugan_portal.document_uploads u
), manifest AS (
  SELECT kind,count(*) AS total,
    encode(sha256(convert_to(string_agg(encode(sha256(convert_to(
      jsonb_build_array(item,payload)::text,'UTF8')),'hex'),'' ORDER BY item COLLATE "C"),'UTF8')),'hex') AS digest
  FROM facts GROUP BY kind
)
SELECT jsonb_build_object(
  'schema',1,'observedAt',statement_timestamp(),
  'fileCount',coalesce((SELECT total FROM manifest WHERE kind='files'),0),
  'releaseCount',coalesce((SELECT total FROM manifest WHERE kind='releases'),0),
  'activeUploads',(SELECT count(*) FROM calibugan_portal.document_uploads WHERE state='uploading'),
  'recordCount',coalesce(sum(total),0),
  'manifestSha256',encode(sha256(convert_to(coalesce(
    jsonb_object_agg(kind,jsonb_build_array(total,digest)),'{}'::jsonb)::text,'UTF8')),'hex')
) AS parity
FROM manifest
HAVING current_setting('TimeZone') IN ('UTC','Etc/UTC')
  AND NOT EXISTS (SELECT FROM unnest(ARRAY['office_cases','office_work','office_entries',
    'office_events','office_google_refs','releases','audit_events','office_files',
    'document_parts','document_uploads']) AS t(name)
    WHERE row_security_active(('calibugan_portal.'||t.name)::regclass));
