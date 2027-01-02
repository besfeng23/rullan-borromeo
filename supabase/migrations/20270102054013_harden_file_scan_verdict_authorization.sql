CREATE OR REPLACE FUNCTION nomothea_portal.file_scan_verdict(
  s text,
  target_file uuid,
  p_status text,
  p_note text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'nomothea_portal', 'pg_temp'
AS $function$
DECLARE
  v_f nomothea_portal.office_files%ROWTYPE;
BEGIN
  IF p_status NOT IN ('clean', 'quarantined') THEN
    RAISE EXCEPTION 'Invalid scan status' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_f
  FROM nomothea_portal.office_files
  WHERE id = target_file AND scope = s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'File not found' USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role' THEN
    NULL;
  ELSE
    IF NOT nomothea_portal.mfa() THEN
      RAISE EXCEPTION 'MFA required' USING ERRCODE = '42501';
    END IF;
    IF NOT nomothea_portal.is_firm_lawyer(s, v_f.owner_id) THEN
      RAISE EXCEPTION 'Only a trusted scanning service or authorized firm lawyer may record scan verdicts'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE nomothea_portal.office_files
  SET scan_status = p_status
  WHERE id = v_f.id
  RETURNING * INTO v_f;

  RETURN to_jsonb(v_f);
END $function$;

REVOKE ALL ON FUNCTION nomothea_portal.file_scan_verdict(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION nomothea_portal.file_scan_verdict(text, uuid, text, text) TO authenticated, service_role;
