BEGIN;
-- Disable this read-only capability without changing any business record.
REVOKE ALL ON FUNCTION public.calibugan_portal_export_matter(text,uuid),
 calibugan_portal.export_matter(text,uuid) FROM authenticated,PUBLIC,anon;
COMMIT;

