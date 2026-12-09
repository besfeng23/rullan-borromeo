BEGIN;
-- Disable new submissions without deleting received inquiries, imported matters or audit.
UPDATE calibugan_portal.public_inquiry_settings SET active=false;
REVOKE EXECUTE ON FUNCTION public.calibugan_public_inquiry_submit(text,uuid,jsonb,text,text) FROM anon,authenticated;
COMMIT;
