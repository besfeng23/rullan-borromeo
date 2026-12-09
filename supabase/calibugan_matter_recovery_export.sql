BEGIN;

-- A complete, bounded owner snapshot. This reads committed matter data only;
-- no Auth users, memberships, invitations, sessions or unfinished uploads.
CREATE FUNCTION calibugan_portal.export_matter(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE actor uuid:=auth.uid(); result jsonb; file_bytes bigint;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN
  RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM calibugan_portal.office_cases
   WHERE id=target AND scope=s AND owner_id=actor) THEN
  RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(sum(coalesce(octet_length(content),byte_count)),0)
 INTO file_bytes FROM calibugan_portal.office_files
 WHERE scope=s AND owner_id=actor AND case_id=target;
 IF file_bytes>104857600 THEN
  RAISE EXCEPTION 'Recovery file allowance exceeded' USING ERRCODE='PRB02';
 END IF;
 SELECT jsonb_build_object(
  'schemaVersion',1,'kind','calibugan-matter-recovery','exportedAt',statement_timestamp(),
  'scope',s,'ownerId',actor,
  'case',(SELECT to_jsonb(c) FROM calibugan_portal.office_cases c
    WHERE c.id=target AND c.scope=s AND c.owner_id=actor),
  'work',coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.created_at,w.id)
    FROM calibugan_portal.office_work w WHERE w.scope=s AND w.owner_id=actor AND w.case_id=target),'[]'::jsonb),
  'entries',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at,e.id)
    FROM calibugan_portal.office_entries e WHERE e.scope=s AND e.owner_id=actor AND e.case_id=target),'[]'::jsonb),
  'events',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('id',e.id::text) ORDER BY e.created_at,e.id)
    FROM calibugan_portal.office_events e WHERE e.scope=s AND e.owner_id=actor AND e.case_id=target),'[]'::jsonb),
  'files',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',f.id,'scope',f.scope,'owner_id',f.owner_id,'case_id',f.case_id,
    'name',f.name,'mime',f.mime,'bytes',coalesce(octet_length(f.content),f.byte_count),
    'sha256',coalesce(f.content_sha256,encode(sha256(f.content),'hex')),
    'storage',CASE WHEN f.content IS NULL THEN 'chunks' ELSE 'inline' END,
    'created_at',f.created_at) ORDER BY f.created_at,f.id)
    FROM calibugan_portal.office_files f WHERE f.scope=s AND f.owner_id=actor AND f.case_id=target),'[]'::jsonb),
  'googleRefs',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.created_at,g.id)
    FROM calibugan_portal.office_google_refs g WHERE g.scope=s AND g.owner_id=actor AND g.case_id=target),'[]'::jsonb),
  'releases',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.approved_at,r.id)
    FROM calibugan_portal.releases r WHERE r.scope=s AND r.author_id=actor AND r.case_id=target),'[]'::jsonb),
  'releaseAudit',coalesce((SELECT jsonb_agg(to_jsonb(a)||jsonb_build_object('id',a.id::text) ORDER BY a.happened_at,a.id)
    FROM calibugan_portal.audit_events a JOIN calibugan_portal.releases r ON r.id=a.release_id
    WHERE r.scope=s AND r.author_id=actor AND r.case_id=target),'[]'::jsonb),
  'exclusions',jsonb_build_array('authentication_and_permissions','unfinished_uploads','external_google_file_contents')
 ) INTO result;
 result:=result||jsonb_build_object('counts',jsonb_build_object(
  'cases',1,'work',jsonb_array_length(result->'work'),'entries',jsonb_array_length(result->'entries'),
  'events',jsonb_array_length(result->'events'),'files',jsonb_array_length(result->'files'),
  'googleRefs',jsonb_array_length(result->'googleRefs'),'releases',jsonb_array_length(result->'releases'),
  'releaseAudit',jsonb_array_length(result->'releaseAudit'),'fileBytes',file_bytes));
 IF jsonb_array_length(result->'files')>2048 OR octet_length(result::text)>2097152 THEN
  RAISE EXCEPTION 'Recovery metadata allowance exceeded' USING ERRCODE='PRB01';
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.calibugan_portal_export_matter(s text,target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.export_matter(s,target)
$$;
REVOKE ALL ON FUNCTION calibugan_portal.export_matter(text,uuid),
 public.calibugan_portal_export_matter(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.export_matter(text,uuid),
 public.calibugan_portal_export_matter(text,uuid) TO authenticated;

COMMIT;

