BEGIN;
SET LOCAL search_path TO legal_platform, pg_catalog;
-- Additive migration: legacy records, releases and session identifiers remain intact.
CREATE TABLE practice_settings (
 firm uuid PRIMARY KEY REFERENCES firms(id), data jsonb NOT NULL DEFAULT '{}'::jsonb,
 CHECK (jsonb_typeof(data)='object')
);
CREATE TABLE inquiry_details (
 firm uuid NOT NULL, inquiry uuid NOT NULL, details jsonb NOT NULL, consent_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(firm,inquiry), FOREIGN KEY(firm,inquiry) REFERENCES inquiries(firm,id)
);
CREATE TABLE practice_ledger (
 firm uuid NOT NULL, matter uuid NOT NULL, id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('fee','expense')), category text NOT NULL, description text NOT NULL,
 centavos bigint NOT NULL CHECK(centavos>0 AND centavos<=100000000000),
 state text NOT NULL CHECK(state IN ('draft','approved','paid')),
 payment_method text NOT NULL DEFAULT '', proof_reference text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(firm,matter,id), FOREIGN KEY(firm,matter) REFERENCES matters
);
CREATE TABLE practice_research (
 firm uuid NOT NULL, matter uuid NOT NULL, id uuid NOT NULL, title text NOT NULL, url text NOT NULL, note text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(firm,matter,id), FOREIGN KEY(firm,matter) REFERENCES matters
);
ALTER TABLE work_items DROP CONSTRAINT work_items_kind_check;
ALTER TABLE work_items ADD CONSTRAINT work_items_kind_check CHECK(kind IN ('task','deadline','callback','folder','note','contact','hearing','appointment'));
ALTER TABLE releases ADD COLUMN release_kind text NOT NULL DEFAULT 'update' CHECK(release_kind IN ('update','milestone','statement','document')),
 ADD COLUMN snapshot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(snapshot)='object');
CREATE TABLE released_documents (
 firm uuid NOT NULL, release_id uuid NOT NULL, name text NOT NULL, mime text NOT NULL, content text NOT NULL, encoding text NOT NULL DEFAULT 'text' CHECK(encoding IN ('text','base64')),
 PRIMARY KEY(firm,release_id), FOREIGN KEY(firm,release_id) REFERENCES releases(firm,id),
 CHECK(length(content)<=14000000)
);
ALTER TABLE practice_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inquiry_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE practice_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE practice_research ENABLE ROW LEVEL SECURITY;
ALTER TABLE released_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON practice_settings,inquiry_details,practice_ledger,practice_research,released_documents FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON practice_settings,practice_ledger,practice_research TO legal_platform_runtime;
GRANT SELECT ON inquiry_details TO legal_platform_runtime;
GRANT INSERT,SELECT ON released_documents TO legal_platform_runtime;
CREATE POLICY lawyer_settings ON practice_settings USING(plane()='office' AND scoped(firm) AND has_role(ARRAY['lawyer'])) WITH CHECK(plane()='office' AND scoped(firm) AND has_role(ARRAY['lawyer']));
CREATE POLICY staff_inquiry_details ON inquiry_details FOR SELECT USING(plane()='office' AND scoped(firm) AND has_role(ARRAY['lawyer','coordinator']));
CREATE POLICY lawyer_ledger ON practice_ledger USING(plane()='office' AND scoped(firm) AND assigned(matter) AND has_role(ARRAY['lawyer'])) WITH CHECK(plane()='office' AND scoped(firm) AND assigned(matter) AND has_role(ARRAY['lawyer']));
CREATE POLICY lawyer_research ON practice_research USING(plane()='office' AND scoped(firm) AND assigned(matter) AND has_role(ARRAY['lawyer','associate'])) WITH CHECK(plane()='office' AND scoped(firm) AND assigned(matter) AND has_role(ARRAY['lawyer','associate']));
-- A download is additionally checked against the exact recipient by the office action.
CREATE POLICY document_snapshot_read ON released_documents FOR SELECT USING(plane()='office' AND scoped(firm) AND EXISTS(SELECT 1 FROM releases r WHERE r.firm=released_documents.firm AND r.id=released_documents.release_id AND NOT r.revoked AND ((has_role(ARRAY['lawyer']) AND assigned(r.matter)) OR (r.audience='client' AND r.recipient=current_setting('lp.email',true)))));
CREATE POLICY document_snapshot_write ON released_documents FOR INSERT WITH CHECK(plane()='office' AND scoped(firm) AND has_role(ARRAY['lawyer']) AND EXISTS(SELECT 1 FROM releases r WHERE r.firm=released_documents.firm AND r.id=released_documents.release_id AND assigned(r.matter)));
CREATE FUNCTION preview_identity(target uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 SELECT CASE WHEN plane()='resolve' AND scoped(target) AND EXISTS(SELECT 1 FROM firms WHERE id=target AND status='active') THEN
 COALESCE((SELECT jsonb_build_object('mode',CASE WHEN data->>'mode'='firm' THEN 'firm' ELSE 'solo' END,'name',CASE WHEN data->>'mode'='firm' THEN COALESCE(data->>'firmName','') ELSE '' END,'displayCredentials',COALESCE(data->'displayCredentials','false'::jsonb)) FROM practice_settings WHERE firm=target),'{}'::jsonb) ELSE '{}'::jsonb END
$$;
REVOKE ALL ON FUNCTION preview_identity(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION preview_identity(uuid) TO legal_platform_runtime;
CREATE FUNCTION record_inquiry_details(target uuid, receipt uuid, req uuid, payload jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
DECLARE prior jsonb;
BEGIN
 IF plane() IS DISTINCT FROM 'intake' OR scoped(target) IS DISTINCT FROM true OR NOT EXISTS(SELECT 1 FROM inquiries WHERE firm=target AND id=receipt AND request_id=req) THEN RAISE EXCEPTION 'Inquiry unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO inquiry_details(firm,inquiry,details) VALUES(target,receipt,payload) ON CONFLICT DO NOTHING;
 SELECT details INTO prior FROM inquiry_details WHERE firm=target AND inquiry=receipt;
 IF prior IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Request mismatch' USING ERRCODE='23505'; END IF;
END $$;
REVOKE ALL ON FUNCTION record_inquiry_details(uuid,uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_inquiry_details(uuid,uuid,uuid,jsonb) TO legal_platform_runtime;
INSERT INTO schema_version VALUES(4);
COMMIT;
