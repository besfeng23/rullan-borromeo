BEGIN;

-- The scanner is a narrowly registered Auth user, never a service-role bearer.
-- Jobs retain an immutable copy of the exact original and policy they inspect.
CREATE TABLE calibugan_portal.document_scan_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 file_id uuid NOT NULL REFERENCES calibugan_portal.document_originals(file_id),
 object_id uuid NOT NULL,
 bucket text NOT NULL,
 object_path text NOT NULL,
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 26214400),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 mime text NOT NULL,
 policy_version text NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','leased','completed','superseded')),
 queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 claimed_by uuid REFERENCES calibugan_portal.document_principals(user_id),
 lease_hash text,
 lease_started_at timestamptz,
 lease_expires_at timestamptz,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 completed_at timestamptz,
 CHECK(state<>'leased' OR (claimed_by IS NOT NULL AND lease_hash ~ '^[a-f0-9]{64}$' AND lease_started_at IS NOT NULL AND lease_expires_at IS NOT NULL))
);
CREATE UNIQUE INDEX one_active_document_scan ON calibugan_portal.document_scan_jobs(file_id) WHERE state IN ('queued','leased');
CREATE INDEX document_scan_queue ON calibugan_portal.document_scan_jobs(state,queued_at);
CREATE TABLE calibugan_portal.document_scan_reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 job_id uuid NOT NULL UNIQUE REFERENCES calibugan_portal.document_scan_jobs(id),
 command_id uuid NOT NULL UNIQUE,
 principal_id uuid NOT NULL REFERENCES calibugan_portal.document_principals(user_id),
 file_id uuid NOT NULL REFERENCES calibugan_portal.document_originals(file_id),
 object_id uuid NOT NULL,
 bytes integer NOT NULL,
 sha256 text NOT NULL,
 policy_version text NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('clean','infected','integrity_blocked','error')),
 evidence jsonb NOT NULL,
 recorded_at timestamptz NOT NULL,
 valid_until timestamptz,
 canonical_report jsonb NOT NULL,
 report_sha256 text NOT NULL UNIQUE CHECK(report_sha256 ~ '^[a-f0-9]{64}$'),
 CHECK((outcome='clean')=(valid_until IS NOT NULL)),
 CHECK(report_sha256=encode(pg_catalog.sha256(convert_to(canonical_report::text,'UTF8')),'hex'))
);
CREATE TABLE calibugan_portal.document_scan_commands (
 command_id uuid PRIMARY KEY,
 principal_id uuid NOT NULL REFERENCES calibugan_portal.document_principals(user_id),
 job_id uuid NOT NULL REFERENCES calibugan_portal.document_scan_jobs(id),
 payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[a-f0-9]{64}$'),
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['document_scan_jobs','document_scan_reports','document_scan_commands'] LOOP
  EXECUTE format('ALTER TABLE calibugan_portal.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON calibugan_portal.%I FROM PUBLIC,anon,authenticated',t);
 END LOOP;
END $$;
CREATE TRIGGER document_scan_reports_immutable BEFORE UPDATE OR DELETE ON calibugan_portal.document_scan_reports
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_immutable();
CREATE TRIGGER document_scan_commands_immutable BEFORE UPDATE OR DELETE ON calibugan_portal.document_scan_commands
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.document_immutable();
CREATE FUNCTION calibugan_portal.scan_job_binding_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' OR (NEW.id,NEW.file_id,NEW.object_id,NEW.bucket,NEW.object_path,NEW.bytes,NEW.sha256,NEW.mime,NEW.policy_version,NEW.queued_at)
 IS DISTINCT FROM (OLD.id,OLD.file_id,OLD.object_id,OLD.bucket,OLD.object_path,OLD.bytes,OLD.sha256,OLD.mime,OLD.policy_version,OLD.queued_at)
 THEN RAISE EXCEPTION 'Scan job binding is immutable' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER scan_job_binding_immutable BEFORE UPDATE OR DELETE ON calibugan_portal.document_scan_jobs
 FOR EACH ROW EXECUTE FUNCTION calibugan_portal.scan_job_binding_immutable();

CREATE FUNCTION calibugan_portal.enqueue_document_scan(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE o calibugan_portal.document_originals%ROWTYPE; p calibugan_portal.document_storage_policy%ROWTYPE;
BEGIN
 SELECT * INTO p FROM calibugan_portal.document_storage_policy WHERE singleton;
 SELECT * INTO o FROM calibugan_portal.document_originals WHERE file_id=target FOR UPDATE;
 IF NOT FOUND OR o.scan_state IN ('infected','integrity_blocked') THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM calibugan_portal.document_scan_jobs WHERE file_id=target AND state IN ('queued','leased')) THEN RETURN; END IF;
 IF o.scan_state='clean' AND o.scan_policy_version=p.policy_version
  AND o.scan_valid_until>clock_timestamp()+make_interval(secs=>p.rescan_lead_seconds) THEN RETURN; END IF;
 IF o.scan_state='error' AND EXISTS(SELECT 1 FROM calibugan_portal.document_scan_jobs j
  JOIN calibugan_portal.document_scan_reports r ON r.job_id=j.id AND r.report_sha256=o.scan_report_sha256
  WHERE j.file_id=target AND j.completed_at>clock_timestamp()-interval '5 minutes') THEN RETURN; END IF;
 IF o.scan_state='error' AND (
  NOT EXISTS(SELECT 1 FROM calibugan_portal.document_scan_reports r WHERE r.report_sha256=o.scan_report_sha256
   AND r.evidence->>'reason' IN ('clamd_unavailable','clamd_timeout','clamd_error','provider_unavailable','storage_unavailable','definitions_stale','definitions_future','definitions_changed'))
  OR (SELECT count(*) FROM calibugan_portal.document_scan_reports r WHERE r.file_id=target AND r.policy_version=p.policy_version AND r.outcome='error'
   AND r.recorded_at>coalesce((SELECT max(ok.recorded_at) FROM calibugan_portal.document_scan_reports ok WHERE ok.file_id=target AND ok.outcome='clean'),'-infinity'::timestamptz))>=5
 ) THEN RETURN; END IF;
 INSERT INTO calibugan_portal.document_scan_jobs(file_id,object_id,bucket,object_path,bytes,sha256,mime,policy_version)
 VALUES(o.file_id,o.object_id,o.bucket,o.object_path,o.bytes,o.sha256,o.mime,p.policy_version)
 ON CONFLICT(file_id) WHERE state IN ('queued','leased') DO NOTHING;
END $$;

-- Operator-only recovery schedules another real scan after documented
-- remediation. It cannot set clean, replace bytes, or grant a download.
CREATE FUNCTION calibugan_portal.scan_retry_after_remediation(target uuid,reason text,proof_sha256 text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE o calibugan_portal.document_originals%ROWTYPE; version text; result uuid;
BEGIN
 IF NOT coalesce(reason ~ '^[a-z][a-z0-9_]{2,99}$' AND proof_sha256 ~ '^[a-f0-9]{64}$',false)
 THEN RAISE EXCEPTION 'Documented remediation required' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM calibugan_portal.document_originals WHERE file_id=target FOR UPDATE;
 IF NOT FOUND OR o.scan_state<>'error' THEN RAISE EXCEPTION 'Only failed scans can be retried after remediation' USING ERRCODE='PDS04'; END IF;
 IF EXISTS(SELECT 1 FROM calibugan_portal.document_scan_jobs WHERE file_id=target AND state IN ('queued','leased'))
 THEN RAISE EXCEPTION 'A scan is already pending' USING ERRCODE='PDS04'; END IF;
 SELECT policy_version INTO version FROM calibugan_portal.document_storage_policy WHERE singleton;
 INSERT INTO calibugan_portal.document_scan_jobs(file_id,object_id,bucket,object_path,bytes,sha256,mime,policy_version)
  VALUES(o.file_id,o.object_id,o.bucket,o.object_path,o.bytes,o.sha256,o.mime,version) RETURNING id INTO result;
 INSERT INTO calibugan_portal.document_storage_events(file_id,actor_id,event,details)
  VALUES(target,'00000000-0000-0000-0000-000000000000','scan.retry_authorized',jsonb_build_object('jobId',result,'reason',reason,'proofSha256',proof_sha256));
 RETURN result;
END $$;

CREATE FUNCTION calibugan_portal.scan_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE p calibugan_portal.document_storage_policy%ROWTYPE; j calibugan_portal.document_scan_jobs%ROWTYPE;
 target uuid; token text; claimed timestamptz:=clock_timestamp(); parts jsonb;
BEGIN
 IF NOT calibugan_portal.can_document_machine('scanner') THEN RAISE EXCEPTION 'Scanner access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM calibugan_portal.document_storage_policy WHERE singleton;
 IF NOT FOUND OR (NOT p.staging_enabled AND p.gate_activated_at IS NULL) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('calibugan-document-scan-queue',0));
 claimed:=clock_timestamp();
 -- A changed policy cannot be completed under a previous lease.
 UPDATE calibugan_portal.document_scan_jobs SET state='superseded',completed_at=claimed
  WHERE state IN ('queued','leased') AND policy_version<>p.policy_version;
 FOR target IN SELECT o.file_id FROM calibugan_portal.document_originals o
  WHERE o.scan_state IN ('pending','error') OR (o.scan_state='clean' AND
   (o.scan_policy_version IS DISTINCT FROM p.policy_version OR o.scan_valid_until<=claimed+make_interval(secs=>p.rescan_lead_seconds)))
  ORDER BY o.created_at,o.file_id LOOP
  PERFORM calibugan_portal.enqueue_document_scan(target);
 END LOOP;
 SELECT * INTO j FROM calibugan_portal.document_scan_jobs WHERE policy_version=p.policy_version
  AND (state='queued' OR (state='leased' AND lease_expires_at<=claimed)) ORDER BY queued_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT calibugan_portal.can_document_machine('scanner') THEN RAISE EXCEPTION 'Scanner authority changed' USING ERRCODE='42501'; END IF;
 claimed:=clock_timestamp();
 token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 UPDATE calibugan_portal.document_scan_jobs SET state='leased',claimed_by=auth.uid(),
  lease_hash=encode(pg_catalog.sha256(convert_to(token,'UTF8')),'hex'),lease_started_at=claimed,
  lease_expires_at=claimed+make_interval(secs=>p.scan_lease_seconds),attempts=attempts+1
  WHERE id=j.id RETURNING * INTO j;
 SELECT coalesce(jsonb_agg(jsonb_build_object('index',part_index,'bytes',bytes,'sha256',sha256) ORDER BY part_index),'[]'::jsonb)
 INTO parts FROM calibugan_portal.document_original_parts WHERE file_id=j.file_id;
 INSERT INTO calibugan_portal.document_storage_events(file_id,actor_id,event,details)
  VALUES(j.file_id,auth.uid(),'scan.claimed',jsonb_build_object('jobId',j.id,'attempt',j.attempts,'policyVersion',j.policy_version));
 RETURN jsonb_build_object('jobId',j.id,'leaseToken',token,'leaseExpiresAt',j.lease_expires_at,'fileId',j.file_id,
  'bucket',j.bucket,'path',j.object_path,'objectId',j.object_id,'size',j.bytes,'sha256',j.sha256,'mime',j.mime,'policyVersion',j.policy_version,'parts',parts);
END $$;

CREATE FUNCTION calibugan_portal.scan_renew(job_id uuid,lease_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE j calibugan_portal.document_scan_jobs%ROWTYPE; p calibugan_portal.document_storage_policy%ROWTYPE;
BEGIN
 IF NOT calibugan_portal.can_document_machine('scanner') THEN RAISE EXCEPTION 'Scanner access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM calibugan_portal.document_storage_policy WHERE singleton;
 SELECT * INTO j FROM calibugan_portal.document_scan_jobs WHERE id=job_id FOR UPDATE;
 IF NOT FOUND OR j.state<>'leased' OR j.claimed_by<>auth.uid() OR j.lease_expires_at<=clock_timestamp()
  OR j.lease_hash IS DISTINCT FROM encode(pg_catalog.sha256(convert_to(lease_token,'UTF8')),'hex')
  OR j.policy_version<>p.policy_version OR j.lease_started_at<=clock_timestamp()-interval '1 hour'
 THEN RAISE EXCEPTION 'Scan lease expired or changed' USING ERRCODE='PDS03'; END IF;
 IF NOT calibugan_portal.can_document_machine('scanner') THEN RAISE EXCEPTION 'Scanner authority changed' USING ERRCODE='42501'; END IF;
 IF j.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Scan lease expired before renewal' USING ERRCODE='PDS03'; END IF;
 UPDATE calibugan_portal.document_scan_jobs SET lease_expires_at=least(clock_timestamp()+make_interval(secs=>p.scan_lease_seconds),j.lease_started_at+interval '1 hour')
  WHERE id=j.id RETURNING * INTO j;
 RETURN jsonb_build_object('leaseExpiresAt',j.lease_expires_at);
END $$;

CREATE FUNCTION calibugan_portal.scan_complete(job_id uuid,lease_token text,command_id uuid,evidence jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
DECLARE j calibugan_portal.document_scan_jobs%ROWTYPE; p calibugan_portal.document_storage_policy%ROWTYPE;
 o calibugan_portal.document_originals%ROWTYPE; cmd calibugan_portal.document_scan_commands%ROWTYPE;
 outcome text; payload text; expected_parts jsonb; scanned_at timestamptz; definitions_at timestamptz;
 observed_sha text; observed_bytes bigint; report jsonb; report_hash text; received timestamptz:=clock_timestamp(); valid timestamptz; result jsonb;
BEGIN
 IF NOT calibugan_portal.can_document_machine('scanner') THEN RAISE EXCEPTION 'Scanner access denied' USING ERRCODE='42501'; END IF;
 IF command_id IS NULL OR job_id IS NULL OR lease_token IS NULL OR length(lease_token)<>64
  OR jsonb_typeof(evidence) IS DISTINCT FROM 'object' OR octet_length(evidence::text)>16384
 THEN RAISE EXCEPTION 'Invalid scan command' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('document-scan-command:'||command_id::text,0));
 payload:=encode(pg_catalog.sha256(convert_to(jsonb_build_object('jobId',job_id,'lease',lease_token,'evidence',evidence)::text,'UTF8')),'hex');
 SELECT * INTO cmd FROM calibugan_portal.document_scan_commands c WHERE c.command_id=scan_complete.command_id;
 IF FOUND THEN
  IF cmd.principal_id<>auth.uid() OR cmd.job_id<>job_id OR cmd.payload_sha256<>payload
  THEN RAISE EXCEPTION 'Scan command already used with different evidence' USING ERRCODE='PDS04'; END IF;
  RETURN cmd.result;
 END IF;
 SELECT * INTO p FROM calibugan_portal.document_storage_policy WHERE singleton;
 SELECT * INTO j FROM calibugan_portal.document_scan_jobs WHERE id=job_id FOR UPDATE;
 IF NOT FOUND OR j.state<>'leased' OR j.claimed_by<>auth.uid() OR j.lease_expires_at<=clock_timestamp()
  OR j.lease_hash IS DISTINCT FROM encode(pg_catalog.sha256(convert_to(lease_token,'UTF8')),'hex')
  OR j.policy_version<>p.policy_version
 THEN RAISE EXCEPTION 'Scan lease expired or changed' USING ERRCODE='PDS03'; END IF;
 SELECT * INTO o FROM calibugan_portal.document_originals WHERE file_id=j.file_id FOR UPDATE;
 IF NOT calibugan_portal.can_document_machine('scanner') THEN RAISE EXCEPTION 'Scanner authority changed' USING ERRCODE='42501'; END IF;
 IF j.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Scan lease expired while awaiting its original' USING ERRCODE='PDS03'; END IF;
 IF NOT FOUND OR (o.object_id,o.bucket,o.object_path,o.bytes,o.sha256,o.mime)
  IS DISTINCT FROM (j.object_id,j.bucket,j.object_path,j.bytes,j.sha256,j.mime)
  OR (evidence->>'objectId') IS DISTINCT FROM j.object_id::text OR (evidence->>'policyVersion') IS DISTINCT FROM j.policy_version
 THEN RAISE EXCEPTION 'Scan original binding mismatch' USING ERRCODE='PDS02'; END IF;
 outcome:=evidence->>'outcome';
 IF outcome IS NULL OR outcome NOT IN ('clean','infected','integrity_blocked','error')
  OR ((evidence->>'reason') IS NOT NULL AND (evidence->>'reason') !~ '^[a-z][a-z0-9_]{0,99}$')
 THEN RAISE EXCEPTION 'Invalid scan outcome' USING ERRCODE='22023'; END IF;
 observed_sha:=evidence->>'sha256'; observed_bytes:=(evidence->>'bytes')::bigint;
 scanned_at:=(evidence->>'scannedAt')::timestamptz; definitions_at:=(evidence->>'definitionsUpdatedAt')::timestamptz;
 IF scanned_at IS NULL OR scanned_at<j.lease_started_at-interval '60 seconds' OR scanned_at>received+interval '60 seconds'
  OR (observed_sha IS NOT NULL AND observed_sha !~ '^[a-f0-9]{64}$') OR (observed_bytes IS NOT NULL AND observed_bytes<0)
 THEN RAISE EXCEPTION 'Invalid scan observation' USING ERRCODE='PDS02'; END IF;
 IF outcome IN ('clean','infected') THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('index',part_index,'bytes',bytes,'sha256',sha256) ORDER BY part_index),'[]'::jsonb)
  INTO expected_parts FROM calibugan_portal.document_original_parts WHERE file_id=j.file_id;
  IF observed_sha IS DISTINCT FROM j.sha256 OR observed_bytes IS DISTINCT FROM j.bytes::bigint
   OR evidence->'partHashes' IS DISTINCT FROM expected_parts OR jsonb_array_length(expected_parts)<>(j.bytes+1048575)/1048576
   OR NOT coalesce(evidence->>'engine' ~ '^ClamAV [0-9][0-9A-Za-z.+-]{0,79}$',false)
   OR NOT coalesce(evidence->>'definitionsVersion' ~ '^[0-9]{1,40}$',false)
   OR definitions_at IS NULL OR definitions_at>scanned_at+interval '60 seconds'
   OR definitions_at<scanned_at-make_interval(secs=>p.definitions_max_age_seconds)
   OR NOT EXISTS(SELECT 1 FROM storage.objects so WHERE so.id=j.object_id AND so.bucket_id=j.bucket AND so.name=j.object_path AND (so.metadata->>'size')::bigint=j.bytes)
  THEN RAISE EXCEPTION 'Scan cannot attest this exact original with current definitions' USING ERRCODE='PDS02'; END IF;
 END IF;
 -- Authorization uses the wall clock after lock waits and validation, never a
 -- request-entry timestamp. Exact accepted-command replay was handled earlier.
 received:=clock_timestamp();
 IF j.lease_expires_at<=received THEN RAISE EXCEPTION 'Scan lease expired before completion' USING ERRCODE='PDS03'; END IF;
 IF outcome='clean' THEN valid:=least(scanned_at,received)+make_interval(secs=>p.scan_valid_seconds); END IF;
 report:=jsonb_build_object('jobId',j.id,'commandId',command_id,'principalId',auth.uid(),'fileId',j.file_id,
  'objectId',j.object_id,'bucket',j.bucket,'path',j.object_path,'bytes',j.bytes,'sha256',j.sha256,'policyVersion',j.policy_version,
  'recordedAt',received,'validUntil',valid,'evidence',evidence);
 report_hash:=encode(pg_catalog.sha256(convert_to(report::text,'UTF8')),'hex');
 IF NOT calibugan_portal.can_document_machine('scanner') THEN RAISE EXCEPTION 'Scanner authority changed' USING ERRCODE='42501'; END IF;
 IF j.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Scan lease expired before evidence was recorded' USING ERRCODE='PDS03'; END IF;
 INSERT INTO calibugan_portal.document_scan_reports(job_id,command_id,principal_id,file_id,object_id,bytes,sha256,policy_version,outcome,evidence,recorded_at,valid_until,canonical_report,report_sha256)
  VALUES(j.id,command_id,auth.uid(),j.file_id,j.object_id,j.bytes,j.sha256,j.policy_version,outcome,evidence,received,valid,report,report_hash);
 UPDATE calibugan_portal.document_originals SET scan_state=outcome,scan_valid_until=valid,scan_report_sha256=report_hash,
  scanned_sha256=observed_sha,scanned_bytes=CASE WHEN observed_bytes BETWEEN 0 AND 2147483647 THEN observed_bytes::integer ELSE NULL END,
  scan_policy_version=j.policy_version WHERE file_id=j.file_id;
 UPDATE calibugan_portal.document_scan_jobs SET state='completed',completed_at=received WHERE id=j.id;
 INSERT INTO calibugan_portal.document_storage_events(file_id,actor_id,event,details)
  VALUES(j.file_id,auth.uid(),'scan.'||outcome,jsonb_build_object('jobId',j.id,'reportSha256',report_hash,'policyVersion',j.policy_version));
 result:=jsonb_build_object('jobId',j.id,'fileId',j.file_id,'outcome',outcome,'availability',calibugan_portal.document_availability(j.file_id),'reportSha256',report_hash,'validUntil',valid);
 INSERT INTO calibugan_portal.document_scan_commands(command_id,principal_id,job_id,payload_sha256,result)
  VALUES(command_id,auth.uid(),j.id,payload,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION calibugan_portal.scanner_storage_allowed(b text,p text,oid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT calibugan_portal.can_document_machine('scanner')
 AND EXISTS(SELECT 1 FROM calibugan_portal.document_scan_jobs j JOIN calibugan_portal.document_originals o ON o.file_id=j.file_id
  JOIN calibugan_portal.document_storage_policy pol ON pol.singleton AND pol.policy_version=j.policy_version
  WHERE j.claimed_by=auth.uid() AND j.state='leased' AND j.lease_expires_at>statement_timestamp()
  AND j.bucket=b AND j.object_path=p AND j.object_id=oid AND o.object_id=j.object_id AND o.bucket=j.bucket
  AND o.object_path=j.object_path AND o.sha256=j.sha256 AND o.bytes=j.bytes)
$$;
-- The read boundary relies on immutable database-generated evidence, rather than
-- editable status text or a caller-supplied report hash.
CREATE OR REPLACE FUNCTION calibugan_portal.document_scan_current(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,calibugan_portal,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM calibugan_portal.document_originals o CROSS JOIN calibugan_portal.document_storage_policy p
  JOIN calibugan_portal.document_scan_reports r ON true
  WHERE o.file_id=target AND p.singleton AND o.scan_state='clean' AND o.scan_valid_until>statement_timestamp()
   AND o.scan_policy_version=p.policy_version AND o.scanned_sha256=o.sha256 AND o.scanned_bytes=o.bytes
   AND r.report_sha256=o.scan_report_sha256 AND r.file_id=o.file_id AND r.object_id=o.object_id
   AND r.sha256=o.sha256 AND r.bytes=o.bytes AND r.policy_version=p.policy_version AND r.outcome='clean'
   AND r.valid_until=o.scan_valid_until AND r.valid_until>statement_timestamp()
   AND EXISTS(SELECT 1 FROM storage.objects so WHERE so.id=o.object_id AND so.bucket_id=o.bucket AND so.name=o.object_path
    AND (so.metadata->>'size')::bigint=o.bytes))
$$;

CREATE FUNCTION public.calibugan_portal_scan_claim() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.scan_claim() $$;
CREATE FUNCTION public.calibugan_portal_scan_renew(job_id uuid,lease_token text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.scan_renew(job_id,lease_token) $$;
CREATE FUNCTION public.calibugan_portal_scan_complete(job_id uuid,lease_token text,command_id uuid,evidence jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$ SELECT calibugan_portal.scan_complete(job_id,lease_token,command_id,evidence) $$;
REVOKE ALL ON FUNCTION calibugan_portal.scan_job_binding_immutable(),calibugan_portal.enqueue_document_scan(uuid),calibugan_portal.scan_retry_after_remediation(uuid,text,text),
 calibugan_portal.scan_claim(),calibugan_portal.scan_renew(uuid,text),calibugan_portal.scan_complete(uuid,text,uuid,jsonb),
 public.calibugan_portal_scan_claim(),public.calibugan_portal_scan_renew(uuid,text),public.calibugan_portal_scan_complete(uuid,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION calibugan_portal.scan_claim(),calibugan_portal.scan_renew(uuid,text),calibugan_portal.scan_complete(uuid,text,uuid,jsonb),
 public.calibugan_portal_scan_claim(),public.calibugan_portal_scan_renew(uuid,text),public.calibugan_portal_scan_complete(uuid,text,uuid,jsonb) TO authenticated;
COMMIT;
