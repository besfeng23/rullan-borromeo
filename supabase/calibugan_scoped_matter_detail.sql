BEGIN;
CREATE FUNCTION calibugan_portal.case_detail(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u uuid:=auth.uid();
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'cases',coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM (SELECT id,recipient_id,file_ref,title,category,parties,summary,stage,conflict_reason,engagement_reason,created_at,updated_at FROM calibugan_portal.office_cases WHERE scope=s AND owner_id=u AND id=target)c),'[]'::jsonb),
 'work',coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.due NULLS LAST,w.created_at DESC) FROM (SELECT id,case_id,kind,label,due,source,state,created_at,updated_at FROM calibugan_portal.office_work WHERE scope=s AND owner_id=u AND case_id=target ORDER BY due NULLS LAST,created_at DESC LIMIT 1000)w),'[]'::jsonb),
 'entries',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC) FROM (SELECT id,case_id,kind,title,body,amount,created_at FROM calibugan_portal.office_entries WHERE scope=s AND owner_id=u AND case_id=target ORDER BY created_at DESC LIMIT 500)e),'[]'::jsonb),
 'recipients',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.display_name)) FROM calibugan_portal.recipients(s) r),'[]'::jsonb),
 'files',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC) FROM (SELECT id,case_id,name,mime,octet_length(content) AS bytes,created_at FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u AND case_id=target ORDER BY created_at DESC LIMIT 500)f),'[]'::jsonb),
 'links',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC) FROM (SELECT id,case_id,title,url,created_at FROM calibugan_portal.office_google_refs WHERE scope=s AND owner_id=u AND case_id=target ORDER BY created_at DESC LIMIT 500)l),'[]'::jsonb),
 'activity',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC) FROM (SELECT case_id,event,reason,created_at FROM calibugan_portal.office_events WHERE scope=s AND owner_id=u AND case_id=target ORDER BY id DESC LIMIT 500)a),'[]'::jsonb),
 'work_count',(SELECT count(*) FROM calibugan_portal.office_work WHERE scope=s AND owner_id=u AND case_id=target),
 'entry_count',(SELECT count(*) FROM calibugan_portal.office_entries WHERE scope=s AND owner_id=u AND case_id=target),
 'file_bytes',(SELECT coalesce(sum(octet_length(content)),0) FROM calibugan_portal.office_files WHERE scope=s AND owner_id=u),
 'file_limit',20971520);
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.case_detail(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.case_detail(text,uuid) TO authenticated;
CREATE FUNCTION public.calibugan_portal_case_detail(s text,target uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.case_detail(s,target) $$;
REVOKE ALL ON FUNCTION public.calibugan_portal_case_detail(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_case_detail(text,uuid) TO authenticated;
COMMIT;