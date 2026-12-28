BEGIN;
-- Disable this read-only capability without changing any business record.
REVOKE ALL ON FUNCTION public.nomothea_portal_export_matter(text,uuid),
 nomothea_portal.export_matter(text,uuid) FROM authenticated,PUBLIC,anon;
COMMIT;
