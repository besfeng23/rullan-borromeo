BEGIN;
SET LOCAL search_path TO legal_platform,pg_catalog;
CREATE TABLE matter_google_links (
 firm uuid NOT NULL,
 matter uuid NOT NULL,
 id uuid NOT NULL,
 google_id text NOT NULL CHECK (google_id ~ '^[A-Za-z0-9_-]{10,180}$'),
 kind text NOT NULL CHECK (kind IN ('document','spreadsheets','presentation','file','folder')),
 title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
 url text NOT NULL CHECK (length(url)<=1600),
 added_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (firm,id),
 UNIQUE (firm,matter,google_id),
 FOREIGN KEY(firm,matter) REFERENCES matters(firm,id),
 FOREIGN KEY(firm,added_by) REFERENCES memberships(firm,actor)
);
ALTER TABLE matter_google_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON matter_google_links FROM PUBLIC;
GRANT SELECT,INSERT,DELETE ON matter_google_links TO legal_platform_runtime;
CREATE POLICY google_reference_read ON matter_google_links FOR SELECT
 USING (scoped(firm) AND assigned(matter) AND has_role(ARRAY['lawyer','associate']));
CREATE POLICY google_reference_add ON matter_google_links FOR INSERT
 WITH CHECK (scoped(firm) AND assigned(matter) AND has_role(ARRAY['lawyer','associate']) AND added_by=principal());
CREATE POLICY google_reference_remove ON matter_google_links FOR DELETE
 USING (scoped(firm) AND assigned(matter) AND has_role(ARRAY['lawyer','associate']));
INSERT INTO schema_version VALUES(7);
COMMIT;
