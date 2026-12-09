-- Apply after calibugan_required_authenticator.sql. This collection is private
-- to one practice principal. Assignment and recipient roles grant no access.
BEGIN;
CREATE TABLE calibugan_portal.research_items (
 id uuid PRIMARY KEY,
 scope text NOT NULL, owner_id uuid NOT NULL, origin_case uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('matter','authority','template')),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 160 AND title !~ '[[:cntrl:]]'),
 locator text NOT NULL CHECK(length(btrim(locator)) BETWEEN 1 AND 180 AND locator !~ '[[:cntrl:]]'),
 url text NOT NULL DEFAULT '',
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 4000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), retired_at timestamptz,
 CHECK (kind='template' OR length(body)<=1200),
 CHECK ((kind='authority' AND length(url)<=600 AND url ~ '^https://(elibrary[.]judiciary[.]gov[.]ph|sc[.]judiciary[.]gov[.]ph|www[.]officialgazette[.]gov[.]ph)/[A-Za-z0-9_./%~-]+$')
   OR (kind<>'authority' AND url='')),
 FOREIGN KEY(scope,owner_id,origin_case) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE INDEX research_active ON calibugan_portal.research_items(scope,owner_id,created_at DESC) WHERE retired_at IS NULL;
CREATE TABLE calibugan_portal.research_requests (
 request_id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 item_id uuid NOT NULL REFERENCES calibugan_portal.research_items(id),
 reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE INDEX research_budget ON calibugan_portal.research_requests(scope,owner_id,reserved_at DESC);
ALTER TABLE calibugan_portal.research_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.research_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.research_items,calibugan_portal.research_requests FROM PUBLIC,anon,authenticated;

CREATE FUNCTION calibugan_portal.research(s text, op text, b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE
 actor uuid:=auth.uid(); matter uuid; item uuid; ref_id uuid;
 src calibugan_portal.research_items%ROWTYPE; entry_body text; appendix text:='';
 seen text[]:='{}'; template_count int:=0; out_value jsonb;
 ord jsonb; orders jsonb:='[]'::jsonb; source_key text; existing boolean;
BEGIN
 IF NOT calibugan_portal.can_author(s) OR jsonb_typeof(b) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'Research access denied' USING ERRCODE='42501';
 END IF;
 matter:=(b->>'caseId')::uuid;
 PERFORM 1 FROM calibugan_portal.office_cases c
   WHERE c.scope=s AND c.owner_id=actor AND c.id=matter AND c.stage='engaged' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
 -- Serialize retire/use and the per-owner library and disclosure budgets across matters.
 PERFORM pg_advisory_xact_lock(hashtextextended('research/'||s||'/'||actor::text,0));
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Research access denied' USING ERRCODE='42501'; END IF;

 -- Never import raw documents or pending proposals. Recheck the same owner,
 -- file fingerprint and document gate on both list and cited-draft save.
 IF op IN ('list','draft') AND to_regclass('calibugan_portal.matter_changes') IS NOT NULL THEN
   SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q."createdAt" DESC,q.id),'[]'::jsonb)
     INTO orders FROM (
       SELECT 'order:'||e.id::text AS id, 'order'::text AS kind, f.name AS title, e.locator,
              ''::text AS url, e.passage AS body, e.decided_at AS "createdAt"
       FROM calibugan_portal.matter_changes e JOIN calibugan_portal.office_files f
         ON e.file_id=f.id AND e.case_id=f.case_id AND e.scope=f.scope AND e.owner_id=f.owner_id
       WHERE e.scope=s AND e.owner_id=actor AND e.case_id=matter AND e.status IN ('corrected','accepted')
         AND e.file_hash=coalesce(f.content_sha256,encode(sha256(f.content),'hex'))
         AND calibugan_portal.document_available(f.id)
       ORDER BY e.decided_at DESC,e.id LIMIT 12
     ) q;
 END IF;
 IF op='list' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'title',r.title,'locator',r.locator,
     'url',r.url,'body',r.body,'createdAt',r.created_at) ORDER BY r.created_at DESC,r.id),'[]'::jsonb)
   INTO out_value FROM calibugan_portal.research_items r
     WHERE r.scope=s AND r.owner_id=actor AND r.retired_at IS NULL AND (r.kind<>'matter' OR r.origin_case=matter);
   RETURN jsonb_build_object('items',orders||out_value);
 END IF;
 IF b->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN
   RAISE EXCEPTION 'Explicit confirmation required' USING ERRCODE='42501';
 END IF;
 item:=(b->>'id')::uuid;
 IF item IS NULL THEN RAISE EXCEPTION 'Request identity required' USING ERRCODE='22023'; END IF;
 IF op='add' THEN
   SELECT * INTO src FROM calibugan_portal.research_items r WHERE r.id=item;
   IF FOUND THEN
     IF src.scope IS DISTINCT FROM s OR src.owner_id IS DISTINCT FROM actor OR src.origin_case IS DISTINCT FROM matter
        OR src.kind IS DISTINCT FROM b->>'kind' OR src.title IS DISTINCT FROM b->>'title'
        OR src.body IS DISTINCT FROM b->>'body' OR src.url IS DISTINCT FROM coalesce(b->>'url','')
        OR src.locator IS DISTINCT FROM b->>'locator' OR src.retired_at IS NOT NULL THEN
       RAISE EXCEPTION 'Research request changed' USING ERRCODE='23505'; END IF;
     RETURN jsonb_build_object('id',item);
   END IF;
   IF (SELECT count(*) FROM calibugan_portal.research_items r WHERE r.scope=s AND r.owner_id=actor
         AND r.retired_at IS NULL AND (CASE WHEN b->>'kind'='matter'
         THEN r.kind='matter' AND r.origin_case=matter ELSE r.kind<>'matter' END))>=64 THEN
     RAISE EXCEPTION 'Collection full' USING ERRCODE='22023'; END IF;
   INSERT INTO calibugan_portal.research_items(id,scope,owner_id,origin_case,kind,title,locator,url,body)
     VALUES(item,s,actor,matter,b->>'kind',b->>'title',b->>'locator',coalesce(b->>'url',''),b->>'body');
   INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason)
     VALUES(s,actor,matter,'research.approved',(b->>'kind')||' / '||item::text);
   RETURN jsonb_build_object('id',item);
 END IF;
 IF op='draft' THEN
   IF jsonb_typeof(b->'sources') IS DISTINCT FROM 'array' OR jsonb_array_length(b->'sources') NOT BETWEEN 1 AND 6
      OR coalesce(length(btrim(b->>'body')),0) NOT BETWEEN 1 AND 10000 THEN
       RAISE EXCEPTION 'Draft or citations incomplete' USING ERRCODE='22023'; END IF;
   FOR source_key IN SELECT value FROM jsonb_array_elements_text(b->'sources') LOOP
     IF source_key=ANY(seen) THEN RAISE EXCEPTION 'Duplicate source' USING ERRCODE='40001'; END IF;
     seen:=array_append(seen,source_key);
     IF left(source_key,6)='order:' THEN
       SELECT x INTO ord FROM jsonb_array_elements(orders) x WHERE x->>'id'=source_key;
       IF NOT FOUND THEN RAISE EXCEPTION 'Reviewed order unavailable' USING ERRCODE='40001'; END IF;
       appendix:=appendix||E'\n\n['||cardinality(seen)::text||'] '||(ord->>'title')||' — '||(ord->>'locator')||
         E'\n“'||(ord->>'body')||'”'||E'\nRecord '||source_key;
       CONTINUE;
     END IF;
     ref_id:=source_key::uuid;
     IF source_key IS DISTINCT FROM ref_id::text THEN RAISE EXCEPTION 'Invalid source' USING ERRCODE='22023'; END IF;
     SELECT * INTO src FROM calibugan_portal.research_items r
       WHERE r.scope=s AND r.owner_id=actor AND r.id=ref_id AND r.retired_at IS NULL
         AND (r.kind<>'matter' OR r.origin_case=matter);
     IF NOT FOUND THEN RAISE EXCEPTION 'Reference unavailable' USING ERRCODE='40001'; END IF;
     IF src.kind='template' THEN template_count:=template_count+1; END IF;
     appendix:=appendix||E'\n\n['||cardinality(seen)::text||'] '||src.title||' — '||src.locator||
       CASE WHEN src.kind='template' THEN E'\nApproved template' ELSE E'\n“'||src.body||'”' END||
       CASE WHEN src.url='' THEN '' ELSE E'\n'||src.url END||E'\nRecord '||src.id::text;
   END LOOP;
   entry_body:=btrim(b->>'body')||E'\n\nSources and template'||appendix;
   IF template_count>1 OR length(entry_body)>10000 THEN
     RAISE EXCEPTION 'Check length or template' USING ERRCODE='22023'; END IF;
   SELECT EXISTS(SELECT 1 FROM calibugan_portal.office_entries x WHERE x.id=item
     AND x.scope=s AND x.owner_id=actor AND x.case_id=matter) INTO existing;
   out_value:=calibugan_portal.office_change(s,'entry.add',jsonb_build_object('caseId',matter,'id',item,
     'kind','draft','title',b->>'title','body',entry_body));
   -- A reviewed-order citation is an explicit dependency. Insert it in the
   -- same transaction, without undoing a later manual unlink on exact retry.
   IF NOT existing AND jsonb_array_length(orders)>0 THEN
     INSERT INTO calibugan_portal.matter_links(scope,owner_id,case_id,work_id,kind,target)
       SELECT s,actor,matter,e.work_id,'draft',item FROM calibugan_portal.matter_changes e
       JOIN calibugan_portal.office_work w ON w.id=e.work_id AND w.scope=s AND w.case_id=matter
         AND w.owner_id=actor AND w.kind<>'task'
       WHERE e.scope=s AND e.owner_id=actor AND e.case_id=matter AND e.status IN ('accepted','corrected')
         AND ('order:'||e.id::text)=ANY(seen) ON CONFLICT DO NOTHING;
   END IF;
   RETURN out_value;
 END IF;
 SELECT * INTO src FROM calibugan_portal.research_items r
   WHERE r.scope=s AND r.owner_id=actor AND r.id=item AND (r.kind<>'matter' OR r.origin_case=matter);
 IF NOT FOUND THEN RAISE EXCEPTION 'Reference unavailable' USING ERRCODE='42501'; END IF;
 IF op='retire' THEN
   IF src.retired_at IS NULL THEN
     UPDATE calibugan_portal.research_items SET retired_at=clock_timestamp() WHERE id=item;
     INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event,reason)
       VALUES(s,actor,matter,'research.retired',item::text);
   END IF;
   RETURN jsonb_build_object('id',item);
 END IF;
 IF op='reserve' AND src.kind='authority' AND src.retired_at IS NULL THEN
   IF (SELECT count(*) FROM calibugan_portal.research_requests r WHERE r.scope=s AND r.owner_id=actor
     AND r.reserved_at>clock_timestamp()-interval '1 hour')>=6 THEN
     RAISE EXCEPTION 'Review request allowance reached' USING ERRCODE='22023'; END IF;
   INSERT INTO calibugan_portal.research_requests(request_id,scope,owner_id,case_id,item_id)
     VALUES((b->>'requestId')::uuid,s,actor,matter,item);
   RETURN jsonb_build_object('id',src.id,'kind',src.kind,'body',src.body);
 END IF;
 RAISE EXCEPTION 'Research action denied' USING ERRCODE='42501';
END $$;
CREATE FUNCTION public.calibugan_portal_research(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql
SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.research(s,op,b) $$;
REVOKE ALL ON FUNCTION calibugan_portal.research(text,text,jsonb), public.calibugan_portal_research(text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.research(text,text,jsonb), public.calibugan_portal_research(text,text,jsonb) TO authenticated;
COMMIT;
