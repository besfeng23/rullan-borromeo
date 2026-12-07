BEGIN;
SET LOCAL search_path TO legal_platform, pg_catalog;
-- The private control center and a firm deployment each receive their own login.
-- Only the database provisioner can create logins or grant membership in this role.
CREATE OR REPLACE FUNCTION plane() RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE
  WHEN session_user='legal_platform_owner_app' AND current_setting('lp.plane',true)<>'provider' THEN ''
  WHEN session_user='legal_platform_office_app' AND current_setting('lp.plane',true) NOT IN ('office','resolve') THEN ''
  WHEN session_user='legal_platform_site_app' AND current_setting('lp.plane',true) NOT IN ('intake','resolve') THEN ''
  ELSE current_setting('lp.plane',true) END
$$;
CREATE OR REPLACE FUNCTION has_role(wanted text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 SELECT plane()='office' AND EXISTS(SELECT 1 FROM memberships m WHERE scoped(m.firm) AND m.actor=principal() AND m.active AND m.roles && wanted)
$$;
CREATE OR REPLACE FUNCTION assigned(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,legal_platform,pg_temp AS $$
 SELECT plane()='office' AND EXISTS(SELECT 1 FROM assignments a JOIN memberships m USING(firm,actor) WHERE scoped(a.firm) AND a.actor=principal() AND a.matter=target AND m.active)
$$;
INSERT INTO schema_version VALUES(2);
COMMIT;
