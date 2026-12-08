BEGIN;
CREATE FUNCTION calibugan_portal.search_cases(s text,term text,exclude uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE q text:=lower(btrim(term));
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF q IS NULL OR length(q) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'Enter at least two characters' USING ERRCODE='22023'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (
 SELECT id,file_ref,title,category,parties,stage FROM calibugan_portal.office_cases
 WHERE scope=s AND owner_id=auth.uid() AND id IS DISTINCT FROM exclude
 AND (position(q in lower(file_ref))>0 OR position(q in lower(title))>0 OR position(q in lower(parties))>0 OR position(q in lower(category))>0)
 ORDER BY updated_at DESC,id LIMIT 50)x),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.search_cases(text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.search_cases(text,text,uuid) TO authenticated;
CREATE FUNCTION public.calibugan_portal_search(s text,term text,exclude uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.search_cases(s,term,exclude) $$;
REVOKE ALL ON FUNCTION public.calibugan_portal_search(text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.calibugan_portal_search(text,text,uuid) TO authenticated;
COMMIT;