import { readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const MIGRATION_RX = /^(\d{14})_([a-z0-9_]+)\.sql$/;

export const REQUIRED_MIGRATION_VERSIONS = [
  "20261208045908",
  "20261208082517",
  "20261209012104",
  "20261209012125",
  "20261209012157",
  "20261209061842",
  "20261209083045",
  "20261211080122",
  "20261211083228",
  "20261211092641",
  "20261211114658",
  "20261211114945",
  "20261217001846",
  "20261223103805",
  "20261223103825",
  "20261223103901",
  "20261223103916",
  "20261223103932",
  "20261223104003",
  "20261224035358",
  "20261224035500",
  "20261224060408",
  "20261224060713",
  "20261224060812",
  "20261224060923",
  "20261224061024",
  "20261228090000",
];

export async function verifyLocalMigrations(dirUrl = new URL("../supabase/migrations/", import.meta.url)) {
  const entries = (await readdir(dirUrl)).filter((f) => f.endsWith(".sql")).sort();
  const versions = [];
  const seen = new Set();
  const errors = [];

  for (const file of entries) {
    const match = MIGRATION_RX.exec(file);
    if (!match) {
      errors.push(`Invalid migration filename format: ${file}`);
      continue;
    }
    const version = match[1];
    if (seen.has(version)) errors.push(`Duplicate migration version: ${version}`);
    seen.add(version);
    versions.push(version);
  }

  for (const required of REQUIRED_MIGRATION_VERSIONS) {
    if (!seen.has(required)) errors.push(`Missing required migration version: ${required}`);
  }

  const sorted = [...versions].sort();
  if (JSON.stringify(versions) !== JSON.stringify(sorted)) {
    errors.push("Migration versions are not monotonically sorted.");
  }

  return { ok: errors.length === 0, count: versions.length, versions, errors };
}

export async function verifyDatabaseConstraints(queryFn) {
  const errors = [];

  const defaults = await queryFn(`
    SELECT table_name, column_name, column_default
    FROM information_schema.columns
    WHERE table_schema = 'nomothea_portal'
      AND ((table_name = 'public_inquiries' AND column_name = 'intake_practice')
        OR (table_name = 'discovery_plan_sections' AND column_name = 'plan_key'))
  `);

  const defMap = Object.fromEntries(
    defaults.rows.map((r) => [`${r.table_name}.${r.column_name}`, r.column_default]),
  );

  if (!String(defMap["public_inquiries.intake_practice"] || "").includes("'rullan-borromeo'")) {
    errors.push(`public_inquiries.intake_practice default mismatch: ${defMap["public_inquiries.intake_practice"]}`);
  }
  if (!String(defMap["discovery_plan_sections.plan_key"] || "").includes("'nomothea-rullan-borromeo-v1'")) {
    errors.push(`discovery_plan_sections.plan_key default mismatch: ${defMap["discovery_plan_sections.plan_key"]}`);
  }

  const anonExec = await queryFn(`
    SELECT count(*)::int AS count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'nomothea_portal'
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
  `);
  if ((anonExec.rows[0]?.count ?? -1) !== 0) {
    errors.push(`Expected 0 nomothea_portal functions executable by anon, found ${anonExec.rows[0]?.count}`);
  }

  return { ok: errors.length === 0, errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = await verifyLocalMigrations();
  if (!local.ok) {
    console.error(JSON.stringify(local, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify({ localMigrations: local.count, status: "ok" }));
}
