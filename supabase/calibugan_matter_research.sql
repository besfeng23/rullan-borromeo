-- Apply after calibugan_required_authenticator.sql. This collection is private
-- to one practice principal. Assignment and recipient roles grant no access.
BEGIN;
CREATE TABLE IF NOT EXISTS calibugan_portal.research_items (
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
CREATE INDEX IF NOT EXISTS research_active ON calibugan_portal.research_items(scope,owner_id,created_at DESC) WHERE retired_at IS NULL;
CREATE TABLE IF NOT EXISTS calibugan_portal.research_requests (
 request_id uuid PRIMARY KEY, scope text NOT NULL, owner_id uuid NOT NULL, case_id uuid NOT NULL,
 item_id uuid NOT NULL REFERENCES calibugan_portal.research_items(id),
 reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(scope,owner_id,case_id) REFERENCES calibugan_portal.office_cases(scope,owner_id,id)
);
CREATE INDEX IF NOT EXISTS research_budget ON calibugan_portal.research_requests(scope,owner_id,reserved_at DESC);
ALTER TABLE calibugan_portal.research_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.research_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.research_items,calibugan_portal.research_requests FROM PUBLIC,anon,authenticated;

-- Direct calls to the authenticated RPC must meet the same evidence check.
-- Pin the UTF-8 text after parseOfficial's reviewed normalization, per section.
-- Full sections are transient inputs, never inserted into the research tables.
CREATE OR REPLACE FUNCTION calibugan_portal.research_check_text(
 p_kind text,p_title text,p_url text,p_locator text,p_body text,p_section text
) RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE section_no text; expected_title text; edition_suffix text; expected_hash text;
BEGIN
 section_no:=substring(p_locator FROM '^Philippines · sec[.] ([0-9]{1,2}) · edition ');
 IF p_url='https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/11/99055' THEN
   expected_title:='Rule 13-A · A.M. No. 19-10-20-SC';
   edition_suffix:=' · edition 2024-11-26 · text 3d246a902ec2bf9baea910f8820bfa6eba5ac69e58159792065a7b5762a03bbe';
   expected_hash:=CASE section_no
     WHEN '1' THEN '2520a9785d20ee29f6a46c419c5be523098698006a177cb1650bb1fae735ec35'
     WHEN '2' THEN 'bf421fc4e35305c0d9e5a2d5f809a27cc16dbc9bf498ea82d597afd0f2d4ea69'
     WHEN '3' THEN '71992c2bfca6e66db4fdbea62d5e78103b7fb4510bcbcc7824147ff104e85094'
     WHEN '4' THEN '1f2b9db8204e5be745f536795d34ed02468912beaf597c68b075c10eb0490c35'
     WHEN '5' THEN '0432bbf45c0273be6d58f015f9e56224f3ad876f2e8cc404ba44504d29a256cc'
     WHEN '6' THEN '297dcce4e41882ed0e6866aeeb37e03e2b09a0f8a63c25cbee1aa443855111ba'
     WHEN '7' THEN '3f1b9906ed74a29a8168efa0eb6d6b432f54086d81f8197b21b7281de19de77e'
     WHEN '8' THEN '566d8658b3e01da63e8a1fb4cfc6edde0938021d26ffd415e30de2f4499a61b8'
     WHEN '9' THEN '3675058099305a4bc43bc51c5b288d8c2e248879419a0fd8fd13fbdcfb9a7fbd'
     WHEN '10' THEN '05136893e2f7379ddc875806b5e5b15898fcee060e9cd3217167221661edf004'
     WHEN '11' THEN '503a8c60b52025096e2d064ba6912bb727d96636c27d3060c70b521d99c7c57c'
     WHEN '12' THEN 'f5e63d65a4014b10c6ffbf60a675f78a669c2f6a2b0170ed318342e462f42e53'
     WHEN '13' THEN '64e951eff85a68670750e2dcd6fb4688de5ea34d673a59c3e15fb164ac722305'
     WHEN '14' THEN '775e9efdd68d6472445a86a6efa6499f7528a1b54bff00424c04a7462d951914'
     WHEN '15' THEN '5effdbb4a37b567321b235dce6d512ed953c089e4041282077574b40b15a268d'
     ELSE NULL END;
 ELSIF p_url='https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/2/3888' THEN
   expected_title:='Republic Act No. 8792 · Electronic Commerce Act';
   edition_suffix:=' · edition 2000-06-14 · text 8799173ee3f68c54a11a65fa7868a055264b0082a9e6df61691a91f3bc0f198c';
   expected_hash:=CASE section_no
     WHEN '6' THEN '1366ec65efea778b297dbea18087ee9b3a4a2989a91f891fd044a51c730dd33c'
     WHEN '7' THEN '9c6ada9e3322a9e0b1e549b61f5fb31958af5a9c9b2c75268c7789739c8b04d2'
     WHEN '8' THEN 'ba80e7b63937697336c82d9be8c770cc6c3b78f4698bcceddb00cdaada5332d9'
     WHEN '9' THEN 'e4bcb04dcc37491017d4638a5113fedbaa01470faa9e1648da70b3b79a4f7902'
     WHEN '10' THEN '07444a4bcc938dea3573c01e1b9bf816293cd2662963c52fdce8c721e94ffa0b'
     WHEN '11' THEN '13614b8aa9f771589f58ab74e9e52ce9c39e7a39ce62f8bf99568aba8474ba58'
     WHEN '12' THEN 'b75adecbcddfc7630f216470ae6b474b888d80375af8cab6a1822b4750245158'
     WHEN '13' THEN 'e1adfc483fdd716abfa0bc83dd377b7e6f3661606593c9b29e11379b9dafd586'
     WHEN '14' THEN '1671b3c6c6a30bbb84de2731f060ffb8479533f83325b5e77427ac2881795788'
     WHEN '15' THEN 'f84c88861b634e48ff6a875934ad3bd41be0ee6066d67737de15d3b3a094d0b6'
     ELSE NULL END;
 ELSIF coalesce(p_locator,'') NOT LIKE 'Philippines · sec.%' AND p_section IS NULL THEN
   RETURN; -- A manually recorded entry or a firm template.
 END IF;
 IF expected_hash IS NULL OR p_kind IS DISTINCT FROM 'authority'
   OR p_title IS DISTINCT FROM expected_title
   OR p_locator IS DISTINCT FROM ('Philippines · sec. '||section_no||edition_suffix)
   OR coalesce(octet_length(p_section),0) NOT BETWEEN 16 AND 16384
   OR coalesce(length(p_body),0) NOT BETWEEN 16 AND 1200
   OR encode(sha256(convert_to(p_section,'UTF8')),'hex') IS DISTINCT FROM expected_hash
   OR coalesce(strpos(p_section,p_body),0)=0 THEN
   RAISE EXCEPTION 'Official quotation or section does not match' USING ERRCODE='22023';
 END IF;
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.research_check_text(text,text,text,text,text,text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION calibugan_portal.research(s text, op text, b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE
 actor uuid:=auth.uid(); matter uuid; item uuid; ref_id uuid;
 src calibugan_portal.research_items%ROWTYPE; entry_body text; appendix text:='';
 seen text[]:='{}'; template_count int:=0; out_value jsonb;
 ord jsonb; orders jsonb:='[]'::jsonb; source_key text; existing boolean;
 link_notes jsonb; matched_notes int:=0; draft_parent uuid; state_now jsonb;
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
         AND NOT EXISTS (SELECT 1 FROM calibugan_portal.matter_changes newer
           WHERE newer.supersedes=e.id AND newer.scope=e.scope AND newer.owner_id=e.owner_id
             AND newer.case_id=e.case_id AND newer.status IN ('accepted','corrected'))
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
   PERFORM calibugan_portal.research_check_text(b->>'kind',b->>'title',b->>'url',b->>'locator',b->>'body',b->>'sectionText');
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
   link_notes:=coalesce(b->'support','{}'::jsonb);
   IF jsonb_typeof(link_notes) IS DISTINCT FROM 'object' OR
      jsonb_typeof(b->'sources') IS DISTINCT FROM 'array' OR jsonb_array_length(b->'sources') NOT BETWEEN 0 AND 6
      OR (jsonb_array_length(b->'sources')=0 AND b->>'frame' IS NULL AND b->>'parent' IS NULL)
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
     PERFORM calibugan_portal.research_check_text(src.kind,src.title,src.url,src.locator,src.body,b->'sectionTexts'->>source_key);
     IF src.kind='template' THEN template_count:=template_count+1; END IF;
     IF link_notes ? source_key THEN
       IF src.kind<>'authority' OR jsonb_typeof(link_notes->source_key) IS DISTINCT FROM 'string'
          OR length(btrim(link_notes->>source_key)) NOT BETWEEN 1 AND 380 OR (link_notes->>source_key) ~ '[[:cntrl:]]'
          THEN RAISE EXCEPTION 'Check authority proposition' USING ERRCODE='22023'; END IF;
       matched_notes:=matched_notes+1;
     END IF;
     appendix:=appendix||E'\n\n['||cardinality(seen)::text||'] '||src.title||' — '||src.locator||
       CASE WHEN src.kind='template' THEN E'\nApproved template' ELSE E'\n“'||src.body||'”' END||
       CASE WHEN src.url='' THEN '' ELSE E'\n'||src.url END||
       CASE WHEN src.kind<>'authority' THEN '' WHEN link_notes ? source_key THEN E'\nCounsel’s stated proposition — '||(link_notes->>source_key)
          ELSE E'\nTopic only. Counsel has not confirmed a proposition.' END||E'\nRecord '||src.id::text;
   END LOOP;
   IF matched_notes<>(SELECT count(*) FROM jsonb_object_keys(link_notes)) THEN
     RAISE EXCEPTION 'Unknown authority proposition' USING ERRCODE='22023'; END IF;
   entry_body:=btrim(b->>'body')||CASE WHEN appendix='' THEN '' ELSE E'\n\nSources and template'||appendix END;
   draft_parent:=(b->>'parent')::uuid;
   IF draft_parent IS NOT NULL THEN
     IF draft_parent=item OR NOT EXISTS (SELECT 1 FROM calibugan_portal.office_entries x WHERE x.id=draft_parent
       AND x.scope=s AND x.owner_id=actor AND x.case_id=matter AND x.kind='draft') THEN
       RAISE EXCEPTION 'Prior draft unavailable' USING ERRCODE='40001'; END IF;
     entry_body:=entry_body||E'\n\nRevision of draft '||draft_parent::text;
   END IF;
   IF template_count>1 OR length(entry_body)>10000 THEN
     RAISE EXCEPTION 'Check length or template' USING ERRCODE='22023'; END IF;
   SELECT EXISTS(SELECT 1 FROM calibugan_portal.office_entries x WHERE x.id=item
     AND x.scope=s AND x.owner_id=actor AND x.case_id=matter) INTO existing;
   -- A retry after a committed save must still be checked against exact
   -- content by office_change, but its own insertion already changed the frame.
   IF NOT existing AND b ? 'frame' THEN
     state_now:=calibugan_portal.review_frame(s,matter);
     IF (state_now->>'frame') IS DISTINCT FROM b->>'frame' OR (state_now->>'incomplete')::boolean THEN
       RAISE EXCEPTION 'Refresh matter before drafting' USING ERRCODE='40001'; END IF;
   END IF;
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
CREATE OR REPLACE FUNCTION public.calibugan_portal_research(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql
SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.research(s,op,b) $$;
REVOKE ALL ON FUNCTION calibugan_portal.research(text,text,jsonb), public.calibugan_portal_research(text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION calibugan_portal.research(text,text,jsonb), public.calibugan_portal_research(text,text,jsonb) TO authenticated;
COMMIT;
