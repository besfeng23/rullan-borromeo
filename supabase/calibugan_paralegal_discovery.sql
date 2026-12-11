BEGIN;

-- Calibugan private, invitation-only paralegal discovery. No existing tables,
-- memberships, documents or client releases are altered.
CREATE TABLE calibugan_portal.discovery_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL DEFAULT 'live' CHECK(scope='live'),
  owner_id uuid NOT NULL,
  created_by uuid NOT NULL,
  label text NOT NULL CHECK(length(label) BETWEEN 1 AND 120),
  token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  submitted_at timestamptz
);
CREATE INDEX discovery_invites_owner_idx ON calibugan_portal.discovery_invites(owner_id, created_at DESC);

CREATE TABLE calibugan_portal.discovery_answers (
  invite_id uuid PRIMARY KEY REFERENCES calibugan_portal.discovery_invites(id) ON DELETE RESTRICT,
  respondent_name text NOT NULL DEFAULT '',
  answers jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(answers)='object'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revision integer NOT NULL DEFAULT 0 CHECK(revision >= 0)
);
CREATE TABLE calibugan_portal.discovery_media (
  id uuid PRIMARY KEY,
  invite_id uuid NOT NULL REFERENCES calibugan_portal.discovery_invites(id) ON DELETE RESTRICT,
  question smallint NOT NULL CHECK(question BETWEEN 1 AND 5),
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 160 AND name !~ '[[:cntrl:]/\\]'),
  mime text NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/webp','audio/webm','audio/mp4','audio/mpeg','audio/ogg','audio/wav')),
  expected_bytes integer NOT NULL CHECK(expected_bytes BETWEEN 1 AND 10485760),
  expected_hash text NOT NULL CHECK(expected_hash ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'uploading' CHECK(state IN ('uploading','ready','removed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);
CREATE INDEX discovery_media_invite_idx ON calibugan_portal.discovery_media(invite_id,created_at);
CREATE TABLE calibugan_portal.discovery_media_parts (
  media_id uuid NOT NULL REFERENCES calibugan_portal.discovery_media(id) ON DELETE CASCADE,
  part_index integer NOT NULL CHECK(part_index BETWEEN 0 AND 19),
  bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 524288),
  PRIMARY KEY(media_id,part_index)
);
CREATE TABLE calibugan_portal.discovery_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invite_id uuid NOT NULL REFERENCES calibugan_portal.discovery_invites(id) ON DELETE RESTRICT,
  actor_id uuid,
  event text NOT NULL CHECK(length(event) BETWEEN 1 AND 50),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX discovery_events_invite_idx ON calibugan_portal.discovery_events(invite_id,id);

ALTER TABLE calibugan_portal.discovery_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.discovery_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.discovery_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.discovery_media_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibugan_portal.discovery_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibugan_portal.discovery_invites,calibugan_portal.discovery_answers,
  calibugan_portal.discovery_media,calibugan_portal.discovery_media_parts,
  calibugan_portal.discovery_events FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE calibugan_portal.discovery_events_id_seq FROM PUBLIC,anon,authenticated;

-- A token is a narrow capability for one questionnaire only. Never store raw tokens.
CREATE FUNCTION calibugan_portal.discovery_find(token text, editing boolean DEFAULT false)
RETURNS calibugan_portal.discovery_invites
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE inv calibugan_portal.discovery_invites%ROWTYPE;
BEGIN
 IF token IS NULL OR token !~ '^[A-Za-z0-9_-]{43}$' THEN
   RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='PDI01';
 END IF;
 SELECT * INTO inv FROM calibugan_portal.discovery_invites
 WHERE token_hash=encode(sha256(convert_to(token,'UTF8')),'hex')
 AND revoked_at IS NULL AND expires_at>clock_timestamp()
 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='PDI01'; END IF;
 IF editing AND inv.submitted_at IS NOT NULL THEN
   RAISE EXCEPTION 'Answers already submitted' USING ERRCODE='PDI02';
 END IF;
 RETURN inv;
END $$;
REVOKE ALL ON FUNCTION calibugan_portal.discovery_find(text,boolean) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.calibugan_discovery_public(op text, token text, payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE inv calibugan_portal.discovery_invites%ROWTYPE;
  m calibugan_portal.discovery_media%ROWTYPE;
  rid uuid; slot int; idx int; sz integer; file_name text; file_mime text; hash text;
  part_text text; decoded bytea; complete_hash text; first_part bytea; parts_count int; bytes_count bigint;
  response jsonb; entry record; answer_key text; answer_value jsonb; nm text;
BEGIN
 IF payload IS NULL OR jsonb_typeof(payload)<>'object' THEN
   RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023';
 END IF;
 IF op='open' THEN
   inv:=calibugan_portal.discovery_find(token,false);
   RETURN jsonb_build_object('label',inv.label,'expiresAt',inv.expires_at,
    'submitted',inv.submitted_at IS NOT NULL,
    'name',coalesce((SELECT respondent_name FROM calibugan_portal.discovery_answers WHERE invite_id=inv.id),''),
    'answers',coalesce((SELECT answers FROM calibugan_portal.discovery_answers WHERE invite_id=inv.id),'{}'::jsonb),
    'files',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'question',f.question,'name',f.name,
      'mime',f.mime,'size',f.expected_bytes,'state',f.state) ORDER BY f.created_at) FROM calibugan_portal.discovery_media f
      WHERE f.invite_id=inv.id AND f.state<>'removed'),'[]'::jsonb));
 ELSIF op='save' OR op='submit' THEN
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
   INSERT INTO calibugan_portal.discovery_answers(invite_id,respondent_name,answers)
   VALUES(inv.id,nm,response)
   ON CONFLICT(invite_id) DO UPDATE SET
     respondent_name=EXCLUDED.respondent_name,
     answers=EXCLUDED.answers,
     revision=calibugan_portal.discovery_answers.revision+1,
     updated_at=clock_timestamp();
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
     UPDATE calibugan_portal.discovery_invites SET submitted_at=clock_timestamp() WHERE id=inv.id;
     INSERT INTO calibugan_portal.discovery_events(invite_id,event) VALUES(inv.id,'submitted');
   END IF;
   RETURN jsonb_build_object('saved',true,'submitted',op='submit');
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

CREATE FUNCTION public.calibugan_discovery_admin(s text, op text, payload jsonb DEFAULT '{}'::jsonb)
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
   token:=translate(trim(trailing '=' FROM encode(gen_random_bytes(32),'base64')),'+/','-_');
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

REVOKE ALL ON FUNCTION public.calibugan_discovery_public(text,text,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.calibugan_discovery_admin(text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.calibugan_discovery_public(text,text,jsonb) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.calibugan_discovery_admin(text,text,jsonb) TO authenticated;

COMMIT;
