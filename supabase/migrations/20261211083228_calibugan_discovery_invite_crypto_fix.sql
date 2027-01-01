BEGIN;
-- Repair: original invitation generator used gen_random_bytes() without schema
-- qualification while SECURITY DEFINER search_path excludes extensions.
-- Retain exact authenticated ownership/MFA checks, scope and audit behavior.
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
COMMIT;
