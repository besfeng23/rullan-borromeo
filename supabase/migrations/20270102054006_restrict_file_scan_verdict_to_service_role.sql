-- Restrict file scan-verdict mutations strictly to trusted scanning service (service_role).
-- Prevents Paralegals, Secretaries, Clients, and ordinary authenticated users from self-certifying
-- uploaded or quarantined files as clean.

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
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND current_user <> 'service_role' THEN
    RAISE EXCEPTION 'Only trusted scanning service role may record scan verdicts' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('clean', 'quarantined') THEN
    RAISE EXCEPTION 'Invalid scan status' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_f
  FROM nomothea_portal.office_files
  WHERE id = target_file AND scope = s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'File not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE nomothea_portal.office_files
  SET scan_status = p_status
  WHERE id = v_f.id
  RETURNING * INTO v_f;

  RETURN to_jsonb(v_f);
END $function$;

REVOKE ALL ON FUNCTION nomothea_portal.file_scan_verdict(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION nomothea_portal.file_scan_verdict(text, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.nomothea_file_scan_verdict(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nomothea_file_scan_verdict(text, uuid, text, text) TO service_role;
