BEGIN;
-- A safe pause retains identities, original bytes, immutable evidence, and the
-- activated clean gate. Never restore old direct-read or mark-clean privileges.
UPDATE calibugan_portal.document_storage_policy SET uploads_enabled=false;
INSERT INTO calibugan_portal.document_storage_events(actor_id,event,details)
 VALUES('00000000-0000-0000-0000-000000000000','uploads.paused',jsonb_build_object('reason','operator_rollback'));
COMMIT;
