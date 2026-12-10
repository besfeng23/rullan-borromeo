-- A separate, deliberate release operation. Require explicit confirmation in
-- this same transaction. This guard alone does not authorize an operator.
DO $unlock_review$
DECLARE endpoint regprocedure;
BEGIN
 IF current_setting('calibugan.approved_review_transaction',true) IS DISTINCT FROM txid_current()::text THEN
  RAISE EXCEPTION 'Explicit operator decision required for this transaction' USING ERRCODE='42501';
 END IF;
 IF to_regprocedure('calibugan_portal.current_session_for(uuid,uuid,text)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='calibugan_portal.document_object_leases'::regclass
       AND attname='owner_session_id' AND NOT attisdropped) THEN
   RAISE EXCEPTION 'Current session checks are required before activation' USING ERRCODE='55000';
 END IF;
 -- A superseded gate can retain its old signature. Pin the reviewed SQL bodies
 -- and security context so a baseline replay cannot silently undo revocation.
 IF EXISTS (
  SELECT FROM (VALUES
   ('calibugan_portal.verified_account()','f7bdb4d2c4fcf4ad3b09c4e037503ea4259ad260a75d86737050964ed9cda203'),
   ('calibugan_portal.current_session_for(uuid,uuid,text)','e547e905c84f9991e34ad2d4786c89b991fa7353ac1a4f887a2890faf86905ce'),
   ('calibugan_portal.mfa()','b9be3ee01c8abb7696ce4ff0b01329eb4af57b6f06dcef3ba6e671381d3e8c94'),
   ('calibugan_portal.document_actor_lease_active(calibugan_portal.document_object_leases)','0f5c2322d5b50c991b2062fb600a44f650722698333dadaff1d973489cf2b1c7'),
   ('calibugan_portal.can_document_machine(text)','fb586f10e611d70ead833f752322c4210a32318ce56328ca12a4b24f22220b9f')
  ) AS required(signature,body_hash)
  LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(required.signature)
  WHERE p.oid IS NULL OR NOT p.prosecdef OR p.provolatile<>'s'
    OR NOT coalesce(p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp'],false)
    OR encode(pg_catalog.sha256(convert_to(p.prosrc,'UTF8')),'hex')<>required.body_hash
 ) THEN RAISE EXCEPTION 'Session policy drift. Reconcile before enabling review.' USING ERRCODE='55000'; END IF;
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
