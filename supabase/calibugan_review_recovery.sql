-- Apply last, after the private original, team, research and review migrations.
-- Enable the review application only after verifying this migration.
BEGIN;

-- Only the owner-only wrapper below may call this projection. Keep the lists
-- explicit so later access, credential or operational columns cannot leak.
CREATE OR REPLACE FUNCTION calibugan_portal.review_recovery_rows(s text, target uuid)
RETURNS TABLE (collection text, evidence jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT 'matter_changes', to_jsonb(r) FROM (
  SELECT id, scope, owner_id, case_id, file_id, file_hash, locator, passage, uncertainty,
         work_id, prior_date, proposed_date, accepted_date, previous_summary, proposed_summary,
         accepted_summary, prior_source, frame, status, version, rationale, task_id, created_at, decided_at,
         source_channel, received_on, source_version, supersedes, deferrals
  FROM calibugan_portal.matter_changes WHERE scope=s AND owner_id=auth.uid() AND case_id=target
 ) r
 UNION ALL
 SELECT 'matter_findings', to_jsonb(r) FROM (
  SELECT id, scope, owner_id, case_id, change_id, kind, f.target, label, excerpt, reason,
         resolution, resolved_at, replacement, connection, source
  FROM calibugan_portal.matter_findings f WHERE scope=s AND owner_id=auth.uid() AND case_id=$2
 ) r
 UNION ALL
 SELECT 'matter_links', to_jsonb(r) FROM (
  SELECT scope, owner_id, case_id, work_id, kind, l.target
  FROM calibugan_portal.matter_links l WHERE scope=s AND owner_id=auth.uid() AND case_id=$2
 ) r
 UNION ALL
 SELECT 'matter_log', to_jsonb(r) FROM (
  SELECT scope, owner_id, case_id, request_id, command, fingerprint, result, recorded_at
  FROM calibugan_portal.matter_log WHERE scope=s AND owner_id=auth.uid() AND case_id=target
 ) r
 UNION ALL
 SELECT 'research_items', to_jsonb(r) FROM (
  SELECT id, scope, owner_id, origin_case, kind, title, locator, url, body, created_at, retired_at
  FROM calibugan_portal.research_items WHERE scope=s AND owner_id=auth.uid() AND origin_case=target
 ) r
 UNION ALL
 SELECT 'team_tasks', to_jsonb(r) FROM (
  SELECT id, scope, owner_id, case_id, assignee_id, label, due, state, report, feedback,
         version, created_at, updated_at
  FROM calibugan_portal.team_tasks WHERE scope=s AND owner_id=auth.uid() AND case_id=target
 ) r
 UNION ALL
 SELECT 'team_events', to_jsonb(r) FROM (
  SELECT id::text AS id, scope, owner_id, case_id, actor_id, action, target_id, version,
         detail - 'grantId' AS detail, created_at
  FROM calibugan_portal.team_events WHERE scope=s AND owner_id=auth.uid() AND case_id=target
 ) r
$$;
REVOKE ALL ON FUNCTION calibugan_portal.review_recovery_rows(text,uuid) FROM PUBLIC,anon,authenticated;

DO $guard$
BEGIN
 IF to_regprocedure('calibugan_portal.export_matter_pre_review(text,uuid)') IS NULL THEN
   ALTER FUNCTION calibugan_portal.export_matter(text,uuid) RENAME TO export_matter_pre_review;
 END IF;
END $guard$;
REVOKE ALL ON FUNCTION calibugan_portal.export_matter_pre_review(text,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION calibugan_portal.export_matter(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 result jsonb; history jsonb; tally jsonb; n bigint; nbytes bigint;
BEGIN
 IF NOT calibugan_portal.can_author(s) OR NOT EXISTS (
  SELECT 1 FROM calibugan_portal.office_cases WHERE scope=s AND owner_id=auth.uid() AND id=target
 ) THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 -- Retain the original all-or-nothing checks, including document availability.
 result:=calibugan_portal.export_matter_pre_review(s,target);
 -- Both passes use this statement's snapshot. Refuse oversized history before
 -- aggregating it. The limit is an overflow sentinel, never a partial export.
 SELECT count(*), coalesce(sum(octet_length(evidence::text)),0) INTO n,nbytes
 FROM (SELECT evidence FROM calibugan_portal.review_recovery_rows(s,target) LIMIT 4097) projected;
 IF n>4096 OR nbytes + octet_length(result::text)>2097152 THEN
  RAISE EXCEPTION 'Recovery metadata allowance exceeded' USING ERRCODE='PRB01';
 END IF;
 SELECT jsonb_object_agg(k,coalesce(rows,'[]'::jsonb)),jsonb_object_agg(k,coalesce(amount,0))
 INTO history,tally
 FROM unnest(ARRAY['matter_changes','matter_findings','matter_links','matter_log',
                   'research_items','team_tasks','team_events']) k
 LEFT JOIN (
  SELECT collection, jsonb_agg(evidence ORDER BY evidence->>'created_at', evidence->>'recorded_at',
      evidence->>'id', evidence->>'request_id', evidence->>'work_id', evidence->>'kind', evidence->>'target') AS rows,
      count(*) AS amount
  FROM calibugan_portal.review_recovery_rows(s,target) GROUP BY collection
 ) q ON q.collection=k;
 result:=jsonb_set(result,'{counts,reviewRows}',to_jsonb(n)) ||
   jsonb_build_object('reviewHistory',history||jsonb_build_object('version',2,'counts',tally));
 IF octet_length(result::text)>2097152 THEN
  RAISE EXCEPTION 'Recovery metadata allowance exceeded' USING ERRCODE='PRB01';
 END IF;
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_export_matter(s text,target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.export_matter(s,target)
$$;
REVOKE ALL ON FUNCTION calibugan_portal.export_matter(text,uuid),
 public.calibugan_portal_export_matter(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.export_matter(text,uuid),
 public.calibugan_portal_export_matter(text,uuid) TO authenticated;
COMMIT;
