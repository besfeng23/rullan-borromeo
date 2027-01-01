BEGIN;
-- Keep complete, inspectable historical answer revisions. Never delete or
-- modify the original response and evidence tables or existing submissions.
CREATE TABLE calibugan_portal.discovery_answer_versions (
 invite_id uuid NOT NULL REFERENCES calibugan_portal.discovery_invites(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK (revision>=0),
 respondent_name text NOT NULL DEFAULT '',
 answers jsonb NOT NULL CHECK(jsonb_typeof(answers)='object'),
 saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(invite_id,revision)
);
ALTER TABLE calibugan_portal.discovery_answer_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.discovery_answer_versions FROM PUBLIC,anon,authenticated;
-- Retain historical data from any draft saved before this migration.
INSERT INTO calibugan_portal.discovery_answer_versions(invite_id,revision,respondent_name,answers,saved_at)
SELECT invite_id,revision,respondent_name,answers,updated_at
FROM calibugan_portal.discovery_answers
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.calibugan_discovery_public(op text, token text, payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE inv calibugan_portal.discovery_invites%ROWTYPE;
  m calibugan_portal.discovery_media%ROWTYPE;
  rid uuid; slot int; idx int; sz integer; file_name text; file_mime text; hash text;
  part_text text; decoded bytea; complete_hash text; first_part bytea; parts_count int; bytes_count bigint;
  response jsonb; entry record; answer_key text; answer_value jsonb; nm text;
  actual_revision integer; expected_revision integer; next_revision integer;
  prior_name text; prior_answers jsonb; row_exists boolean; same_content boolean;
BEGIN
 IF payload IS NULL OR jsonb_typeof(payload)<>'object' THEN
   RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023';
 END IF;
 IF op='open' THEN
   inv:=calibugan_portal.discovery_find(token,false);
   RETURN jsonb_build_object('label',inv.label,'expiresAt',inv.expires_at,
    'submitted',inv.submitted_at IS NOT NULL,
    'name',coalesce((SELECT respondent_name FROM calibugan_portal.discovery_answers WHERE invite_id=inv.id),''),
    'revision',coalesce((SELECT revision FROM calibugan_portal.discovery_answers WHERE invite_id=inv.id),0),
    'answers',coalesce((SELECT answers FROM calibugan_portal.discovery_answers WHERE invite_id=inv.id),'{}'::jsonb),
    'files',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'question',f.question,'name',f.name,
      'mime',f.mime,'size',f.expected_bytes,'state',f.state) ORDER BY f.created_at) FROM calibugan_portal.discovery_media f
      WHERE f.invite_id=inv.id AND f.state<>'removed'),'[]'::jsonb));
 ELSIF op='save' OR op='submit' THEN
   -- discovery_find locks this invitation for the entire transaction.
   -- One serialized compare-and-save prevents stale tabs and delayed requests
   -- from silently overwriting previously saved questionnaire answers.
   inv:=calibugan_portal.discovery_find(token,true);
   response:=payload->'answers'; nm:=coalesce(payload->>'name','');
   IF response IS NULL OR jsonb_typeof(response)<>'object' OR length(nm)>120 OR
      nm ~ '[[:cntrl:]]' OR (SELECT count(*) FROM jsonb_object_keys(response))>5 THEN
     RAISE EXCEPTION 'Invalid answers' USING ERRCODE='22023';
   END IF;
   FOR entry IN SELECT key,value FROM jsonb_each(response) LOOP
     answer_key:=entry.key; answer_value:=entry.value;
     IF answer_key NOT IN ('1','2','3','4','5') OR jsonb_typeof(answer_value)<>'string'
        OR length(answer_value#>>'{}')>8000 THEN
       RAISE EXCEPTION 'Invalid answer' USING ERRCODE='22023';
     END IF;
   END LOOP;
   SELECT a.revision,a.respondent_name,a.answers
   INTO actual_revision,prior_name,prior_answers
   FROM calibugan_portal.discovery_answers a WHERE a.invite_id=inv.id;
   row_exists:=FOUND;
   actual_revision:=coalesce(actual_revision,0);
   prior_name:=coalesce(prior_name,'');
   prior_answers:=coalesce(prior_answers,'{}'::jsonb);
   IF jsonb_typeof(payload->'expectedRevision')='number' AND
       (payload->>'expectedRevision') ~ '^(0|[1-9][0-9]{0,8})$' THEN
     expected_revision:=(payload->>'expectedRevision')::integer;
   ELSIF payload ? 'expectedRevision' THEN
     RAISE EXCEPTION 'Invalid revision' USING ERRCODE='22023';
   ELSE
     -- Legacy tabs already open during release do not send expectedRevision.
     -- Keep accepting and versioning their updates so the respondent never
     -- loses work merely because the application was updated mid-answer.
     -- Every changed legacy save has an immutable prior snapshot and audit.
     -- New clients always use optimistic concurrency.
     expected_revision:=actual_revision;
   END IF;
   same_content:=row_exists AND prior_name=nm AND prior_answers=response;
   IF actual_revision<>expected_revision AND NOT (same_content AND op='save') THEN
     RAISE EXCEPTION 'Questionnaire changed; reopen to reconcile' USING ERRCODE='PDI06';
   END IF;
   IF op='submit' THEN
     IF EXISTS(SELECT 1 FROM calibugan_portal.discovery_media
       WHERE invite_id=inv.id AND state='uploading') THEN
       RAISE EXCEPTION 'Finish file uploads first' USING ERRCODE='PDI03';
     END IF;
     IF (SELECT count(*) FROM jsonb_each_text(response) r WHERE length(btrim(r.value))>0)=0
       AND NOT EXISTS(SELECT 1 FROM calibugan_portal.discovery_media
         WHERE invite_id=inv.id AND state='ready') THEN
       RAISE EXCEPTION 'Include at least one answer or recording' USING ERRCODE='22023';
     END IF;
   END IF;
   next_revision:=actual_revision;
   IF NOT same_content THEN
     next_revision:=actual_revision+1;
     IF row_exists THEN
       UPDATE calibugan_portal.discovery_answers SET
         respondent_name=nm,answers=response,revision=next_revision,updated_at=clock_timestamp()
       WHERE invite_id=inv.id;
     ELSE
       INSERT INTO calibugan_portal.discovery_answers(invite_id,respondent_name,answers,revision)
       VALUES(inv.id,nm,response,next_revision);
     END IF;
     -- These entries are never updated or deleted by any application RPC.
     INSERT INTO calibugan_portal.discovery_answer_versions(invite_id,revision,respondent_name,answers)
     VALUES(inv.id,next_revision,nm,response);
     IF NOT payload ? 'expectedRevision' THEN
       INSERT INTO calibugan_portal.discovery_events(invite_id,event,details)
       VALUES(inv.id,'legacy.save',jsonb_build_object('revision',next_revision));
     END IF;
   END IF;
   IF op='submit' THEN
     UPDATE calibugan_portal.discovery_invites
     SET submitted_at=clock_timestamp() WHERE id=inv.id;
     INSERT INTO calibugan_portal.discovery_events(invite_id,event,details)
     VALUES(inv.id,'submitted',jsonb_build_object('revision',next_revision));
   END IF;
   RETURN jsonb_build_object('saved',true,'submitted',op='submit','revision',next_revision);
 ELSIF op='file.begin' THEN
   inv:=calibugan_portal.discovery_find(token,true);
   rid:=(payload->>'id')::uuid; slot:=(payload->>'question')::int;
   sz:=(payload->>'size')::int; file_name:=payload->>'name';
   file_mime:=payload->>'mime'; hash:=payload->>'sha256';
   IF rid IS NULL OR slot NOT BETWEEN 1 AND 5 OR sz NOT BETWEEN 1 AND 10485760 OR
     length(file_name) NOT BETWEEN 1 AND 160 OR file_name ~ '[[:cntrl:]/\\]' OR
     file_mime NOT IN ('image/png','image/jpeg','image/webp','audio/webm','audio/mp4','audio/mpeg','audio/ogg','audio/wav')
     OR hash !~ '^[a-f0-9]{64}$' OR
     (file_mime LIKE 'image/%' AND sz>5242880) THEN
     RAISE EXCEPTION 'File not supported or exceeds size limit' USING ERRCODE='22023';
   END IF;
   SELECT * INTO m FROM calibugan_portal.discovery_media WHERE id=rid;
   IF FOUND THEN
     IF m.invite_id<>inv.id OR m.question<>slot OR m.name<>file_name OR
        m.mime<>file_mime OR m.expected_bytes<>sz OR m.expected_hash<>hash THEN
       RAISE EXCEPTION 'File ID already used' USING ERRCODE='23505';
     END IF;
     RETURN jsonb_build_object('id',rid,'state',m.state);
   END IF;
   IF (SELECT count(*) FROM calibugan_portal.discovery_media WHERE invite_id=inv.id AND state<>'removed')>=12 OR
      (SELECT coalesce(sum(expected_bytes),0) FROM calibugan_portal.discovery_media
         WHERE invite_id=inv.id AND state<>'removed') + sz > 33554432 THEN
     RAISE EXCEPTION 'Attachment limit reached' USING ERRCODE='PDI04';
   END IF;
   INSERT INTO calibugan_portal.discovery_media(id,invite_id,question,name,mime,expected_bytes,expected_hash)
   VALUES(rid,inv.id,slot,file_name,file_mime,sz,hash);
   RETURN jsonb_build_object('id',rid,'state','uploading');
 ELSIF op='file.part' THEN
   inv:=calibugan_portal.discovery_find(token,true);
   rid:=(payload->>'id')::uuid; idx:=(payload->>'index')::int;
   part_text:=payload->>'base64';
   SELECT * INTO m FROM calibugan_portal.discovery_media
   WHERE id=rid AND invite_id=inv.id AND state='uploading' FOR UPDATE;
   IF NOT FOUND OR idx NOT BETWEEN 0 AND 19 OR part_text IS NULL OR
     length(part_text)>699052 OR length(part_text)<4 OR length(part_text)%4<>0 OR
     part_text !~ '^[A-Za-z0-9+/]+={0,2}$' THEN
     RAISE EXCEPTION 'Invalid file part' USING ERRCODE='22023';
   END IF;
   decoded:=decode(part_text,'base64');
   IF replace(encode(decoded,'base64'),E'\n','')<>part_text OR
     octet_length(decoded)<>least(524288,m.expected_bytes-idx*524288) THEN
     RAISE EXCEPTION 'Invalid file part size' USING ERRCODE='22023';
   END IF;
   INSERT INTO calibugan_portal.discovery_media_parts(media_id,part_index,bytes) VALUES(rid,idx,decoded)
   ON CONFLICT(media_id,part_index) DO UPDATE SET bytes=EXCLUDED.bytes
     WHERE calibugan_portal.discovery_media_parts.bytes=EXCLUDED.bytes;
   IF NOT FOUND THEN RAISE EXCEPTION 'File part changed' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('received',true,'index',idx);
 ELSIF op='file.complete' THEN
   inv:=calibugan_portal.discovery_find(token,true);
   rid:=(payload->>'id')::uuid;
   SELECT * INTO m FROM calibugan_portal.discovery_media
   WHERE id=rid AND invite_id=inv.id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
   IF m.state='ready' THEN RETURN jsonb_build_object('complete',true); END IF;
   IF m.state<>'uploading' THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
   SELECT count(*),coalesce(sum(octet_length(bytes)),0),
     encode(sha256(string_agg(bytes,''::bytea ORDER BY part_index)),'hex')
   INTO parts_count,bytes_count,complete_hash
   FROM calibugan_portal.discovery_media_parts WHERE media_id=rid;
   SELECT bytes INTO first_part FROM calibugan_portal.discovery_media_parts
     WHERE media_id=rid AND part_index=0;
   IF parts_count<>(m.expected_bytes+524287)/524288 OR bytes_count<>m.expected_bytes OR
     complete_hash<>m.expected_hash OR NOT coalesce(
      (m.mime='image/png' AND substring(first_part from 1 for 8)=decode('89504e470d0a1a0a','hex')) OR
      (m.mime='image/jpeg' AND substring(first_part from 1 for 3)=decode('ffd8ff','hex')) OR
      (m.mime='image/webp' AND substring(first_part from 1 for 4)='RIFF'::bytea AND substring(first_part from 9 for 4)='WEBP'::bytea) OR
      (m.mime='audio/webm' AND substring(first_part from 1 for 4)=decode('1a45dfa3','hex')) OR
      (m.mime='audio/mp4' AND substring(first_part from 5 for 4)='ftyp'::bytea) OR
      (m.mime='audio/mpeg' AND (substring(first_part from 1 for 3)='ID3'::bytea OR
        (get_byte(first_part,0)=255 AND (get_byte(first_part,1)&224)=224))) OR
      (m.mime='audio/ogg' AND substring(first_part from 1 for 4)='OggS'::bytea) OR
      (m.mime='audio/wav' AND substring(first_part from 1 for 4)='RIFF'::bytea AND substring(first_part from 9 for 4)='WAVE'::bytea)
     ,false) THEN
     RAISE EXCEPTION 'Attachment integrity mismatch' USING ERRCODE='PDI05';
   END IF;
   UPDATE calibugan_portal.discovery_media SET state='ready',completed_at=clock_timestamp() WHERE id=rid;
   INSERT INTO calibugan_portal.discovery_events(invite_id,event,details)
   VALUES(inv.id,'file.ready',jsonb_build_object('file',rid,'question',m.question,'sha256',complete_hash));
   RETURN jsonb_build_object('complete',true,'sha256',complete_hash);
 ELSIF op='file.remove' THEN
   inv:=calibugan_portal.discovery_find(token,true);
   rid:=(payload->>'id')::uuid;
   PERFORM 1 FROM calibugan_portal.discovery_media WHERE id=rid AND invite_id=inv.id AND state<>'removed' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
   DELETE FROM calibugan_portal.discovery_media_parts WHERE media_id=rid;
   UPDATE calibugan_portal.discovery_media SET state='removed' WHERE id=rid;
   INSERT INTO calibugan_portal.discovery_events(invite_id,event,details)
     VALUES(inv.id,'file.removed',jsonb_build_object('file',rid));
   RETURN jsonb_build_object('removed',true);
 END IF;
 RAISE EXCEPTION 'Unknown operation' USING ERRCODE='22023';
END $$;

CREATE OR REPLACE FUNCTION public.calibugan_discovery_admin(s text, op text, payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE token text; inv calibugan_portal.discovery_invites%ROWTYPE;
  rid uuid; media_id uuid; idx int; original bytea;
BEGIN
 IF s<>'live' OR NOT calibugan_portal.can_author(s) OR
     payload IS NULL OR jsonb_typeof(payload)<>'object' THEN
   RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
 END IF;
 IF op='invite' THEN
   IF length(coalesce(payload->>'label','')) NOT BETWEEN 1 AND 120 THEN
     RAISE EXCEPTION 'Enter respondent label' USING ERRCODE='22023';
   END IF;
   token:=translate(trim(trailing '=' FROM encode(extensions.gen_random_bytes(32),'base64')),'+/','-_');
   INSERT INTO calibugan_portal.discovery_invites(owner_id,created_by,label,token_hash,expires_at)
   VALUES(auth.uid(),auth.uid(),payload->>'label',
     encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp()+interval '30 days')
   RETURNING * INTO inv;
   INSERT INTO calibugan_portal.discovery_events(invite_id,actor_id,event)
     VALUES(inv.id,auth.uid(),'invite.created');
   RETURN jsonb_build_object('id',inv.id,'token',token,'expiresAt',inv.expires_at);
 ELSIF op='list' THEN
   RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
     'id',i.id,'label',i.label,'createdAt',i.created_at,'expiresAt',i.expires_at,
     'revoked',i.revoked_at IS NOT NULL,'submittedAt',i.submitted_at,
     'name',coalesce(a.respondent_name,''),'answers',coalesce(a.answers,'{}'::jsonb),
     'updatedAt',a.updated_at,
     'files',coalesce((SELECT jsonb_agg(jsonb_build_object(
       'id',m.id,'question',m.question,'name',m.name,'mime',m.mime,
       'size',m.expected_bytes,'sha256',m.expected_hash,
       'parts',(m.expected_bytes+524287)/524288) ORDER BY m.created_at)
       FROM calibugan_portal.discovery_media m WHERE m.invite_id=i.id AND m.state='ready'),'[]'::jsonb)
     ) ORDER BY i.created_at DESC)
    FROM calibugan_portal.discovery_invites i
    LEFT JOIN calibugan_portal.discovery_answers a ON a.invite_id=i.id
    WHERE i.owner_id=auth.uid() AND i.scope='live'),'[]'::jsonb);
 ELSIF op='history' THEN
   rid:=(payload->>'id')::uuid;
   PERFORM 1 FROM calibugan_portal.discovery_invites
   WHERE id=rid AND scope='live' AND owner_id=auth.uid();
   IF NOT FOUND THEN RAISE EXCEPTION 'Record unavailable' USING ERRCODE='42501'; END IF;
   RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
       'revision',v.revision,'savedAt',v.saved_at,'name',v.respondent_name,
       'answers',v.answers) ORDER BY v.revision DESC)
     FROM (SELECT revision,saved_at,respondent_name,answers
           FROM calibugan_portal.discovery_answer_versions
           WHERE invite_id=rid ORDER BY revision DESC LIMIT 50) v),'[]'::jsonb);
 ELSIF op='revoke' THEN
   rid:=(payload->>'id')::uuid;
   UPDATE calibugan_portal.discovery_invites SET revoked_at=clock_timestamp()
   WHERE id=rid AND owner_id=auth.uid() AND scope='live' AND revoked_at IS NULL
   RETURNING * INTO inv;
   IF NOT FOUND THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
   INSERT INTO calibugan_portal.discovery_events(invite_id,actor_id,event)
   VALUES(inv.id,auth.uid(),'invite.revoked');
   RETURN jsonb_build_object('revoked',true);
 ELSIF op='file.part' THEN
   media_id:=(payload->>'id')::uuid; idx:=(payload->>'index')::int;
   IF idx NOT BETWEEN 0 AND 19 THEN RAISE EXCEPTION 'Invalid part' USING ERRCODE='22023'; END IF;
   SELECT p.bytes INTO original FROM calibugan_portal.discovery_media_parts p
     JOIN calibugan_portal.discovery_media m ON m.id=p.media_id
     JOIN calibugan_portal.discovery_invites i ON i.id=m.invite_id
     WHERE p.media_id=media_id AND p.part_index=idx AND m.state='ready'
       AND i.owner_id=auth.uid() AND i.scope='live';
   IF NOT FOUND THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
   RETURN jsonb_build_object('base64',replace(encode(original,'base64'),E'\n',''));
 END IF;
 RAISE EXCEPTION 'Unknown operation' USING ERRCODE='22023';
END $$;

-- Do not permit anonymous table access: only token-scoped RPC can write.
REVOKE ALL ON FUNCTION public.calibugan_discovery_public(text,text,jsonb)
FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.calibugan_discovery_public(text,text,jsonb)
TO anon,authenticated;
REVOKE ALL ON FUNCTION public.calibugan_discovery_admin(text,text,jsonb)
FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.calibugan_discovery_admin(text,text,jsonb) TO authenticated;
COMMIT;
