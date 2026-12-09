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
 ELSIF p_url='https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/11/98802' THEN
   expected_title:='Rule 13-A amendment · A.M. No. 25-01-13-SC';
   edition_suffix:=' · edition 2025-02-04 · text eda208263906d5e62c31104ff95101e3fc350d660c8ab0323065fd43daf7522f';
   expected_hash:=CASE section_no
     WHEN '1' THEN '03d6d8fd244d041ebc69978180674f8252cf6169050413c76f7c314025f2cb83'
     ELSE NULL END;
 ELSIF p_url='https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/11/99262' THEN
   expected_title:='Supreme Court electronic filing transition · A.M. No. 25-05-16-SC';
   edition_suffix:=' · edition 2025-07-01 · text b56a7eb91d72b8255f7f956f7f9d71f5abb37b4857ed8bbfd864b9865300065f';
   expected_hash:=CASE section_no
     WHEN '1' THEN 'fb58d7d1223fad58132c25dbb1efeba56414c65806fe5d1b8a326c781a55f0f1'
     WHEN '2' THEN '0ff170dec785b7f4a286e60e285684e8422faf0a7f37e9342dd32170ae6a33e3'
     WHEN '3' THEN '4861749f46032d0f925abe2bb257e0630929355926aa3dc4c39120ec9d77c2be'
     WHEN '4' THEN '159767dd8044599c2c2c9d347da3cc060ed2050fe3151ac5f3438d7217611a59'
     WHEN '5' THEN '4f8b8eeec45f0d278eff5d3f24f2564df3f2fa18eadc2fd1c6e7b2b026990c27'
     WHEN '6' THEN '90837595fef8b92244602d36a1e7fa976a8c7dc44e983e16cfa10da1d45a4ede'
     WHEN '7' THEN '0c156d8cdc080431fd7c1c0a03c24d1442df72308f46000a5bacb5bfcfa7f2fc'
     WHEN '8' THEN '08242e3cea8d9b6c18829959579ad3b480cc7733fa267fb105bef9589bdc13f7'
     ELSE NULL END;
 ELSIF p_url='https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/11/101170' THEN
   expected_title:='Videoconferencing guidelines · A.M. No. 24-11-02-SC';
   edition_suffix:=' · edition 2025-11-04 · text 4b1c2aad1695c4ac2a91b162cde904cd58858a56c4fbd2eedd49372e04a5d946';
   expected_hash:=CASE section_no
     WHEN '1' THEN '3f6122ee80a7bf0e5920b35e5792cf0e81bd2af1f743aa990943a0daf4c09d8f'
     WHEN '2' THEN '59db75e82c9570a0dc827f60e0a3f6ba80e6dc22aca1c3904de8f1a34183d110'
     WHEN '3' THEN '77b9c14267ada9b5627e2e660295e477836966fbc8dcad391b8031483ecf820f'
     WHEN '4' THEN 'b0c85dd705fad9e88648b9d98ca38d51a14a5fa4e521942e57695fb6d5368bb4'
     WHEN '5' THEN 'b3e58a0986f49419755f97ffe4f19e370ae7ef30574f579434034a10cba7d175'
     WHEN '6' THEN 'f16cac3fd4fe245d4e126417c57ac3971c88ba681f2215bc2cf299029c71c8e3'
     WHEN '7' THEN '925bd92a051a3f868eaf90c1cb45b2af912b85022b72123a1e9679c024fe2b4e'
     WHEN '8' THEN '16872cd99a2377e9294050cad19a5ea897ed08356fc2ba4bf21f9a7d3aa5e9b4'
     WHEN '9' THEN '74f35b809e7b18bc0a8716fa93c803f212e533240b58240f0ec028ec8cee4e29'
     WHEN '10' THEN '85250737269e63b83e96b0a6838c26e99b82cf88a44de1fd96aacac0f589c9da'
     WHEN '11' THEN '7b71214a261d2c5167a3375c789e333a4c244e1d764a82528a6a04e2a2d575b6'
     WHEN '12' THEN '35c78f1916a5692c49fbff350dbee2d12047c07dfea332d320d1ba5b1a46a381'
     WHEN '13' THEN '1bee289761164f133acc809dff105430ae955f5fd18ecace9e8bce7c06be02c5'
     WHEN '14' THEN '021b54665f699fe5ba2b49ae69a503d2494277ad047aa43126d0402dab7762d5'
     WHEN '15' THEN 'c77e1b9d1a3fe695485a3cbf27101b57a5b4ba32026a1ac908539e0455422346'
     WHEN '16' THEN 'ef6351b918152ba40e6b4d216a59daaaaaa052d8d3d52234260fb74735a111ed'
     WHEN '17' THEN '6e9432dfb7a3d0b562e75103924c61d469c148dec5eec9aa1dada83c6760edad'
     WHEN '18' THEN '798cf0c6493e72bb6917ac985d79b5dd093c848245384deda5200ca59040dd3c'
     WHEN '19' THEN 'ba2121653db9e38c442aea301c0297acefa37243894640a292df201703eede84'
     WHEN '20' THEN 'e9fd170a9c435c935e066580781f942e066b652aa25075833e3d27947993f275'
     WHEN '21' THEN '79aa55b155948fdf00f800c32d40b05cee87c3f6afaa7ee6e2ca2884c47bcf16'
     WHEN '22' THEN '8276616dbf3e8a1287833811edbffe2bee43b195c8a7f4f64f14b27e70f16a2d'
     WHEN '23' THEN '1aa4d07173c940423d64b6863389fbea67600174104f4bc46ca34cb8c015f774'
     WHEN '48' THEN 'f912cb2153f7c198fc4dff4de4d43c1f0b141babb26d3025a52c3156f80f7912'
     ELSE NULL END;
 ELSIF p_url='https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/1/69463' THEN
   expected_title:='Electronic Evidence Rule 5 · quoted in G.R. No. 259868, n. 69';
   edition_suffix:=' · edition 2023-11-13 · text 6e532760428f33fc58b043f468f1b3faa93df8c4289babb40fa417e1085fd7c8';
   expected_hash:=CASE section_no
     WHEN '1' THEN '0759378ead5663436cc4e6ae002cd615cc5771cedaf3b3eea82076b87df98801'
     WHEN '2' THEN '1ce9fa10b71f9768ba4e875c3195fe09bad8b5b1853191b6e81473e435819fa8'
     ELSE NULL END;
 ELSIF p_url='https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/1/66372' THEN
   expected_title:='Judicial Affidavit Rule · quoted in G.R. No. 227457';
   edition_suffix:=' · edition 2020-06-22 · text 1a31c7024009deaa83f50c71efeb182c80abf48fc28ccf9a6b7315ed48fb2042';
   expected_hash:=CASE section_no
     WHEN '2' THEN '590c40787c658396842fcd4cc72bb415ccdb5bed057136df05f88ef799c7ef11'
     WHEN '10' THEN '4e9b474426b3b3eea785ad71b9ed83c21816250c28bf515a58618f52b214cf25'
     ELSE NULL END;
 ELSIF coalesce(p_locator,'') NOT LIKE 'Philippines · sec.%' AND p_section IS NULL THEN
   RETURN; -- A manually recorded entry or a firm template.
 END IF;
 IF expected_hash IS NULL OR p_kind IS DISTINCT FROM 'authority'
   OR p_title IS DISTINCT FROM expected_title
   OR regexp_replace(p_locator,' · read [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$','') IS DISTINCT FROM ('Philippines · sec. '||section_no||edition_suffix)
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
        OR (src.locator IS DISTINCT FROM b->>'locator' AND
           (b->>'sectionText' IS NULL OR
            regexp_replace(src.locator,' · read [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$','')
              IS DISTINCT FROM regexp_replace(b->>'locator',' · read [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$','')))
        OR src.retired_at IS NOT NULL THEN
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
   IF b->'requireScan'='true'::jsonb AND s IS DISTINCT FROM 'review' THEN
     RAISE EXCEPTION 'Assisted drafts are restricted to review' USING ERRCODE='42501';
   END IF;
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
       -- The legacy read gate can permit a pre-migration original. A draft
       -- based on assisted retrieval always requires current scanner evidence.
       IF b->'requireScan'='true'::jsonb AND NOT EXISTS (
          SELECT 1 FROM calibugan_portal.matter_changes e
          WHERE e.scope=s AND e.owner_id=actor AND e.case_id=matter AND ('order:'||e.id::text)=source_key
            AND e.status IN ('accepted','corrected') AND calibugan_portal.document_scan_current(e.file_id)
       ) THEN
          RAISE EXCEPTION 'Current scan required for assisted order citation' USING ERRCODE='40001';
       END IF;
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
