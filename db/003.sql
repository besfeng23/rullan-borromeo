BEGIN;
SET LOCAL search_path TO legal_platform, pg_catalog;
ALTER TABLE matters ADD COLUMN file_ref text NOT NULL DEFAULT '', ADD COLUMN category text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX matter_ref_per_firm ON matters(firm,file_ref) WHERE file_ref<>'';
ALTER TABLE work_items ADD COLUMN scheduled_start time, ADD COLUMN scheduled_end time,
 ADD COLUMN checklist jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(checklist)='array' AND jsonb_array_length(checklist)<=12),
 ADD COLUMN next_step text NOT NULL DEFAULT '',
 ADD CONSTRAINT schedule_range CHECK ((scheduled_start IS NULL AND scheduled_end IS NULL) OR (due IS NOT NULL AND scheduled_start IS NOT NULL AND scheduled_end IS NOT NULL AND scheduled_end>scheduled_start));
CREATE TABLE working_documents(
 firm uuid NOT NULL, matter uuid NOT NULL, id uuid NOT NULL, name text NOT NULL, body text NOT NULL,
 review_note text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
 created_by text NOT NULL, PRIMARY KEY(firm,matter,id), FOREIGN KEY(firm,matter) REFERENCES matters,
 FOREIGN KEY(firm,created_by) REFERENCES memberships
);
ALTER TABLE working_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON working_documents FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON working_documents TO legal_platform_runtime;
CREATE POLICY assigned_working_documents ON working_documents
 USING (plane()='office' AND scoped(firm) AND assigned(matter) AND has_role(ARRAY['lawyer','associate']))
 WITH CHECK (plane()='office' AND scoped(firm) AND assigned(matter) AND has_role(ARRAY['lawyer','associate']));
INSERT INTO schema_version VALUES(3);
COMMIT;
