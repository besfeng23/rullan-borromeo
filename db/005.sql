BEGIN;
SET LOCAL search_path TO legal_platform,pg_catalog;

-- Only additive changes to the upstream cumulative v4 dataset. No re-seeding and no key changes.
ALTER TABLE releases ADD COLUMN kind text NOT NULL DEFAULT 'update' CHECK(kind IN ('update','document','milestone','fee')),
 ADD COLUMN title text NOT NULL DEFAULT '', ADD COLUMN matter_label text NOT NULL DEFAULT '', ADD COLUMN stage_label text NOT NULL DEFAULT '', ADD COLUMN source_id uuid, ADD COLUMN release_date date, ADD COLUMN binary_snapshot boolean NOT NULL DEFAULT false;
-- Preserve all original grant records and their immutable release-only snapshots.
UPDATE releases SET kind=CASE release_kind WHEN 'statement' THEN 'fee' ELSE release_kind END,
 matter_label=left(coalesce(snapshot->>'summary',''),140),stage_label=left(coalesce(snapshot->>'stage',''),100),
 title=CASE release_kind WHEN 'document' THEN left(coalesce(snapshot->>'name','Approved document'),180)
 WHEN 'milestone' THEN 'Confirmed milestone' WHEN 'statement' THEN 'Approved fee statement' ELSE '' END;
UPDATE releases r SET binary_snapshot=true WHERE release_kind='document' AND EXISTS(SELECT 1 FROM released_documents d WHERE d.firm=r.firm AND d.release_id=r.id);
-- Never surface unconfirmed, malformed or superseded milestone metadata during upgrade.
UPDATE releases r SET source_id=w.id,release_date=w.due FROM work_items w WHERE r.release_kind='milestone' AND w.firm=r.firm AND w.matter=r.matter AND w.id::text=r.snapshot->>'sourceId' AND w.kind IN('deadline','hearing','appointment') AND w.status IN('confirmed','done') AND w.due::text=r.snapshot->>'date';
UPDATE releases SET revoked=true WHERE (kind='milestone' AND (source_id IS NULL OR release_date IS NULL)) OR (kind='document' AND NOT binary_snapshot);
ALTER TABLE releases ADD CONSTRAINT typed_release CHECK (
 revoked IS TRUE OR (kind='update' AND source_id IS NULL AND release_date IS NULL)
 OR (audience='client' AND ((kind='document' AND (source_id IS NOT NULL OR binary_snapshot) AND release_date IS NULL)
 OR (kind='milestone' AND source_id IS NOT NULL AND release_date IS NOT NULL)
 OR (kind='fee' AND source_id IS NULL AND release_date IS NULL))));
CREATE INDEX active_client_releases ON releases(firm,recipient,created_at DESC) WHERE audience='client' AND NOT revoked;
ALTER TABLE practice_settings ADD COLUMN settings jsonb NOT NULL DEFAULT '{}';
UPDATE practice_settings SET settings=jsonb_strip_nulls(jsonb_build_object(
 'mode',CASE WHEN data->>'mode'='firm' THEN 'firm' ELSE 'solo' END,
 'credentialsOptIn',data->'displayCredentials'='true'::jsonb,'firmName',data->>'firmName',
 'address',data->>'officeAddress','contact',coalesce(nullif(data->>'officialEmail',''),data->>'phone'),
 'ibp',data->>'ibpOR','ibpChapter',data->>'ibpChapter','ptr',data->>'ptrNo','ptrDate',data->>'ptrIssued',
 'mcle',data->>'mcleNo','notarial',data->>'notarialSerial','notarialExpiry',data->>'notarialExpiry',
 'confirmed','[]'::jsonb));
ALTER TABLE practice_ledger ADD COLUMN label text NOT NULL DEFAULT '', ADD COLUMN proof_source text NOT NULL DEFAULT '',
 ADD COLUMN proof jsonb, ALTER COLUMN description SET DEFAULT '', ALTER COLUMN state SET DEFAULT 'draft';
UPDATE practice_ledger SET label=description,proof_source=payment_method;
-- Defense in depth: even an office-role SELECT by an unassigned sample
-- client may not enumerate another recipient's release or counsel's rationale.
CREATE POLICY release_recipient_projection ON releases AS RESTRICTIVE FOR SELECT USING
 (has_role(ARRAY['admin']) OR (has_role(ARRAY['lawyer']) AND assigned(matter)) OR
 (revoked IS FALSE AND recipient=nullif(current_setting('lp.email',true),'') AND
  ((audience='client' AND kind IN ('update','document','milestone','fee')) OR (audience='finance' AND has_role(ARRAY['finance'])))));
CREATE POLICY counsel_decisions_read ON decisions AS RESTRICTIVE FOR SELECT USING(has_role(ARRAY['lawyer','coordinator']));
-- Project public-safe scalars here. NO signature particulars, contact info, unconfirmed
-- practice name, research or private financial material can be fetched by public entry.
CREATE FUNCTION public_practice(target uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 SELECT jsonb_build_object('mode',CASE WHEN settings->>'mode'='firm' THEN 'firm' ELSE 'solo' END,
 'firmName',CASE WHEN settings->>'mode'='firm' AND coalesce(settings->'confirmed','[]') ? 'firmName' THEN settings->>'firmName' ELSE '' END,
 'credentialsOptIn',settings->'credentialsOptIn'='true'::jsonb,
 'roll',CASE WHEN settings->'credentialsOptIn'='true'::jsonb AND coalesce(settings->'confirmed','[]') ? 'roll' THEN settings->>'roll' ELSE '' END)
 FROM practice_settings WHERE firm=target AND scoped(target) AND plane()='intake'
 $$;
REVOKE ALL ON FUNCTION public_practice(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_practice(uuid) TO legal_platform_runtime;

-- Changing the date/source or taking a confirmed milestone out of the confirmed
-- state retracts already-released date snapshots in the same transaction.
CREATE FUNCTION retract_milestone() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 BEGIN
 IF OLD.status='confirmed' AND ((NEW.due,NEW.source) IS DISTINCT FROM (OLD.due,OLD.source) OR NEW.status NOT IN ('confirmed','done')) THEN
 UPDATE releases SET revoked=true WHERE firm=OLD.firm AND matter=OLD.matter AND kind='milestone' AND source_id=OLD.id AND NOT revoked;
 END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION retract_milestone() FROM PUBLIC;
CREATE TRIGGER milestone_change AFTER UPDATE OF due,source,status ON work_items FOR EACH ROW EXECUTE FUNCTION retract_milestone();
DO $upgrade$
BEGIN
 IF to_regclass('public.demo_session') IS NOT NULL THEN
  ALTER TABLE public.demo_session ADD COLUMN IF NOT EXISTS client_email text NOT NULL DEFAULT 'client@example.test';
 END IF;
END $upgrade$;
INSERT INTO schema_version VALUES(5);
COMMIT;
