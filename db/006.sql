BEGIN;
SET LOCAL search_path TO legal_platform,pg_catalog;
CREATE TABLE intake_followups (
 firm uuid NOT NULL,
 inquiry uuid NOT NULL,
 assignee text NOT NULL,
 due_on date,
 state text NOT NULL CHECK (state IN ('scheduled','replied')),
 updated_by text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (firm,inquiry),
 FOREIGN KEY (firm,inquiry) REFERENCES inquiries(firm,id),
 FOREIGN KEY (firm,assignee) REFERENCES memberships(firm,actor),
 CHECK (state='replied' OR due_on IS NOT NULL)
);
ALTER TABLE intake_followups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON intake_followups FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON intake_followups TO legal_platform_runtime;
CREATE POLICY intake_followup_read ON intake_followups FOR SELECT
 USING (plane()='office' AND scoped(firm) AND has_role(ARRAY['lawyer','coordinator']));
CREATE POLICY intake_followup_insert ON intake_followups FOR INSERT
 WITH CHECK (plane()='office' AND scoped(firm) AND has_role(ARRAY['lawyer','coordinator']) AND updated_by=principal());
CREATE POLICY intake_followup_update ON intake_followups FOR UPDATE
 USING (plane()='office' AND scoped(firm) AND has_role(ARRAY['lawyer','coordinator']))
 WITH CHECK (plane()='office' AND scoped(firm) AND has_role(ARRAY['lawyer','coordinator']) AND updated_by=principal());
INSERT INTO schema_version VALUES(6);
COMMIT;
