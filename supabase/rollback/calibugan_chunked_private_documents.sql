BEGIN;
-- Stop new chunk writes without deleting originals, parts, releases or their audit.
-- Existing authenticated reads and pending-upload cancellation remain available.
CREATE OR REPLACE FUNCTION calibugan_portal.document_uploads_enabled() RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$ SELECT false $$;
REVOKE ALL ON FUNCTION calibugan_portal.document_uploads_enabled() FROM PUBLIC,anon,authenticated;
COMMIT;
