-- ============================================================================
-- Nomothea: Restore Explicit Authenticated EXECUTE Grants on nomothea_portal.*
-- Forward-only, additive, idempotent.
--
-- Root cause: Section 9 of 20270102055149_nomothea_prod_readiness_remediation.sql
-- revoked EXECUTE from PUBLIC and anon across nomothea_portal.* functions.
-- Because public.nomothea_* wrappers are SECURITY INVOKER and earlier Phase 1-4.5
-- migrations only granted EXECUTE on public.nomothea_* (relying on default PUBLIC
-- EXECUTE on nomothea_portal.*), logged-in roles received:
--   "permission denied for function client_draft_list" (and other portal RPCs).
--
-- Fix: Explicitly grant EXECUTE to authenticated & service_role on every
-- nomothea_portal.* function invoked by an authenticated SECURITY INVOKER
-- public.* wrapper and on core RLS/auth helpers, while keeping PUBLIC & anon
-- revoked and keeping file_scan_verdict strictly service_role-only.
-- ============================================================================

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT np.oid::regprocedure AS sig
    FROM pg_proc pp
    JOIN pg_namespace pn ON pn.oid = pp.pronamespace
    JOIN pg_proc np ON np.pronamespace = 'nomothea_portal'::regnamespace
    WHERE pn.nspname = 'public'
      AND NOT pp.prosecdef
      AND has_function_privilege('authenticated', pp.oid, 'EXECUTE')
      AND pp.prosrc ~ ('nomothea_portal\.' || np.proname || '\s*\(')
      AND np.prorettype <> 'trigger'::regtype
      AND np.proname <> 'file_scan_verdict'
  LOOP
    EXECUTE 'REVOKE EXECUTE ON FUNCTION ' || r.sig || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || r.sig || ' TO authenticated, service_role';
  END LOOP;

  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'nomothea_portal'
      AND p.proname IN (
        'mfa', 'can_author', 'can_receive', 'recipients',
        'is_managing_partner', 'is_firm_lawyer', 'is_secretary',
        'can_manage_intake', 'can_access_matter', 'can_approve_deadline',
        'can_publish_release', 'can_sign_or_approve_doc', 'can_access_client_matter'
      )
  LOOP
    EXECUTE 'REVOKE EXECUTE ON FUNCTION ' || r.sig || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || r.sig || ' TO authenticated, service_role';
  END LOOP;
END $$;

-- Re-assert strict service_role-only lock on file_scan_verdict
REVOKE ALL ON FUNCTION nomothea_portal.file_scan_verdict(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION nomothea_portal.file_scan_verdict(text, uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.nomothea_file_scan_verdict(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nomothea_file_scan_verdict(text, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
