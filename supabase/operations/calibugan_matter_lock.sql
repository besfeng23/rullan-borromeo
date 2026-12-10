-- May be run repeatedly by the migration owner. One atomic statement.
-- This denies both RPC and direct function calls without deleting any rows.
DO $lock_review$
DECLARE endpoint regprocedure;
BEGIN
 REVOKE ALL ON FUNCTION
  public.calibugan_portal_team(text,text,jsonb),calibugan_portal.team(text,text,jsonb),
  public.calibugan_portal_research(text,text,jsonb),calibugan_portal.research(text,text,jsonb),
  public.calibugan_portal_review(text,text,jsonb),calibugan_portal.review_command(text,text,jsonb)
  FROM PUBLIC,anon,authenticated;
 FOREACH endpoint IN ARRAY ARRAY[
  'public.calibugan_portal_team(text,text,jsonb)'::regprocedure,'calibugan_portal.team(text,text,jsonb)'::regprocedure,
  'public.calibugan_portal_research(text,text,jsonb)'::regprocedure,'calibugan_portal.research(text,text,jsonb)'::regprocedure,
  'public.calibugan_portal_review(text,text,jsonb)'::regprocedure,'calibugan_portal.review_command(text,text,jsonb)'::regprocedure
 ] LOOP
  IF has_function_privilege('authenticated',endpoint,'EXECUTE') OR has_function_privilege('anon',endpoint,'EXECUTE') THEN
   RAISE EXCEPTION 'Unexpected inherited access on %. Stop activation and inspect database roles.',endpoint;
  END IF;
 END LOOP;
END $lock_review$;
