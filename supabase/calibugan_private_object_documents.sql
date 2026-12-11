BEGIN;

-- Staging is inert. Existing originals, IDs, releases and database bytes survive.
-- Operator activation is a separate, evidence-backed action after copy and scan.
CREATE TABLE calibugan_portal.document_storage_policy (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 staging_enabled boolean NOT NULL DEFAULT false,
 uploads_enabled boolean NOT NULL DEFAULT false,
 gate_activated_at timestamptz,
 activation_evidence_sha256 text CHECK(activation_evidence_sha256 ~ '^[a-f0-9]{64}$'),
 policy_version text NOT NULL DEFAULT 'clamav-v1' CHECK(length(policy_version) BETWEEN 1 AND 80),
 definitions_max_age_seconds integer NOT NULL DEFAULT 172800 CHECK(definitions_max_age_seconds BETWEEN 60 AND 172800),
 scan_valid_seconds integer NOT NULL DEFAULT 2592000 CHECK(scan_valid_seconds BETWEEN 3600 AND 2592000),
 scan_lease_seconds integer NOT NULL DEFAULT 300 CHECK(scan_lease_seconds BETWEEN 30 AND 600),
 rescan_lead_seconds integer NOT NULL DEFAULT 86400 CHECK(rescan_lead_seconds BETWEEN 60 AND 86400),
 CHECK(rescan_lead_seconds<scan_valid_seconds),
 CHECK(NOT uploads_enabled OR gate_activated_at IS NOT NULL)
);
INSERT INTO calibugan_portal.document_storage_policy(singleton) VALUES(true);
CREATE TABLE calibugan_portal.document_principals (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id),
 kind text NOT NULL CHECK(kind IN ('gateway','scanner')),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE calibugan_portal.document_uploads ADD COLUMN storage_mode text NOT NULL DEFAULT 'database'
 CHECK(storage_mode IN ('database','object'));
-- File ownership stays attached to its matter. Actor provenance follows the initiating session.
ALTER TABLE calibugan_portal.document_uploads ADD COLUMN uploader_id uuid REFERENCES auth.users(id);
CREATE TABLE calibugan_portal.document_parts_object (
 upload_id uuid NOT NULL REFERENCES calibugan_portal.document_uploads(id),
 part_index integer NOT NULL CHECK(part_index BETWEEN 0 AND 24),
 bucket text NOT NULL DEFAULT 'calibugan-private-staging' CHECK(bucket='calibugan-private-staging'),
 path text NOT NULL UNIQUE,
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 1048576),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 object_id uuid UNIQUE,
 committed_at timestamptz,
 PRIMARY KEY(upload_id,part_index),
 CHECK((object_id IS NULL)=(committed_at IS NULL))
);
CREATE TABLE calibugan_portal.document_object_leases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('part','finalize','migrate')),
 target uuid NOT NULL,
 part_index integer,
 scope text NOT NULL CHECK(scope IN ('review','live')),
 owner_id uuid NOT NULL REFERENCES auth.users(id),
 case_id uuid NOT NULL REFERENCES calibugan_portal.office_cases(id),
 actor_id uuid DEFAULT auth.uid() REFERENCES auth.users(id),
 owner_factor_binding text NOT NULL CHECK(owner_factor_binding ~ '^[a-f0-9]{64}$'),
 bucket text NOT NULL,
 path text NOT NULL,
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 26214400),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 lease_hash text NOT NULL UNIQUE CHECK(lease_hash ~ '^[a-f0-9]{64}$'),
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '5 minutes',
 completed_at timestamptz,
 CHECK((kind='part')=(part_index IS NOT NULL))
);
CREATE INDEX document_object_lease_target ON calibugan_portal.document_object_leases(target,kind,part_index);
CREATE TABLE calibugan_portal.document_gateway_commands (
 command_id uuid PRIMARY KEY,
 principal_id uuid NOT NULL REFERENCES calibugan_portal.document_principals(user_id),
 lease_id uuid NOT NULL REFERENCES calibugan_portal.document_object_leases(id),
 payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[a-f0-9]{64}$'),
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE calibugan_portal.document_originals (
 file_id uuid PRIMARY KEY REFERENCES calibugan_portal.office_files(id),
 bucket text NOT NULL DEFAULT 'calibugan-private-originals' CHECK(bucket='calibugan-private-originals'),
 object_path text NOT NULL UNIQUE,
 object_id uuid NOT NULL UNIQUE,
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 26214400),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 mime text NOT NULL CHECK(mime IN ('application/pdf','image/png','image/jpeg')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 scan_state text NOT NULL DEFAULT 'pending' CHECK(scan_state IN ('pending','clean','infected','integrity_blocked','error')),
 scan_valid_until timestamptz,
 scan_report_sha256 text,
 scanned_sha256 text,
 scanned_bytes integer,
 scan_policy_version text
);
CREATE TABLE calibugan_portal.document_original_parts (
 file_id uuid NOT NULL REFERENCES calibugan_portal.document_originals(file_id),
 part_index integer NOT NULL CHECK(part_index BETWEEN 0 AND 24),
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 1048576),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(file_id,part_index)
);
CREATE TABLE calibugan_portal.document_storage_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 file_id uuid,
 actor_id uuid NOT NULL,
 event text NOT NULL,
 happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 details jsonb NOT NULL DEFAULT '{}'::jsonb
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['document_storage_policy','document_principals','document_parts_object','document_object_leases',
 'document_gateway_commands','document_originals','document_original_parts','document_storage_events'] LOOP
  EXECUTE format('ALTER TABLE calibugan_portal.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON calibugan_portal.%I FROM PUBLIC,anon,authenticated',t);
 END LOOP;
END $$;

-- A delegated upload is bound to the verified human factor set at approval.
-- Removing/replacing a factor never revives an earlier lease: the human must
-- authorize a fresh lease at AAL2. Factor IDs are hashed; secrets are not read.
CREATE FUNCTION calibugan_portal.document_actor_factor_binding(actor uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT CASE WHEN count(*)>0 THEN encode(pg_catalog.sha256(convert_to(string_agg(f.id::text,',' ORDER BY f.id),'UTF8')),'hex') END
 FROM auth.mfa_factors f WHERE f.user_id=actor AND f.factor_type='totp' AND f.status='verified'
$$;
CREATE FUNCTION calibugan_portal.document_actor_active(s text,actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM auth.users u JOIN calibugan_portal.memberships m ON m.user_id=u.id
 WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
 AND NOT coalesce(u.is_anonymous,false) AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND m.scope=s AND m.active AND ((s='live' AND m.role='attorney') OR (s='review' AND m.role='review_operator')))
 AND calibugan_portal.document_actor_factor_binding(actor) IS NOT NULL
$$;
CREATE FUNCTION calibugan_portal.document_actor_lease_active(l calibugan_portal.document_object_leases) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT coalesce(calibugan_portal.document_actor_active(l.scope,l.owner_id)
  AND l.owner_factor_binding=calibugan_portal.document_actor_factor_binding(l.owner_id),false)
$$;
CREATE FUNCTION calibugan_portal.document_principal_ready(actor uuid,wanted text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM calibugan_portal.document_principals p JOIN auth.users u ON u.id=p.user_id
 WHERE p.user_id=actor AND p.kind=wanted AND p.active AND u.email_confirmed_at IS NOT NULL
 AND u.deleted_at IS NULL AND NOT coalesce(u.is_anonymous,false)
 AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND NOT EXISTS(SELECT 1 FROM calibugan_portal.memberships m WHERE m.user_id=p.user_id))
$$;
CREATE FUNCTION calibugan_portal.can_document_machine(wanted text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT coalesce(auth.jwt()->>'role','')='authenticated'
 AND coalesce(auth.jwt()->>'is_anonymous','false')='false'
 AND calibugan_portal.document_principal_ready(auth.uid(),wanted)
$$;
CREATE FUNCTION calibugan_portal.object_gate_active() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT coalesce((SELECT gate_activated_at IS NOT NULL FROM calibugan_portal.document_storage_policy WHERE singleton),false)
$$;
CREATE FUNCTION calibugan_portal.document_scan_current(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM calibugan_portal.document_originals o CROSS JOIN calibugan_portal.document_storage_policy p
  WHERE o.file_id=target AND p.singleton AND o.scan_state='clean' AND o.scan_valid_until>statement_timestamp()
   AND o.scan_policy_version=p.policy_version AND o.scanned_sha256=o.sha256 AND o.scanned_bytes=o.bytes
   AND o.scan_report_sha256 ~ '^[a-f0-9]{64}$'
   AND EXISTS(SELECT 1 FROM storage.objects so WHERE so.id=o.object_id AND so.bucket_id=o.bucket AND so.name=o.object_path
    AND (so.metadata->>'size')::bigint=o.bytes))
$$;
CREATE FUNCTION calibugan_portal.document_available(target uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE o calibugan_portal.document_originals%ROWTYPE; p calibugan_portal.document_storage_policy%ROWTYPE;
BEGIN
 SELECT * INTO p FROM calibugan_portal.document_storage_policy WHERE singleton;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO o FROM calibugan_portal.document_originals WHERE file_id=target;
 -- A proven infected/corrupt original is blocked even during staged copying.
 IF FOUND AND o.scan_state IN ('infected','integrity_blocked') THEN RETURN false; END IF;
 IF o.file_id IS NULL THEN RETURN EXISTS(SELECT 1 FROM calibugan_portal.office_files WHERE id=target); END IF;
 RETURN calibugan_portal.document_scan_current(target);
END $$;
CREATE FUNCTION calibugan_portal.document_availability(target uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE o calibugan_portal.document_originals%ROWTYPE;
BEGIN
 IF calibugan_portal.document_available(target) THEN RETURN 'available'; END IF;
 SELECT * INTO o FROM calibugan_portal.document_originals WHERE file_id=target;
 IF NOT FOUND OR o.scan_state='pending' THEN RETURN 'quarantined'; END IF;
 IF o.scan_state='clean' THEN RETURN 'scan_expired'; END IF;
 RETURN o.scan_state;
END $$;

CREATE FUNCTION calibugan_portal.document_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN RAISE EXCEPTION 'Document evidence is immutable' USING ERRCODE='42501'; END $$;
CREATE TRIGGER document_commands_immutable BEFORE UPDATE OR DELETE ON calibugan_portal.document_gateway_commands
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_immutable();
CREATE TRIGGER document_storage_events_immutable BEFORE UPDATE OR DELETE ON calibugan_portal.document_storage_events
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_immutable();
CREATE TRIGGER document_original_parts_immutable BEFORE UPDATE OR DELETE ON calibugan_portal.document_original_parts
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_immutable();
CREATE FUNCTION calibugan_portal.original_binding_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' OR (NEW.file_id,NEW.bucket,NEW.object_path,NEW.object_id,NEW.bytes,NEW.sha256,NEW.mime,NEW.created_at)
 IS DISTINCT FROM (OLD.file_id,OLD.bucket,OLD.object_path,OLD.object_id,OLD.bytes,OLD.sha256,OLD.mime,OLD.created_at)
 THEN RAISE EXCEPTION 'Original binding is immutable' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER original_binding_immutable BEFORE UPDATE OR DELETE ON calibugan_portal.document_originals
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.original_binding_immutable();
CREATE FUNCTION calibugan_portal.document_policy_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Document policy cannot be removed' USING ERRCODE='42501'; END IF;
 IF OLD.gate_activated_at IS NOT NULL AND NEW.gate_activated_at IS DISTINCT FROM OLD.gate_activated_at
 THEN RAISE EXCEPTION 'Quarantine cannot be disabled after activation' USING ERRCODE='42501'; END IF;
 IF (OLD.policy_version=NEW.policy_version) AND
 (OLD.definitions_max_age_seconds,OLD.scan_valid_seconds,OLD.scan_lease_seconds,OLD.rescan_lead_seconds)
 IS DISTINCT FROM (NEW.definitions_max_age_seconds,NEW.scan_valid_seconds,NEW.scan_lease_seconds,NEW.rescan_lead_seconds)
 THEN RAISE EXCEPTION 'Changed scan policy requires a new version' USING ERRCODE='22023'; END IF;
 IF OLD.gate_activated_at IS NULL AND NEW.gate_activated_at IS NOT NULL THEN
  IF NEW.activation_evidence_sha256 IS NULL OR NOT NEW.staging_enabled
   OR to_regprocedure('calibugan_portal.enqueue_document_scan(uuid)') IS NULL
   OR NOT EXISTS(SELECT 1 FROM calibugan_portal.document_principals WHERE kind='gateway' AND calibugan_portal.document_principal_ready(user_id,'gateway'))
   OR NOT EXISTS(SELECT 1 FROM calibugan_portal.document_principals WHERE kind='scanner' AND calibugan_portal.document_principal_ready(user_id,'scanner'))
   OR (SELECT count(*) FROM storage.buckets WHERE id IN ('calibugan-private-staging','calibugan-private-originals') AND public IS FALSE)<>2
   OR EXISTS(SELECT 1 FROM calibugan_portal.office_files f LEFT JOIN calibugan_portal.document_originals o ON o.file_id=f.id
    WHERE o.file_id IS NOT NULL AND (o.bytes<>coalesce(octet_length(f.content),f.byte_count)
     OR o.sha256<>coalesce(f.content_sha256,encode(sha256(f.content),'hex'))
     OR NOT EXISTS(SELECT 1 FROM storage.objects so WHERE so.id=o.object_id AND so.bucket_id=o.bucket AND so.name=o.object_path AND (so.metadata->>'size')::bigint=o.bytes)
     OR o.scan_policy_version IS DISTINCT FROM NEW.policy_version
     OR NOT coalesce(o.scan_state IN ('infected','integrity_blocked') OR calibugan_portal.document_scan_current(f.id),false)))
  THEN RAISE EXCEPTION 'Copy, scan and operational acceptance are required before activation' USING ERRCODE='PDS07'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER document_policy_guard BEFORE UPDATE OR DELETE ON calibugan_portal.document_storage_policy
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_policy_guard();

-- Both buckets are private, append-only for these machine identities.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM storage.buckets WHERE id IN ('calibugan-private-staging','calibugan-private-originals') AND public)
 THEN RAISE EXCEPTION 'Document buckets must be private' USING ERRCODE='42501'; END IF;
END $$;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('calibugan-private-staging','calibugan-private-staging',false,1048576,ARRAY['application/octet-stream']),
 ('calibugan-private-originals','calibugan-private-originals',false,26214400,ARRAY['application/pdf','image/png','image/jpeg'])
 ON CONFLICT(id) DO NOTHING;

-- Public serving bypasses object RLS. Preserve this bucket-level boundary even
-- when an operator or another feature edits Storage configuration later.
CREATE FUNCTION calibugan_portal.document_bucket_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.id IN ('calibugan-private-staging','calibugan-private-originals')
  THEN RAISE EXCEPTION 'Private document buckets cannot be deleted' USING ERRCODE='42501'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND (OLD.id IN ('calibugan-private-staging','calibugan-private-originals')
  OR NEW.id IN ('calibugan-private-staging','calibugan-private-originals'))
  AND (NEW.id,NEW.name) IS DISTINCT FROM (OLD.id,OLD.name)
 THEN RAISE EXCEPTION 'Private document bucket identities are immutable' USING ERRCODE='42501'; END IF;
 IF NEW.id IN ('calibugan-private-staging','calibugan-private-originals') AND NEW.public IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'Private document buckets cannot be made public' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER calibugan_document_bucket_guard BEFORE INSERT OR UPDATE OR DELETE ON storage.buckets
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_bucket_guard();

-- Scanner migration replaces this deny-by-default predicate with lease checks.
CREATE FUNCTION calibugan_portal.scanner_storage_allowed(b text,p text,oid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ SELECT false $$;
CREATE FUNCTION calibugan_portal.document_storage_write(b text,p text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.can_document_machine('gateway')
 AND storage.allow_any_operation(ARRAY['object.upload'])
 AND EXISTS(SELECT 1 FROM calibugan_portal.document_storage_policy WHERE staging_enabled)
 AND EXISTS(SELECT 1 FROM calibugan_portal.document_object_leases l
  WHERE l.bucket=b AND l.path=p AND l.expires_at>statement_timestamp() AND l.completed_at IS NULL
  AND calibugan_portal.document_actor_lease_active(l)
  AND (l.kind='migrate' OR EXISTS(SELECT 1 FROM calibugan_portal.document_storage_policy WHERE uploads_enabled))
  AND EXISTS(SELECT 1 FROM calibugan_portal.office_cases c WHERE c.id=l.case_id AND c.scope=l.scope AND c.owner_id=l.owner_id
   AND (l.kind='migrate' OR c.stage='engaged'))
  AND (l.kind='migrate' OR EXISTS(SELECT 1 FROM calibugan_portal.document_uploads u WHERE u.id=l.target AND u.state='uploading' AND u.expires_at>statement_timestamp())))
$$;
CREATE FUNCTION calibugan_portal.document_storage_read(b text,p text,oid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT storage.allow_any_operation(ARRAY['object.get_authenticated_info','object.get_authenticated']) AND (
  (calibugan_portal.can_document_machine('gateway') AND (
   (b='calibugan-private-staging' AND EXISTS(SELECT 1 FROM calibugan_portal.document_parts_object d
    JOIN calibugan_portal.document_uploads u ON u.id=d.upload_id WHERE d.bucket=b AND d.path=p
     AND (d.object_id IS NULL OR d.object_id=oid) AND u.state='uploading' AND u.expires_at>statement_timestamp()
     AND calibugan_portal.document_actor_active(u.scope,coalesce(u.uploader_id,u.owner_id))
     AND EXISTS(SELECT 1 FROM calibugan_portal.office_cases c WHERE c.id=u.case_id AND c.scope=u.scope AND c.owner_id=u.owner_id AND c.stage='engaged')))
   OR (b='calibugan-private-originals' AND EXISTS(SELECT 1 FROM calibugan_portal.document_originals o
    WHERE o.bucket=b AND o.object_path=p AND o.object_id=oid AND calibugan_portal.document_scan_current(o.file_id)))
   -- Finalization may inspect exact immutable metadata/bytes before commit.
   OR EXISTS(SELECT 1 FROM calibugan_portal.document_object_leases l WHERE l.bucket=b AND l.path=p
    AND l.expires_at>statement_timestamp() AND l.completed_at IS NULL
    AND calibugan_portal.document_actor_lease_active(l)
    AND EXISTS(SELECT 1 FROM calibugan_portal.office_cases c WHERE c.id=l.case_id AND c.scope=l.scope AND c.owner_id=l.owner_id AND (l.kind='migrate' OR c.stage='engaged'))
    AND (l.kind='migrate' OR EXISTS(SELECT 1 FROM calibugan_portal.document_uploads u WHERE u.id=l.target AND u.state='uploading' AND u.expires_at>statement_timestamp())))))
  OR calibugan_portal.scanner_storage_allowed(b,p,oid))
$$;
CREATE POLICY calibugan_document_storage_select ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id IN ('calibugan-private-staging','calibugan-private-originals') AND calibugan_portal.document_storage_read(bucket_id,name,id));
CREATE POLICY calibugan_document_storage_insert ON storage.objects FOR INSERT TO authenticated
 WITH CHECK(bucket_id IN ('calibugan-private-staging','calibugan-private-originals') AND calibugan_portal.document_storage_write(bucket_id,name));
-- Restrictive guards survive unrelated broad Storage policies in the project.
CREATE POLICY calibugan_document_storage_select_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING(bucket_id NOT IN ('calibugan-private-staging','calibugan-private-originals') OR calibugan_portal.document_storage_read(bucket_id,name,id));
CREATE POLICY calibugan_document_storage_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(bucket_id NOT IN ('calibugan-private-staging','calibugan-private-originals') OR calibugan_portal.document_storage_write(bucket_id,name));
CREATE POLICY calibugan_document_storage_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id NOT IN ('calibugan-private-staging','calibugan-private-originals'))
 WITH CHECK(bucket_id NOT IN ('calibugan-private-staging','calibugan-private-originals'));
CREATE POLICY calibugan_document_storage_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING(bucket_id NOT IN ('calibugan-private-staging','calibugan-private-originals'));
CREATE POLICY calibugan_document_storage_anonymous_boundary ON storage.objects AS RESTRICTIVE FOR ALL TO anon
 USING(bucket_id NOT IN ('calibugan-private-staging','calibugan-private-originals'))
 WITH CHECK(bucket_id NOT IN ('calibugan-private-staging','calibugan-private-originals'));

CREATE FUNCTION calibugan_portal.object_mode(s text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN calibugan_portal.object_gate_active();
END $$;

ALTER FUNCTION calibugan_portal.upload_begin(text,jsonb) RENAME TO upload_begin_pre_object;
CREATE FUNCTION calibugan_portal.upload_begin(s text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE result jsonb; mode boolean:=calibugan_portal.object_gate_active();
BEGIN
 IF mode AND NOT EXISTS(SELECT 1 FROM calibugan_portal.document_storage_policy WHERE staging_enabled AND uploads_enabled)
 THEN RAISE EXCEPTION 'New document uploads are paused' USING ERRCODE='PDS07'; END IF;
 result:=calibugan_portal.upload_begin_pre_object(s,p);
 IF mode THEN
  UPDATE calibugan_portal.document_uploads SET storage_mode='object' WHERE id=(p->>'id')::uuid AND state='uploading';
  SELECT result||jsonb_build_object('storage','object','received',coalesce((SELECT jsonb_agg(part_index ORDER BY part_index)
   FROM calibugan_portal.document_parts_object WHERE upload_id=(p->>'id')::uuid AND committed_at IS NOT NULL),'[]'::jsonb)) INTO result;
 END IF;
 RETURN result;
END $$;
ALTER FUNCTION calibugan_portal.upload_part(text,uuid,integer,text) RENAME TO upload_part_pre_object;
CREATE FUNCTION calibugan_portal.upload_part(s text,target uuid,idx integer,encoded text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF calibugan_portal.object_gate_active() THEN RAISE EXCEPTION 'Private storage gateway required' USING ERRCODE='PDS07'; END IF;
 RETURN calibugan_portal.upload_part_pre_object(s,target,idx,encoded);
END $$;
ALTER FUNCTION calibugan_portal.upload_complete(text,uuid) RENAME TO upload_complete_pre_object;
CREATE FUNCTION calibugan_portal.upload_complete(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF calibugan_portal.object_gate_active() THEN RAISE EXCEPTION 'Private storage gateway required' USING ERRCODE='PDS07'; END IF;
 RETURN calibugan_portal.upload_complete_pre_object(s,target);
END $$;
ALTER FUNCTION calibugan_portal.resource_change(text,text,jsonb) RENAME TO resource_change_pre_object;
CREATE FUNCTION calibugan_portal.resource_change(s text,op text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF op='file.add' AND calibugan_portal.object_gate_active() THEN RAISE EXCEPTION 'Private storage gateway required' USING ERRCODE='PDS07'; END IF;
 RETURN calibugan_portal.resource_change_pre_object(s,op,b);
END $$;

CREATE FUNCTION calibugan_portal.object_part_prepare(s text,target uuid,idx integer,bytes integer,sha256 text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u calibugan_portal.document_uploads%ROWTYPE; d calibugan_portal.document_parts_object%ROWTYPE;
 token text; until timestamptz:=clock_timestamp()+interval '5 minutes'; object_path text;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF NOT calibugan_portal.object_gate_active() OR NOT EXISTS(SELECT 1 FROM calibugan_portal.document_storage_policy WHERE uploads_enabled AND staging_enabled)
 THEN RAISE EXCEPTION 'Private object uploads unavailable' USING ERRCODE='PDS07'; END IF;
 SELECT * INTO u FROM calibugan_portal.document_uploads WHERE id=target AND scope=s AND coalesce(uploader_id,owner_id)=auth.uid() AND storage_mode='object' FOR UPDATE;
 IF NOT FOUND OR u.state<>'uploading' OR u.expires_at<=clock_timestamp()
 THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='PDS03'; END IF;
 PERFORM 1 FROM calibugan_portal.office_cases WHERE id=u.case_id AND scope=s AND owner_id=u.owner_id AND stage='engaged' AND calibugan_portal.matter_staff_role(s,u.case_id) IN ('owner','lawyer') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
 IF NOT coalesce(idx BETWEEN 0 AND 24 AND bytes=least(1048576,u.expected_bytes-idx*1048576) AND bytes>0 AND sha256 ~ '^[a-f0-9]{64}$',false)
 THEN RAISE EXCEPTION 'Invalid document part' USING ERRCODE='22023'; END IF;
 object_path:=s||'/'||u.owner_id||'/'||u.case_id||'/'||target||'/parts/'||idx||'-'||sha256;
 SELECT * INTO d FROM calibugan_portal.document_parts_object WHERE upload_id=target AND part_index=idx;
 IF FOUND AND (d.bytes,d.sha256,d.path) IS DISTINCT FROM (bytes,sha256,object_path)
 THEN RAISE EXCEPTION 'Document part request already used' USING ERRCODE='PDS04'; END IF;
 IF NOT FOUND THEN
  INSERT INTO calibugan_portal.document_parts_object(upload_id,part_index,path,bytes,sha256)
  VALUES(target,idx,object_path,bytes,sha256) RETURNING * INTO d;
 END IF;
 IF d.committed_at IS NOT NULL THEN RETURN jsonb_build_object('id',target,'index',idx,'state','complete','objectId',d.object_id,'bytes',d.bytes,'sha256',d.sha256); END IF;
 token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 until:=clock_timestamp()+interval '5 minutes';
 INSERT INTO calibugan_portal.document_object_leases(kind,target,part_index,scope,owner_id,case_id,owner_factor_binding,bucket,path,bytes,sha256,lease_hash,expires_at)
 VALUES('part',target,idx,s,u.owner_id,u.case_id,calibugan_portal.document_actor_factor_binding(auth.uid()),d.bucket,d.path,d.bytes,d.sha256,encode(pg_catalog.sha256(convert_to(token,'UTF8')),'hex'),until);
 RETURN jsonb_build_object('id',target,'index',idx,'state','pending','leaseToken',token,'leaseExpiresAt',until,
 'bucket',d.bucket,'path',d.path,'bytes',d.bytes,'sha256',d.sha256);
END $$;

CREATE FUNCTION calibugan_portal.object_part_commit(lease_token text,observed_bytes integer,observed_sha256 text,command_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE l calibugan_portal.document_object_leases%ROWTYPE; cmd calibugan_portal.document_gateway_commands%ROWTYPE;
 d calibugan_portal.document_parts_object%ROWTYPE; oid uuid; payload text; result jsonb;
BEGIN
 IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway access denied' USING ERRCODE='42501'; END IF;
 IF command_id IS NULL OR length(lease_token)<>64 THEN RAISE EXCEPTION 'Invalid finalization command' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('document-command:'||command_id::text,0));
 payload:=encode(pg_catalog.sha256(convert_to(jsonb_build_object('kind','part','lease',lease_token,'bytes',observed_bytes,'sha256',observed_sha256)::text,'UTF8')),'hex');
 SELECT * INTO cmd FROM calibugan_portal.document_gateway_commands c WHERE c.command_id=object_part_commit.command_id;
 IF FOUND THEN
  IF cmd.principal_id<>auth.uid() OR cmd.payload_sha256<>payload THEN RAISE EXCEPTION 'Finalization command already used' USING ERRCODE='PDS04'; END IF;
  RETURN cmd.result;
 END IF;
 SELECT * INTO l FROM calibugan_portal.document_object_leases WHERE lease_hash=encode(pg_catalog.sha256(convert_to(lease_token,'UTF8')),'hex') AND kind='part' FOR UPDATE;
 IF NOT FOUND OR l.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Upload lease expired' USING ERRCODE='PDS03'; END IF;
 IF NOT calibugan_portal.document_actor_lease_active(l) OR NOT EXISTS(
  SELECT 1 FROM calibugan_portal.office_cases WHERE id=l.case_id AND scope=l.scope AND owner_id=l.owner_id AND stage='engaged')
  OR NOT EXISTS(SELECT 1 FROM calibugan_portal.document_uploads WHERE id=l.target AND state='uploading' AND expires_at>clock_timestamp())
 THEN RAISE EXCEPTION 'Upload authority revoked' USING ERRCODE='42501'; END IF;
 IF (l.bytes,l.sha256) IS DISTINCT FROM (observed_bytes,observed_sha256)
 THEN RAISE EXCEPTION 'Stored document part mismatch' USING ERRCODE='PDS02'; END IF;
 SELECT id INTO oid FROM storage.objects WHERE bucket_id=l.bucket AND name=l.path AND (metadata->>'size')::bigint=l.bytes;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stored document part unavailable' USING ERRCODE='PDS02'; END IF;
 SELECT * INTO d FROM calibugan_portal.document_parts_object WHERE upload_id=l.target AND part_index=l.part_index FOR UPDATE;
 IF NOT FOUND OR (d.object_id IS NOT NULL AND d.object_id<>oid) THEN RAISE EXCEPTION 'Stored document part binding changed' USING ERRCODE='PDS02'; END IF;
 IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway authority changed' USING ERRCODE='42501'; END IF;
 IF NOT calibugan_portal.document_actor_lease_active(l) THEN RAISE EXCEPTION 'Upload approval changed; authorize a fresh lease' USING ERRCODE='42501'; END IF;
 IF l.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Upload lease expired' USING ERRCODE='PDS03'; END IF;
 UPDATE calibugan_portal.document_parts_object SET object_id=oid,committed_at=coalesce(committed_at,clock_timestamp())
 WHERE upload_id=l.target AND part_index=l.part_index;
 UPDATE calibugan_portal.document_object_leases SET completed_at=coalesce(completed_at,clock_timestamp()) WHERE id=l.id;
 result:=jsonb_build_object('id',l.target,'index',l.part_index,'received',true);
 INSERT INTO calibugan_portal.document_gateway_commands(command_id,principal_id,lease_id,payload_sha256,result)
 VALUES(command_id,auth.uid(),l.id,payload,result);
 RETURN result;
END $$;

CREATE FUNCTION calibugan_portal.object_finalize_prepare(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE u calibugan_portal.document_uploads%ROWTYPE; token text; until timestamptz:=clock_timestamp()+interval '5 minutes';
 object_path text; parts jsonb; n integer; total bigint;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM calibugan_portal.document_storage_policy WHERE gate_activated_at IS NOT NULL AND staging_enabled AND uploads_enabled)
 THEN RAISE EXCEPTION 'Object uploads unavailable' USING ERRCODE='PDS07'; END IF;
 SELECT * INTO u FROM calibugan_portal.document_uploads WHERE id=target AND scope=s AND coalesce(uploader_id,owner_id)=auth.uid() AND storage_mode='object' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='42501'; END IF;
 IF u.state='complete' THEN RETURN jsonb_build_object('id',target,'state','complete','availability',calibugan_portal.document_availability(target)); END IF;
 IF u.state<>'uploading' OR u.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Upload expired' USING ERRCODE='PDS03'; END IF;
 PERFORM 1 FROM calibugan_portal.office_cases WHERE id=u.case_id AND scope=s AND owner_id=u.owner_id AND stage='engaged' AND calibugan_portal.matter_staff_role(s,u.case_id) IN ('owner','lawyer') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Engaged matter required' USING ERRCODE='42501'; END IF;
 SELECT count(*),coalesce(sum(d.bytes),0),jsonb_agg(jsonb_build_object('index',d.part_index,'bucket',d.bucket,'path',d.path,
  'objectId',d.object_id,'bytes',d.bytes,'sha256',d.sha256) ORDER BY d.part_index)
 INTO n,total,parts FROM calibugan_portal.document_parts_object d JOIN storage.objects so
 ON so.id=d.object_id AND so.bucket_id=d.bucket AND so.name=d.path AND (so.metadata->>'size')::bigint=d.bytes
 WHERE d.upload_id=target AND d.committed_at IS NOT NULL;
 IF n<>(u.expected_bytes+1048575)/1048576 OR total<>u.expected_bytes
 THEN RAISE EXCEPTION 'Incomplete object upload' USING ERRCODE='PDC05'; END IF;
 object_path:=s||'/'||u.owner_id::text||'/'||u.case_id::text||'/'||target::text||'/original-'||u.expected_sha256;
 token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 until:=clock_timestamp()+interval '5 minutes';
 INSERT INTO calibugan_portal.document_object_leases(kind,target,scope,owner_id,case_id,owner_factor_binding,bucket,path,bytes,sha256,lease_hash,expires_at)
 VALUES('finalize',target,s,u.owner_id,u.case_id,calibugan_portal.document_actor_factor_binding(auth.uid()),'calibugan-private-originals',object_path,u.expected_bytes,u.expected_sha256,
  encode(pg_catalog.sha256(convert_to(token,'UTF8')),'hex'),until);
 RETURN jsonb_build_object('id',target,'state','finalizing','leaseToken',token,'leaseExpiresAt',until,
  'bucket','calibugan-private-originals','path',object_path,'name',u.name,'mime',u.mime,'size',u.expected_bytes,'sha256',u.expected_sha256,'parts',parts);
END $$;

-- A user authorizes the copy. Only the gateway can retrieve retained source bytes
-- with the resulting short-lived capability; this cannot bypass quarantine.
CREATE FUNCTION calibugan_portal.object_migrate_prepare(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE f calibugan_portal.office_files%ROWTYPE; token text; until timestamptz:=clock_timestamp()+interval '5 minutes';
 original bytea; object_path text; actual_sha text; parts jsonb;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM calibugan_portal.document_storage_policy WHERE staging_enabled)
 THEN RAISE EXCEPTION 'Document staging unavailable' USING ERRCODE='PDS07'; END IF;
 SELECT * INTO f FROM calibugan_portal.office_files WHERE id=target AND scope=s AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original unavailable' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM calibugan_portal.document_originals WHERE file_id=target)
 THEN RETURN jsonb_build_object('id',target,'state','complete','availability',calibugan_portal.document_availability(target)); END IF;
 IF f.content IS NOT NULL THEN original:=f.content;
 ELSE SELECT string_agg(p.content,''::bytea ORDER BY p.part_index) INTO original
  FROM calibugan_portal.document_parts p JOIN calibugan_portal.document_uploads u ON u.id=p.upload_id
  WHERE u.file_id=target AND u.state='complete'; END IF;
 actual_sha:=encode(pg_catalog.sha256(original),'hex');
 IF original IS NULL OR octet_length(original)<>coalesce(octet_length(f.content),f.byte_count)
 OR actual_sha<>coalesce(f.content_sha256,encode(pg_catalog.sha256(f.content),'hex'))
 THEN RAISE EXCEPTION 'Retained original integrity mismatch' USING ERRCODE='PDS02'; END IF;
 SELECT jsonb_agg(jsonb_build_object('index',n,'bytes',octet_length(substring(original FROM n*1048576+1 FOR 1048576)),
  'sha256',encode(pg_catalog.sha256(substring(original FROM n*1048576+1 FOR 1048576)),'hex')) ORDER BY n)
 INTO parts FROM generate_series(0,(octet_length(original)-1)/1048576) n;
 object_path:=s||'/'||f.owner_id::text||'/'||f.case_id::text||'/'||target::text||'/original-'||actual_sha;
 token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 until:=clock_timestamp()+interval '5 minutes';
 INSERT INTO calibugan_portal.document_object_leases(kind,target,scope,owner_id,case_id,owner_factor_binding,bucket,path,bytes,sha256,lease_hash,expires_at)
 VALUES('migrate',target,s,f.owner_id,f.case_id,calibugan_portal.document_actor_factor_binding(f.owner_id),'calibugan-private-originals',object_path,octet_length(original),actual_sha,
  encode(pg_catalog.sha256(convert_to(token,'UTF8')),'hex'),until);
 RETURN jsonb_build_object('id',target,'state','finalizing','leaseToken',token,'leaseExpiresAt',until,
  'bucket','calibugan-private-originals','path',object_path,'name',f.name,'mime',f.mime,'size',octet_length(original),'sha256',actual_sha,
  'source',jsonb_build_object('storage','database','parts',parts));
END $$;

CREATE FUNCTION calibugan_portal.object_migration_inventory(s text,after_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE files jsonb; next_id uuid;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.id),'[]'::jsonb) INTO files FROM
  (SELECT id,case_id,name,mime,coalesce(octet_length(content),byte_count) AS bytes,created_at
   FROM calibugan_portal.office_files WHERE scope=s AND owner_id=auth.uid() AND (after_id IS NULL OR id>after_id) ORDER BY id LIMIT 200) f;
 IF jsonb_array_length(files)=200 AND EXISTS(SELECT 1 FROM calibugan_portal.office_files
  WHERE scope=s AND owner_id=auth.uid() AND id>(files->199->>'id')::uuid)
 THEN next_id:=(files->199->>'id')::uuid; END IF;
 RETURN jsonb_build_object('files',files,'next',next_id);
END $$;

CREATE FUNCTION calibugan_portal.object_migrate_part(lease_token text,idx integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE l calibugan_portal.document_object_leases%ROWTYPE; original bytea; part bytea;
BEGIN
 IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO l FROM calibugan_portal.document_object_leases WHERE kind='migrate'
  AND lease_hash=encode(pg_catalog.sha256(convert_to(lease_token,'UTF8')),'hex') AND completed_at IS NULL AND expires_at>statement_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Migration lease expired' USING ERRCODE='PDS03'; END IF;
 IF NOT calibugan_portal.document_actor_lease_active(l)
 OR NOT EXISTS(SELECT 1 FROM calibugan_portal.office_cases WHERE id=l.case_id AND scope=l.scope AND owner_id=l.owner_id)
 THEN RAISE EXCEPTION 'Migration authority revoked' USING ERRCODE='42501'; END IF;
 IF idx IS NULL OR idx<0 OR idx>=(l.bytes+1048575)/1048576 THEN RETURN NULL; END IF;
 SELECT content INTO original FROM calibugan_portal.office_files WHERE id=l.target AND scope=l.scope AND owner_id=l.owner_id AND case_id=l.case_id;
 IF original IS NULL THEN SELECT string_agg(p.content,''::bytea ORDER BY p.part_index) INTO original
  FROM calibugan_portal.document_parts p JOIN calibugan_portal.document_uploads u ON u.id=p.upload_id WHERE u.file_id=l.target AND u.state='complete'; END IF;
 IF original IS NULL OR octet_length(original)<>l.bytes OR encode(pg_catalog.sha256(original),'hex')<>l.sha256
 THEN RAISE EXCEPTION 'Retained original integrity mismatch' USING ERRCODE='PDS02'; END IF;
 IF l.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Migration lease expired' USING ERRCODE='PDS03'; END IF;
 IF NOT calibugan_portal.document_actor_lease_active(l) THEN RAISE EXCEPTION 'Migration approval changed; authorize a fresh lease' USING ERRCODE='42501'; END IF;
 part:=substring(original FROM idx*1048576+1 FOR 1048576);
 RETURN jsonb_build_object('index',idx,'bytes',octet_length(part),'sha256',encode(pg_catalog.sha256(part),'hex'),
  'base64',replace(encode(part,'base64'),E'\n',''));
END $$;

CREATE FUNCTION calibugan_portal.object_finalize_commit(lease_token text,observed_bytes integer,observed_sha256 text,command_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE l calibugan_portal.document_object_leases%ROWTYPE; cmd calibugan_portal.document_gateway_commands%ROWTYPE;
 u calibugan_portal.document_uploads%ROWTYPE; f calibugan_portal.office_files%ROWTYPE; o calibugan_portal.document_originals%ROWTYPE;
 oid uuid; payload text; result jsonb; original bytea; n integer; total bigint;
BEGIN
 IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway access denied' USING ERRCODE='42501'; END IF;
 IF command_id IS NULL OR lease_token IS NULL OR length(lease_token)<>64 THEN RAISE EXCEPTION 'Invalid finalization command' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('document-command:'||command_id::text,0));
 payload:=encode(pg_catalog.sha256(convert_to(jsonb_build_object('kind','finalize','lease',lease_token,'bytes',observed_bytes,'sha256',observed_sha256)::text,'UTF8')),'hex');
 SELECT * INTO cmd FROM calibugan_portal.document_gateway_commands c WHERE c.command_id=object_finalize_commit.command_id;
 IF FOUND THEN
  IF cmd.principal_id<>auth.uid() OR cmd.payload_sha256<>payload THEN RAISE EXCEPTION 'Finalization command already used' USING ERRCODE='PDS04'; END IF;
  RETURN cmd.result;
 END IF;
 SELECT * INTO l FROM calibugan_portal.document_object_leases WHERE lease_hash=encode(pg_catalog.sha256(convert_to(lease_token,'UTF8')),'hex')
  AND kind IN ('finalize','migrate') FOR UPDATE;
 IF NOT FOUND OR l.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Finalization lease expired' USING ERRCODE='PDS03'; END IF;
 IF NOT calibugan_portal.document_actor_lease_active(l) THEN RAISE EXCEPTION 'Upload authority revoked' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM calibugan_portal.office_cases WHERE id=l.case_id AND scope=l.scope AND owner_id=l.owner_id AND (l.kind='migrate' OR stage='engaged') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matching matter required' USING ERRCODE='42501'; END IF;
 IF l.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Finalization lease expired' USING ERRCODE='PDS03'; END IF;
 IF NOT EXISTS(SELECT 1 FROM calibugan_portal.document_storage_policy WHERE staging_enabled AND (l.kind='migrate' OR uploads_enabled))
 THEN RAISE EXCEPTION 'Object uploads paused' USING ERRCODE='PDS07'; END IF;
 IF (l.bytes,l.sha256) IS DISTINCT FROM (observed_bytes,observed_sha256)
 THEN RAISE EXCEPTION 'Stored original integrity mismatch' USING ERRCODE='PDS02'; END IF;
 SELECT id INTO oid FROM storage.objects WHERE bucket_id=l.bucket AND name=l.path AND (metadata->>'size')::bigint=l.bytes;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stored original unavailable' USING ERRCODE='PDS02'; END IF;
 -- Exact binding is permanent, including the Storage row identity.
 SELECT * INTO o FROM calibugan_portal.document_originals WHERE file_id=l.target;
 IF FOUND THEN
  IF (o.bucket,o.object_path,o.object_id,o.bytes,o.sha256) IS DISTINCT FROM (l.bucket,l.path,oid,l.bytes,l.sha256)
  THEN RAISE EXCEPTION 'Original binding already used' USING ERRCODE='PDS04'; END IF;
 ELSE
  IF l.completed_at IS NOT NULL THEN RAISE EXCEPTION 'Finalization lease already consumed' USING ERRCODE='PDS04'; END IF;
  IF l.kind='finalize' THEN
   SELECT * INTO u FROM calibugan_portal.document_uploads WHERE id=l.target AND scope=l.scope AND owner_id=l.owner_id AND case_id=l.case_id AND storage_mode='object' FOR UPDATE;
   IF NOT FOUND OR u.state<>'uploading' OR u.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='PDS03'; END IF;
   SELECT count(*),coalesce(sum(d.bytes),0) INTO n,total FROM calibugan_portal.document_parts_object d JOIN storage.objects so
    ON so.id=d.object_id AND so.bucket_id=d.bucket AND so.name=d.path AND (so.metadata->>'size')::bigint=d.bytes
    WHERE d.upload_id=l.target AND d.committed_at IS NOT NULL;
   IF n<>(l.bytes+1048575)/1048576 OR total<>l.bytes THEN RAISE EXCEPTION 'Incomplete object upload' USING ERRCODE='PDC05'; END IF;
   IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway authority changed' USING ERRCODE='42501'; END IF;
   IF NOT calibugan_portal.document_actor_lease_active(l) THEN RAISE EXCEPTION 'Upload approval changed; authorize a fresh lease' USING ERRCODE='42501'; END IF;
   IF l.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Finalization lease expired' USING ERRCODE='PDS03'; END IF;
   INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content,byte_count,content_sha256)
    VALUES(l.target,l.scope,l.owner_id,l.case_id,u.name,u.mime,NULL,l.bytes,l.sha256) RETURNING * INTO f;
   UPDATE calibugan_portal.document_uploads SET state='complete',file_id=l.target,completed_at=clock_timestamp() WHERE id=l.target;
   INSERT INTO calibugan_portal.office_events(scope,owner_id,case_id,event) VALUES(l.scope,l.owner_id,l.case_id,'file.add');
  ELSE
   SELECT * INTO f FROM calibugan_portal.office_files WHERE id=l.target AND scope=l.scope AND owner_id=l.owner_id AND case_id=l.case_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Retained original unavailable' USING ERRCODE='42501'; END IF;
   original:=f.content;
   IF original IS NULL THEN SELECT string_agg(p.content,''::bytea ORDER BY p.part_index) INTO original
    FROM calibugan_portal.document_parts p JOIN calibugan_portal.document_uploads du ON du.id=p.upload_id WHERE du.file_id=l.target AND du.state='complete'; END IF;
   IF original IS NULL OR octet_length(original)<>l.bytes OR encode(pg_catalog.sha256(original),'hex')<>l.sha256
   THEN RAISE EXCEPTION 'Retained original integrity mismatch' USING ERRCODE='PDS02'; END IF;
  END IF;
  IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway authority changed' USING ERRCODE='42501'; END IF;
  IF NOT calibugan_portal.document_actor_lease_active(l) THEN RAISE EXCEPTION 'Upload approval changed; authorize a fresh lease' USING ERRCODE='42501'; END IF;
  IF l.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Finalization lease expired' USING ERRCODE='PDS03'; END IF;
  INSERT INTO calibugan_portal.document_originals(file_id,bucket,object_path,object_id,bytes,sha256,mime)
   VALUES(l.target,l.bucket,l.path,oid,l.bytes,l.sha256,f.mime);
  IF l.kind='finalize' THEN
   INSERT INTO calibugan_portal.document_original_parts(file_id,part_index,bytes,sha256)
    SELECT l.target,d.part_index,d.bytes,d.sha256 FROM calibugan_portal.document_parts_object d WHERE d.upload_id=l.target ORDER BY d.part_index;
  ELSE
   INSERT INTO calibugan_portal.document_original_parts(file_id,part_index,bytes,sha256)
    SELECT l.target,g.part_index,octet_length(substring(original FROM g.part_index*1048576+1 FOR 1048576)),encode(pg_catalog.sha256(substring(original FROM g.part_index*1048576+1 FOR 1048576)),'hex')
    FROM generate_series(0,(l.bytes-1)/1048576) AS g(part_index);
  END IF;
  INSERT INTO calibugan_portal.document_storage_events(file_id,actor_id,event,details)
   VALUES(l.target,auth.uid(),CASE WHEN l.kind='migrate' THEN 'original.copied' ELSE 'original.quarantined' END,
    jsonb_build_object('ownerId',l.owner_id,'bytes',l.bytes,'sha256',l.sha256,'objectId',oid));
  IF to_regprocedure('calibugan_portal.enqueue_document_scan(uuid)') IS NOT NULL
  THEN PERFORM calibugan_portal.enqueue_document_scan(l.target); END IF;
 END IF;
 -- Consume all sibling finalization capabilities so quarantine closes immediately.
 IF NOT calibugan_portal.can_document_machine('gateway') THEN RAISE EXCEPTION 'Gateway authority changed' USING ERRCODE='42501'; END IF;
 IF NOT calibugan_portal.document_actor_lease_active(l) THEN RAISE EXCEPTION 'Upload approval changed; authorize a fresh lease' USING ERRCODE='42501'; END IF;
 IF l.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Finalization lease expired' USING ERRCODE='PDS03'; END IF;
 UPDATE calibugan_portal.document_object_leases SET completed_at=coalesce(completed_at,clock_timestamp())
  WHERE target=l.target AND kind IN ('finalize','migrate');
 result:=jsonb_build_object('id',l.target,'state','complete','availability','quarantined');
 INSERT INTO calibugan_portal.document_gateway_commands(command_id,principal_id,lease_id,payload_sha256,result)
  VALUES(command_id,auth.uid(),l.id,payload,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.file_descriptor(f calibugan_portal.office_files) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('name',f.name,'mime',f.mime,'transfer','chunks','size',coalesce(f.byte_count,octet_length(f.content)),
  'sha256',coalesce(f.content_sha256,encode(sha256(f.content),'hex')),'chunkSize',1048576,
  'parts',(coalesce(f.byte_count,octet_length(f.content))+1048575)/1048576)
$$;
CREATE OR REPLACE FUNCTION calibugan_portal.file_read(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE f calibugan_portal.office_files%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO f FROM calibugan_portal.office_files WHERE id=target AND scope=s AND owner_id=auth.uid();
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT calibugan_portal.document_available(f.id) THEN RAISE EXCEPTION 'Original is quarantined or its scan is unavailable' USING ERRCODE='PDS01'; END IF;
 IF NOT calibugan_portal.object_gate_active() AND f.content IS NOT NULL
 THEN RETURN jsonb_build_object('name',f.name,'mime',f.mime,'base64',replace(encode(f.content,'base64'),E'\n','')); END IF;
 RETURN calibugan_portal.file_descriptor(f);
END $$;
CREATE OR REPLACE FUNCTION calibugan_portal.read_document(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE r calibugan_portal.releases%ROWTYPE; f calibugan_portal.office_files%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.can_receive(s,auth.uid()) THEN RETURN NULL; END IF;
 SELECT * INTO r FROM calibugan_portal.releases WHERE id=target AND scope=s AND recipient_id=auth.uid() AND revoked_at IS NULL AND kind='document';
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF r.file_id IS NULL THEN RETURN jsonb_build_object('name',r.title||'.txt','mime','text/plain','text',r.document_text); END IF;
 SELECT * INTO f FROM calibugan_portal.office_files WHERE id=r.file_id AND scope=s AND owner_id=r.author_id AND case_id=r.case_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT calibugan_portal.document_available(f.id) THEN RAISE EXCEPTION 'Original is quarantined or its scan is unavailable' USING ERRCODE='PDS01'; END IF;
 IF NOT calibugan_portal.object_gate_active() AND f.content IS NOT NULL
 THEN RETURN jsonb_build_object('name',f.name,'mime',f.mime,'base64',replace(encode(f.content,'base64'),E'\n','')); END IF;
 RETURN calibugan_portal.file_descriptor(f);
END $$;
CREATE OR REPLACE FUNCTION calibugan_portal.file_part(s text,target uuid,idx integer,as_recipient boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE fid uuid; result jsonb;
BEGIN
 IF NOT coalesce(idx BETWEEN 0 AND 24,false) THEN RETURN NULL; END IF;
 IF as_recipient THEN
  IF NOT calibugan_portal.can_receive(s,auth.uid()) THEN RETURN NULL; END IF;
  SELECT r.file_id INTO fid FROM calibugan_portal.releases r JOIN calibugan_portal.office_files f
   ON f.id=r.file_id AND f.scope=r.scope AND f.owner_id=r.author_id AND f.case_id=r.case_id
   WHERE r.id=target AND r.scope=s AND r.recipient_id=auth.uid() AND r.revoked_at IS NULL AND r.kind='document';
 ELSE
  IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
  SELECT id INTO fid FROM calibugan_portal.office_files WHERE id=target AND scope=s AND owner_id=auth.uid();
 END IF;
 IF fid IS NULL THEN RETURN NULL; END IF;
 IF NOT calibugan_portal.document_available(fid) THEN RAISE EXCEPTION 'Original is quarantined or its scan is unavailable' USING ERRCODE='PDS01'; END IF;
 IF calibugan_portal.object_gate_active() THEN
  SELECT jsonb_build_object('storage','object','index',p.part_index,'bucket',o.bucket,'path',o.object_path,'objectId',o.object_id,
   'sha256',p.sha256,'bytes',p.bytes,'offset',p.part_index*1048576,'totalBytes',o.bytes,'fullSha256',o.sha256)
  INTO result FROM calibugan_portal.document_originals o JOIN calibugan_portal.document_original_parts p ON p.file_id=o.file_id
   WHERE o.file_id=fid AND p.part_index=idx;
 ELSE
  SELECT jsonb_build_object('index',p.part_index,'base64',replace(encode(p.content,'base64'),E'\n',''),'sha256',p.sha256,'bytes',octet_length(p.content))
  INTO result FROM calibugan_portal.document_parts p JOIN calibugan_portal.document_uploads u ON u.id=p.upload_id
   WHERE p.upload_id=fid AND p.part_index=idx AND u.state='complete' AND u.file_id=fid;
 END IF;
 RETURN result;
END $$;

-- This trigger also covers direct INSERT privileges and every older publish RPC.
CREATE FUNCTION calibugan_portal.document_release_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NEW.file_id IS NOT NULL AND NOT calibugan_portal.document_available(NEW.file_id)
 THEN RAISE EXCEPTION 'Original cannot be released until its scan is current and clean' USING ERRCODE='PDS01'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER document_release_guard BEFORE INSERT OR UPDATE OF file_id ON calibugan_portal.releases
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_release_guard();
ALTER FUNCTION calibugan_portal.publish_file(text,uuid,text,text,uuid,uuid,boolean,uuid) RENAME TO publish_file_pre_object;
CREATE FUNCTION calibugan_portal.publish_file(s text,target uuid,heading text,message text,cid uuid,fid uuid,confirmed boolean,request uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) OR NOT EXISTS(SELECT 1 FROM calibugan_portal.office_files WHERE id=fid AND scope=s AND owner_id=auth.uid() AND case_id=cid)
 THEN RAISE EXCEPTION 'Matching authorized original required' USING ERRCODE='42501'; END IF;
 IF NOT calibugan_portal.document_available(fid) THEN RAISE EXCEPTION 'Original cannot be released until its scan is current and clean' USING ERRCODE='PDS01'; END IF;
 RETURN calibugan_portal.publish_file_pre_object(s,target,heading,message,cid,fid,confirmed,request);
END $$;
ALTER FUNCTION calibugan_portal.export_matter(text,uuid) RENAME TO export_matter_pre_object;
CREATE FUNCTION calibugan_portal.export_matter(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT calibugan_portal.can_author(s) OR NOT EXISTS(SELECT 1 FROM calibugan_portal.office_cases WHERE id=target AND scope=s AND owner_id=auth.uid())
 THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM calibugan_portal.office_files WHERE scope=s AND owner_id=auth.uid() AND case_id=target AND NOT calibugan_portal.document_available(id))
 THEN RAISE EXCEPTION 'Recovery requires a current clean scan for every original' USING ERRCODE='PDS01'; END IF;
 result:=calibugan_portal.export_matter_pre_object(s,target);
 IF calibugan_portal.object_gate_active() THEN
  result:=jsonb_set(result,'{files}',coalesce((SELECT jsonb_agg(f||jsonb_build_object('storage','chunks')) FROM jsonb_array_elements(result->'files') f),'[]'::jsonb));
 END IF;
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION calibugan_portal.document_listing(s text,target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
BEGIN
 IF NOT calibugan_portal.can_author(s) THEN RAISE EXCEPTION 'Office access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('files',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC) FROM
  (SELECT id,case_id,name,mime,coalesce(octet_length(content),byte_count) AS bytes,created_at,
   calibugan_portal.document_availability(id) AS availability,calibugan_portal.document_available(id) AS can_download,
   mime='application/pdf' AND calibugan_portal.document_scan_current(id) AS can_share FROM calibugan_portal.office_files
   WHERE scope=s AND calibugan_portal.matter_staff_role(s,case_id) IN ('owner','lawyer') AND (target IS NULL OR case_id=target) ORDER BY created_at DESC LIMIT 500) f),'[]'::jsonb),
  'file_bytes',calibugan_portal.document_usage(auth.uid()),'file_limit',104857600,'file_max',26214400,
  'file_usage_scope','account','file_reserved_bytes',(SELECT coalesce(sum(expected_bytes),0) FROM calibugan_portal.document_uploads WHERE owner_id=auth.uid() AND state='uploading'));
END $$;
CREATE FUNCTION calibugan_portal.document_client(s text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'matterLabel',matter_label,'title',title,'body',body,
  'date',release_date,'created_at',approved_at,'rows',CASE WHEN kind='fee' THEN jsonb_build_array(jsonb_build_object('category',title,'centavos',fee_centavos,'state','approved')) ELSE '[]'::jsonb END)
  || CASE WHEN file_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('availability',calibugan_portal.document_availability(file_id),'can_download',calibugan_portal.document_available(file_id)) END
  ORDER BY approved_at DESC),'[]'::jsonb)
 FROM calibugan_portal.releases WHERE scope=s AND recipient_id=auth.uid() AND revoked_at IS NULL AND calibugan_portal.can_receive(s,auth.uid())
$$;

-- Rebind public wrappers after private function renames; old implementations
-- are deliberately inaccessible to authenticated callers.
CREATE OR REPLACE FUNCTION public.calibugan_portal_upload_begin(s text,p jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.upload_begin(s,p) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_upload_part(s text,upload_id uuid,part_index integer,chunk_base64 text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.upload_part(s,upload_id,part_index,chunk_base64) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_upload_complete(s text,upload_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.upload_complete(s,upload_id) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_resource_action(s text,op text,b jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.resource_change(s,op,b) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_publish_file(s text,target uuid,heading text,message text,case_id uuid,file_id uuid,confirmed boolean,request_id uuid) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.publish_file(s,target,heading,message,case_id,file_id,confirmed,request_id) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_export_matter(s text,target uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.export_matter(s,target) $$;
CREATE OR REPLACE FUNCTION public.calibugan_portal_client(s text) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.document_client(s) $$;
CREATE FUNCTION public.calibugan_portal_object_mode(s text) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.object_mode(s) $$;
CREATE FUNCTION public.calibugan_portal_object_part_prepare(s text,target uuid,idx integer,bytes integer,sha256 text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.object_part_prepare(s,target,idx,bytes,sha256) $$;
CREATE FUNCTION public.calibugan_portal_object_part_commit(lease_token text,observed_bytes integer,observed_sha256 text,command_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.object_part_commit(lease_token,observed_bytes,observed_sha256,command_id) $$;
CREATE FUNCTION public.calibugan_portal_object_finalize_prepare(s text,target uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.object_finalize_prepare(s,target) $$;
CREATE FUNCTION public.calibugan_portal_object_finalize_commit(lease_token text,observed_bytes integer,observed_sha256 text,command_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.object_finalize_commit(lease_token,observed_bytes,observed_sha256,command_id) $$;
CREATE FUNCTION public.calibugan_portal_object_migrate_prepare(s text,target uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.object_migrate_prepare(s,target) $$;
CREATE FUNCTION public.calibugan_portal_object_migrate_part(lease_token text,idx integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.object_migrate_part(lease_token,idx) $$;
CREATE FUNCTION public.calibugan_portal_object_migration_inventory(s text,after_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.object_migration_inventory(s,after_id) $$;

DO $$ DECLARE p record; BEGIN
 FOR p IN SELECT oid::regprocedure AS signature,proname,pronamespace::regnamespace::text AS ns FROM pg_proc
 WHERE (pronamespace='calibugan_portal'::regnamespace AND proname IN
 ('document_actor_factor_binding','document_actor_active','document_actor_lease_active','document_principal_ready','can_document_machine','object_gate_active','document_scan_current','document_available','document_availability','document_immutable','document_bucket_guard',
 'original_binding_immutable','document_policy_guard','scanner_storage_allowed','document_storage_read','document_storage_write',
 'upload_begin_pre_object','upload_part_pre_object','upload_complete_pre_object','resource_change_pre_object','publish_file_pre_object','export_matter_pre_object',
 'object_mode','object_part_prepare','object_part_commit','object_finalize_prepare','object_finalize_commit','object_migrate_prepare','object_migrate_part','object_migration_inventory',
 'upload_begin','upload_part','upload_complete','resource_change','publish_file','export_matter','document_release_guard','document_client'))
 OR (pronamespace='public'::regnamespace AND proname LIKE 'calibugan_portal_object_%') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',p.signature);
  IF p.proname IN ('object_mode','object_part_prepare','object_part_commit','object_finalize_prepare','object_finalize_commit','object_migrate_prepare','object_migrate_part','object_migration_inventory',
   'upload_begin','upload_part','upload_complete','resource_change','publish_file','export_matter','document_client','document_storage_read','document_storage_write')
   OR p.ns='public' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',p.signature); END IF;
 END LOOP;
END $$;
COMMIT;
