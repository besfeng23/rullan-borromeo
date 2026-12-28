DO $$
DECLARE
  fn_def text;
  updated_def text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO fn_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'nomothea_portal' AND p.proname = 'resource_change_inline';

  IF fn_def IS NOT NULL AND fn_def LIKE '%calibugan-file-quota:%' THEN
    updated_def := replace(fn_def, 'calibugan-file-quota:', 'nomothea-file-quota:');
    EXECUTE updated_def;
  END IF;
END
$$;
