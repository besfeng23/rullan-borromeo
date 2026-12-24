-- Phase 0: Official 2027 Philippine Holiday Calendar (Proclamation No. 1427, s. 2026)
INSERT INTO nomothea_portal.ph_calendar_versions (
  version_code,
  calendar_year,
  source_name,
  source_url,
  published_date,
  is_active,
  notes
)
VALUES (
  'PH-2027-v1',
  2027,
  'Proclamation No. 1427, s. 2026 (Malacañang, signed September 8, 2026)',
  'https://newsinfo.inquirer.net/2303491/list-holidays-special-non-working-days-for-2027',
  DATE '2026-09-08',
  true,
  'Nationwide regular holidays (10), special non-working days (8), and special working day (1: Feb 25 EDSA) for 2027 per Proclamation No. 1427. Eid''l Fitr and Eid''l Adha will be added via separate presidential proclamations once issued by Malacañang upon NCMF recommendation.'
)
ON CONFLICT (version_code) DO UPDATE
SET
  source_name = EXCLUDED.source_name,
  source_url = EXCLUDED.source_url,
  published_date = EXCLUDED.published_date,
  is_active = true,
  notes = EXCLUDED.notes;

WITH cal AS (
  SELECT id FROM nomothea_portal.ph_calendar_versions WHERE version_code = 'PH-2027-v1'
),
entries(entry_date, name, entry_type, affects_working_days, affects_calendar_days, source_citation) AS (
  VALUES
    (DATE '2027-01-01', 'New Year''s Day', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-02-06', 'Chinese New Year', 'special_non_working_day', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-02-25', 'EDSA People Power Revolution Anniversary', 'special_working_day', false, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-03-25', 'Maundy Thursday', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-03-26', 'Good Friday', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-03-27', 'Black Saturday', 'special_non_working_day', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-04-09', 'Araw ng Kagitingan (Day of Valor)', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-05-01', 'Labor Day', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-06-12', 'Independence Day', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-08-21', 'Ninoy Aquino Day', 'special_non_working_day', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-08-30', 'National Heroes Day', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-11-01', 'All Saints'' Day', 'special_non_working_day', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-11-02', 'All Souls'' Day', 'special_non_working_day', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-11-30', 'Bonifacio Day', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-12-08', 'Feast of the Immaculate Conception of Mary', 'special_non_working_day', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-12-24', 'Christmas Eve', 'special_non_working_day', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-12-25', 'Christmas Day', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-12-30', 'Rizal Day', 'regular_holiday', true, false, 'Proclamation No. 1427, s. 2026'),
    (DATE '2027-12-31', 'Last Day of the Year', 'special_non_working_day', true, false, 'Proclamation No. 1427, s. 2026')
)
INSERT INTO nomothea_portal.ph_calendar_entries (
  calendar_version_id,
  entry_date,
  name,
  entry_type,
  jurisdiction_scope,
  affected_agency,
  affects_working_days,
  affects_calendar_days,
  source_citation
)
SELECT
  cal.id,
  e.entry_date,
  e.name,
  e.entry_type,
  'nationwide',
  NULL,
  e.affects_working_days,
  e.affects_calendar_days,
  e.source_citation
FROM cal
CROSS JOIN entries e
WHERE NOT EXISTS (
  SELECT 1
  FROM nomothea_portal.ph_calendar_entries existing
  WHERE existing.calendar_version_id = cal.id
    AND existing.entry_date = e.entry_date
    AND existing.name = e.name
);
