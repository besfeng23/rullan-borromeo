-- A separate, deliberate release operation. Require explicit confirmation in
-- this same transaction. This guard alone does not authorize an operator.
DO $unlock_review$
DECLARE endpoint regprocedure;
BEGIN
 IF current_setting('calibugan.approved_review_transaction',true) IS DISTINCT FROM txid_current()::text THEN
  RAISE EXCEPTION 'Explicit operator decision required for this transaction' USING ERRCODE='42501';
 END IF;
 IF to_regprocedure('calibugan_portal.review_recovery_rows(text,uuid)') IS NULL THEN
  RAISE EXCEPTION 'Install and verify the recovery migration before activation';
 END IF;
 REVOKE ALL ON FUNCTION
  public.calibugan_portal_team(text,text,jsonb),calibugan_portal.team(text,text,jsonb),
  public.calibugan_portal_research(text,text,jsonb),calibugan_portal.research(text,text,jsonb),
  public.calibugan_portal_review(text,text,jsonb),calibugan_portal.review_command(text,text,jsonb)
  FROM PUBLIC,anon;
 GRANT EXECUTE ON FUNCTION
  public.calibugan_portal_team(text,text,jsonb),calibugan_portal.team(text,text,jsonb),
  public.calibugan_portal_research(text,text,jsonb),calibugan_portal.research(text,text,jsonb),
  public.calibugan_portal_review(text,text,jsonb),calibugan_portal.review_command(text,text,jsonb)
  TO authenticated;
 FOREACH endpoint IN ARRAY ARRAY[
  'public.calibugan_portal_team(text,text,jsonb)'::regprocedure,'calibugan_portal.team(text,text,jsonb)'::regprocedure,
  'public.calibugan_portal_research(text,text,jsonb)'::regprocedure,'calibugan_portal.research(text,text,jsonb)'::regprocedure,
  'public.calibugan_portal_review(text,text,jsonb)'::regprocedure,'calibugan_portal.review_command(text,text,jsonb)'::regprocedure
 ] LOOP
  IF NOT has_function_privilege('authenticated',endpoint,'EXECUTE') OR has_function_privilege('anon',endpoint,'EXECUTE') THEN
   RAISE EXCEPTION 'Unexpected permissions on %. Activation refused.',endpoint;
  END IF;
 END LOOP;
 PERFORM set_config('calibugan.approved_review_transaction','',true);
END $unlock_review$;
