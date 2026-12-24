-- Forward-only, idempotent Nomothea schema cutover, 36 public RPC wrapper renames,
-- trigger search_path pinning, and RLS initplan optimization (PostgreSQL 17).

DO $$
DECLARE
  r record;
  new_name text;
  fn_def text;
  updated_def text;
BEGIN
  -- 1. Rename schema calibugan_portal -> nomothea_portal (preserves all tables, data, OIDs, RLS)
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'calibugan_portal')
     AND NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'nomothea_portal') THEN
    EXECUTE 'ALTER SCHEMA calibugan_portal RENAME TO nomothea_portal';
  END IF;

  -- 2. Rename all public.calibugan_* RPC wrappers -> public.nomothea_* (preserves OIDs & ACL grants)
  FOR r IN
    SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'calibugan\_%' ESCAPE '\'
    ORDER BY p.proname
  LOOP
    new_name := regexp_replace(r.proname, '^calibugan_', 'nomothea_');
    EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I', r.proname, r.args, new_name);
  END LOOP;

  -- 3. Rename legacy audit trigger on nomothea_portal.releases
  IF EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'nomothea_portal' AND c.relname = 'releases' AND t.tgname = 'calibugan_portal_audit'
  ) THEN
    EXECUTE 'ALTER TRIGGER calibugan_portal_audit ON nomothea_portal.releases RENAME TO nomothea_portal_audit';
  END IF;

  -- 4. Rewrite schema & legacy literal strings inside all function bodies and search_path configs
  FOR r IN
    SELECT p.oid, n.nspname, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('nomothea_portal', 'public')
      AND (
        p.prosrc ~* 'calibugan'
        OR array_to_string(p.proconfig, ',') ~* 'calibugan'
      )
    ORDER BY n.nspname, p.proname
  LOOP
    fn_def := pg_get_functiondef(r.oid);
    updated_def := regexp_replace(fn_def, '\mcalibugan_portal\M', 'nomothea_portal', 'g');
    updated_def := replace(updated_def, '''calibugan-matter-recovery''', '''nomothea-matter-recovery''');
    updated_def := replace(updated_def, '''calibugan-document-budget''', '''nomothea-document-budget''');
    updated_def := replace(updated_def, '''calibugan-file-quota''', '''nomothea-file-quota''');
    updated_def := replace(updated_def, 'calibugan-file-quota:', 'nomothea-file-quota:');
    updated_def := replace(updated_def, '''calibugan-public-inquiry-admission''', '''nomothea-public-inquiry-admission''');
    updated_def := replace(updated_def, 'practice = ''calibugan''', 'practice = ''nomothea''');
    updated_def := replace(updated_def, '(''calibugan'',', '(''nomothea'',');
    IF updated_def <> fn_def THEN
      EXECUTE updated_def;
    END IF;
  END LOOP;

  -- 5. Pin search_path on all 4 mutable trigger functions
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'nomothea_portal'
      AND p.proname IN (
        'block_audit_delete',
        'protect_issued_daily_order',
        'stamp_daily_order_hash',
        'stamp_deadline_payload_hash'
      )
  LOOP
    EXECUTE format(
      'ALTER FUNCTION nomothea_portal.%I(%s) SET search_path = pg_catalog, nomothea_portal, pg_temp',
      r.proname, r.args
    );
  END LOOP;
END
$$;

-- 6. Optimize auth_rls_initplan on memberships and releases RLS policies
DROP POLICY IF EXISTS membership_self ON nomothea_portal.memberships;
CREATE POLICY membership_self ON nomothea_portal.memberships
  FOR SELECT TO authenticated
  USING (nomothea_portal.mfa() AND user_id = (SELECT auth.uid()) AND active);

DROP POLICY IF EXISTS release_create ON nomothea_portal.releases;
CREATE POLICY release_create ON nomothea_portal.releases
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = (SELECT auth.uid())
    AND revoked_at IS NULL
    AND nomothea_portal.can_author(scope)
    AND nomothea_portal.can_receive(scope, recipient_id)
  );

DROP POLICY IF EXISTS release_read ON nomothea_portal.releases;
CREATE POLICY release_read ON nomothea_portal.releases
  FOR SELECT TO authenticated
  USING (
    nomothea_portal.mfa()
    AND (
      (recipient_id = (SELECT auth.uid()) AND revoked_at IS NULL AND nomothea_portal.can_receive(scope, (SELECT auth.uid())))
      OR (author_id = (SELECT auth.uid()) AND nomothea_portal.can_author(scope))
    )
  );

DROP POLICY IF EXISTS release_revoke ON nomothea_portal.releases;
CREATE POLICY release_revoke ON nomothea_portal.releases
  FOR UPDATE TO authenticated
  USING (author_id = (SELECT auth.uid()) AND revoked_at IS NULL AND nomothea_portal.can_author(scope))
  WITH CHECK (author_id = (SELECT auth.uid()) AND revoked_at IS NOT NULL AND nomothea_portal.can_author(scope));
