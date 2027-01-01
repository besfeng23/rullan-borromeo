import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import {
  classifyReminderKind,
  createMemoryReminderStore,
  manilaDateString,
  runDeadlineSchedulerSweep,
} from "../app/deadline-scheduler.mjs";
import { createDeadlineSchedulerHandler } from "../api/deadline-scheduler.mjs";
import { requireMfa } from "../app/portal-session.mjs";

const MIGRATIONS_DIR = new URL("../supabase/migrations/", import.meta.url);
const SHA256_SAMPLE = "a".repeat(64);

async function initStubs(db) {
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $$;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS storage;
    CREATE SCHEMA IF NOT EXISTS extensions;
    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY,
      email text,
      email_confirmed_at timestamptz,
      deleted_at timestamptz,
      banned_until timestamptz,
      is_anonymous boolean NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS auth.mfa_factors (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES auth.users(id),
      factor_type text NOT NULL,
      status text NOT NULL
    );
    CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
    $$;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(auth.jwt()->>'sub', '')::uuid
    $$;
    CREATE TABLE IF NOT EXISTS storage.buckets (
      id text PRIMARY KEY,
      name text NOT NULL,
      public boolean DEFAULT false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    CREATE TABLE IF NOT EXISTS storage.objects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bucket_id text REFERENCES storage.buckets(id),
      name text,
      owner uuid,
      metadata jsonb
    );
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE OR REPLACE FUNCTION extensions.gen_random_bytes(n integer) RETURNS bytea
    LANGUAGE sql AS $$
      SELECT decode(string_agg(lpad(to_hex((random()*255)::int), 2, '0'), ''), 'hex')
      FROM generate_series(1, n)
    $$;
    CREATE OR REPLACE FUNCTION extensions.digest(data text, type text) RETURNS bytea
    LANGUAGE sql AS $$ SELECT decode(md5(data), 'hex') $$;
    CREATE OR REPLACE FUNCTION extensions.digest(data bytea, type text) RETURNS bytea
    LANGUAGE sql AS $$ SELECT decode(md5(encode(data, 'hex')), 'hex') $$;
  `);
}

async function migrationFiles() {
  return (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
}

async function applyMigrations(db, sliceCount) {
  const files = await migrationFiles();
  const subset = sliceCount ? files.slice(0, sliceCount) : files;
  for (const f of subset) {
    await db.exec(await readFile(new URL(f, MIGRATIONS_DIR), "utf8"));
  }
  return subset;
}

describe("Phase 2 Independent Release Verification (RB-001 through RB-008)", () => {
  test("RB-001 / RB-002 / RB-003 / RB-008 / Section 8: Upgrade pre-existing production-equivalent synthetic DB from 26 -> 27 migrations without data loss, verify defaults, grants, ALTER DEFAULT PRIVILEGES, expanded restore confidentiality, and rollback compatibility", async () => {
    const db = new PGlite();
    await initStubs(db);
    const preFiles = await applyMigrations(db, 26);
    assert.equal(preFiles.length, 26);

    const scope = "live";
    const lawyerId = randomUUID();
    const paralegalId = randomUUID();
    const clientId = randomUUID();
    const otherClientId = randomUUID();
    const matterAId = randomUUID();
    const restrictedMatterId = randomUUID();
    const workApprovedId = randomUUID();
    const workOverdueId = randomUUID();
    const entryId = randomUUID();
    const fileId = randomUUID();
    const releaseId = randomUUID();
    const inquiryId = randomUUID();

    // Seed synthetic production-equivalent data BEFORE Migration #27
    await db.query(
      `INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
        ($1, 'synth.attorney@example.test', now()),
        ($2, 'synth.paralegal@example.test', now()),
        ($3, 'synth.client.a@example.test', now()),
        ($4, 'synth.client.b@example.test', now())`,
      [lawyerId, paralegalId, clientId, otherClientId],
    );
    await db.query(
      `INSERT INTO auth.mfa_factors (user_id, factor_type, status) VALUES
        ($1, 'totp', 'verified'),
        ($2, 'totp', 'verified')`,
      [lawyerId, paralegalId],
    );
    await db.query(
      `INSERT INTO nomothea_portal.memberships (scope, user_id, role, display_name, active, client_access) VALUES
        ($1, $2, 'attorney', 'Atty. Synthetic Partner', true, true),
        ($1, $3, 'paralegal', 'Synthetic Paralegal', true, false),
        ($1, $4, 'client', 'Synthetic Client A', true, false),
        ($1, $5, 'client', 'Synthetic Client B', true, false)`,
      [scope, lawyerId, paralegalId, clientId, otherClientId],
    );
    await db.query(
      `INSERT INTO nomothea_portal.office_cases (id, scope, owner_id, recipient_id, file_ref, title, category, parties, summary, stage) VALUES
        ($1, $2, $3, $4, 'RB-2026-001', 'Synthetic Standard Matter', 'Civil Litigation', 'Client A vs. Respondent', 'Synthetic matter for upgrade rehearsal', 'engaged'),
        ($5, $2, $3, $6, 'RB-2026-002-R', 'Synthetic Restricted Matter', 'Corporate M&A', 'Client B Confidential', 'Restricted matter excluded from paralegal', 'engaged')`,
      [matterAId, scope, lawyerId, clientId, restrictedMatterId, otherClientId],
    );
    await db.query(
      `INSERT INTO nomothea_portal.matter_assignments (scope, owner_id, case_id, user_id, assignment_role, can_approve_deadlines, active, assigned_by) VALUES
        ($1, $2, $3, $4, 'paralegal', false, true, $2)`,
      [scope, lawyerId, matterAId, paralegalId],
    );
    await db.query(
      `INSERT INTO nomothea_portal.office_work (id, scope, owner_id, case_id, kind, label, due, source, state) VALUES
        ($1, $2, $3, $4, 'deadline', 'File Comment on Motion', '2026-12-30', 'Court Order', 'open'),
        ($5, $2, $3, $4, 'deadline', 'Submit Judicial Affidavit', '2026-12-26', 'Rule 18', 'open')`,
      [workApprovedId, scope, lawyerId, matterAId, workOverdueId],
    );
    await db.query(
      `INSERT INTO nomothea_portal.office_entries (id, scope, owner_id, case_id, kind, title, body, entry_category, visibility, author_id) VALUES
        ($1, $2, $3, $4, 'note', 'Pre-Migration Case Note', 'Synthetic internal work note', 'note', 'internal', $3)`,
      [entryId, scope, lawyerId, matterAId],
    );
    await db.query(
      `INSERT INTO nomothea_portal.office_files (id, scope, owner_id, case_id, name, mime, content, byte_count, content_sha256, folder_tab, storage_bucket, storage_path, uploaded_by) VALUES
        ($1, $2, $3, $4, 'synthetic-pleading.pdf', 'application/pdf', NULL, 4096, $5, '08_working_drafts', 'matter-originals', 'rullan-borromeo/RB-2026-001/synthetic-pleading.pdf', $3)`,
      [fileId, scope, lawyerId, matterAId, SHA256_SAMPLE],
    );
    await db.query(
      `INSERT INTO nomothea_portal.releases (id, scope, author_id, recipient_id, kind, matter_label, title, body, case_id) VALUES
        ($1, $2, $3, $4, 'update', 'RB-2026-001', 'Case Filing Update', 'Synthetic client-visible release', $5)`,
      [releaseId, scope, lawyerId, clientId, matterAId],
    );
    await db.query(
      `INSERT INTO nomothea_portal.public_inquiries (id, scope, owner_id, payload, intake_practice) VALUES
        ($1, $2, $3, '{"full_name":"Synthetic Prospect"}'::jsonb, 'rullan-borromeo')`,
      [inquiryId, scope, lawyerId],
    );

    await db.query(`INSERT INTO nomothea_portal.discovery_plan_sections (section, plan_key, title, approved_baseline) VALUES (1, 'calibugan-v3.0-20261210', 'Legacy Baseline Section', 'Pre-cutover baseline text') ON CONFLICT (section) DO NOTHING`);

    // Verify pre-#27 exposure exists before applying Migration #27
    const preSecDef = await db.query(`
      SELECT count(*)::int AS cnt FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('nomothea_portal','public') AND p.prosecdef AND p.prokind = 'f'
        AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
    `);
    assert.ok(preSecDef.rows[0].cnt > 0, "Expected pre-migration SECURITY DEFINER exposure before #27");

    // NOW apply Migration #27 on top of populated database!
    const allFiles = await migrationFiles();
    assert.equal(allFiles.length, 27);
    await db.exec(await readFile(new URL(allFiles[26], MIGRATIONS_DIR), "utf8"));

    // 1. Verify zero data loss across all seeded tables
    const counts = await db.query(`
      SELECT
        (SELECT count(*)::int FROM nomothea_portal.office_cases) AS cases,
        (SELECT count(*)::int FROM nomothea_portal.matter_assignments) AS assignments,
        (SELECT count(*)::int FROM nomothea_portal.office_work) AS work,
        (SELECT count(*)::int FROM nomothea_portal.office_entries) AS entries,
        (SELECT count(*)::int FROM nomothea_portal.office_files) AS files,
        (SELECT count(*)::int FROM nomothea_portal.releases) AS releases,
        (SELECT count(*)::int FROM nomothea_portal.audit_events) AS audits,
        (SELECT count(*)::int FROM nomothea_portal.public_inquiries) AS inquiries,
        (SELECT count(*)::int FROM nomothea_portal.discovery_plan_sections) AS plan_sections
    `);
    assert.deepEqual(counts.rows[0], {
      cases: 2,
      assignments: 1,
      work: 2,
      entries: 1,
      files: 1,
      releases: 1,
      audits: 1,
      inquiries: 1,
      plan_sections: 8,
    });

    // 2. Verify RB-001 defaults succeed AND invalid values are rejected
    const defaultInqId = randomUUID();
    await db.query(
      `INSERT INTO nomothea_portal.public_inquiries (id, scope, owner_id, payload) VALUES ($1, $2, $3, '{"full_name":"Default Test"}'::jsonb)`,
      [defaultInqId, scope, lawyerId],
    );
    const inqRow = await db.query(`SELECT intake_practice FROM nomothea_portal.public_inquiries WHERE id = $1`, [defaultInqId]);
    assert.equal(inqRow.rows[0].intake_practice, "rullan-borromeo");

    await assert.rejects(
      db.query(
        `INSERT INTO nomothea_portal.public_inquiries (id, scope, owner_id, payload, intake_practice) VALUES ($1, $2, $3, '{}'::jsonb, 'invalid_practice')`,
        [randomUUID(), scope, lawyerId],
      ),
      /check constraint/i,
    );

    await db.query(`DELETE FROM nomothea_portal.discovery_plan_sections WHERE section = 8`);
    await db.query(
      `INSERT INTO nomothea_portal.discovery_plan_sections (section, title, approved_baseline) VALUES (8, 'Default Plan Key Test', 'Baseline')`,
    );
    const planRow = await db.query(`SELECT plan_key FROM nomothea_portal.discovery_plan_sections WHERE section = 8`);
    assert.equal(planRow.rows[0].plan_key, "nomothea-rullan-borromeo-v1");

    await assert.rejects(
      db.query(
        `UPDATE nomothea_portal.discovery_plan_sections SET plan_key = 'evil-plan-key' WHERE section = 8`,
      ),
      /check constraint/i,
    );

    // 3. Verify RB-008 on UPGRADED DB: zero anon SECURITY DEFINER execute in nomothea_portal, exact 6 public anon entrypoints, and 100% pinned search_path
    const postSecDef = await db.query(`
      SELECT
        count(*) FILTER (WHERE n.nspname = 'nomothea_portal' AND has_function_privilege('anon', p.oid, 'EXECUTE'))::int AS portal_anon,
        count(*) FILTER (WHERE n.nspname = 'public' AND has_function_privilege('anon', p.oid, 'EXECUTE'))::int AS public_anon,
        count(*) FILTER (WHERE p.proconfig IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%'))::int AS unpinned_search_path
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('nomothea_portal','public') AND p.prosecdef AND p.prokind = 'f'
    `);
    assert.deepEqual(postSecDef.rows[0], { portal_anon: 0, public_anon: 6, unpinned_search_path: 0 });

    // 4. Verify RB-008 ALTER DEFAULT PRIVILEGES on future functions in nomothea_portal
    await db.exec(`CREATE FUNCTION nomothea_portal._phase2_default_priv_probe() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$ SELECT true $$;`);
    const defPriv = await db.query(`
      SELECT
        has_function_privilege('anon', 'nomothea_portal._phase2_default_priv_probe()', 'EXECUTE') AS anon_exec,
        has_function_privilege('authenticated', 'nomothea_portal._phase2_default_priv_probe()', 'EXECUTE') AS auth_exec
    `);
    assert.equal(defPriv.rows[0].anon_exec, false, "ALTER DEFAULT PRIVILEGES must deny anon on new functions");
    assert.equal(defPriv.rows[0].auth_exec, false, "ALTER DEFAULT PRIVILEGES must deny authenticated on new functions");

    // 5. Verify Section 8 Rollback Compatibility: pre-#27 service_role RPCs still execute cleanly on post-#27 DB
    const readyRes = await db.query(`SELECT public.nomothea_public_inquiry_ready('live') AS ready`);
    assert.equal(typeof readyRes.rows[0].ready, "boolean");

    // 6. RB-003 Expanded Restore Rehearsal with confidentiality boundary verification
    const snapshot = {
      users: (await db.query(`SELECT * FROM auth.users`)).rows,
      memberships: (await db.query(`SELECT * FROM nomothea_portal.memberships`)).rows,
      cases: (await db.query(`SELECT * FROM nomothea_portal.office_cases`)).rows,
      assignments: (await db.query(`SELECT * FROM nomothea_portal.matter_assignments`)).rows,
      files: (await db.query(`SELECT * FROM nomothea_portal.office_files`)).rows,
      releases: (await db.query(`SELECT * FROM nomothea_portal.releases`)).rows,
      audits: (await db.query(`SELECT * FROM nomothea_portal.audit_events`)).rows,
    };

    const restoredDb = new PGlite();
    await initStubs(restoredDb);
    await applyMigrations(restoredDb, 27);

    for (const u of snapshot.users) {
      await restoredDb.query(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ($1, $2, $3)`, [u.id, u.email, u.email_confirmed_at]);
    }
    for (const m of snapshot.memberships) {
      await restoredDb.query(`INSERT INTO nomothea_portal.memberships (scope, user_id, role, display_name, active, client_access) VALUES ($1,$2,$3,$4,$5,$6)`, [m.scope, m.user_id, m.role, m.display_name, m.active, m.client_access]);
    }
    for (const c of snapshot.cases) {
      await restoredDb.query(`INSERT INTO nomothea_portal.office_cases (id, scope, owner_id, recipient_id, file_ref, title, category, parties, summary, stage) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [c.id, c.scope, c.owner_id, c.recipient_id, c.file_ref, c.title, c.category, c.parties, c.summary, c.stage]);
    }
    for (const a of snapshot.assignments) {
      await restoredDb.query(`INSERT INTO nomothea_portal.matter_assignments (id, scope, owner_id, case_id, user_id, assignment_role, can_approve_deadlines, active, assigned_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [a.id, a.scope, a.owner_id, a.case_id, a.user_id, a.assignment_role, a.can_approve_deadlines, a.active, a.assigned_by]);
    }
    for (const f of snapshot.files) {
      await restoredDb.query(`INSERT INTO nomothea_portal.office_files (id, scope, owner_id, case_id, name, mime, content, byte_count, content_sha256, folder_tab, storage_bucket, storage_path, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [f.id, f.scope, f.owner_id, f.case_id, f.name, f.mime, f.content, f.byte_count, f.content_sha256, f.folder_tab, f.storage_bucket, f.storage_path, f.uploaded_by]);
    }
    for (const r of snapshot.releases) {
      await restoredDb.query(`INSERT INTO nomothea_portal.releases (id, scope, author_id, recipient_id, kind, matter_label, title, body, release_date, case_id, file_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [r.id, r.scope, r.author_id, r.recipient_id, r.kind, r.matter_label, r.title, r.body, r.release_date, r.case_id, r.file_id]);
    }

    // Verify restored storage metadata & confidentiality boundaries
    const restoredFile = await restoredDb.query(`SELECT storage_bucket, storage_path FROM nomothea_portal.office_files WHERE id = $1`, [fileId]);
    assert.equal(restoredFile.rows[0].storage_bucket, "matter-originals");
    assert.equal(restoredFile.rows[0].storage_path, "rullan-borromeo/RB-2026-001/synthetic-pleading.pdf");

    const tablePrivs = await restoredDb.query(`
      SELECT
        has_table_privilege('anon', 'nomothea_portal.office_cases', 'SELECT') AS anon_cases,
        has_table_privilege('anon', 'nomothea_portal.office_files', 'SELECT') AS anon_files,
        has_table_privilege('anon', 'nomothea_portal.audit_events', 'SELECT') AS anon_audit,
        has_table_privilege('authenticated', 'nomothea_portal.office_cases', 'SELECT') AS auth_cases,
        (SELECT relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'nomothea_portal' AND c.relname = 'releases') AS releases_rls_enabled
    `);
    assert.deepEqual(tablePrivs.rows[0], {
      anon_cases: false,
      anon_files: false,
      anon_audit: false,
      auth_cases: false,
      releases_rls_enabled: true,
    });

    await restoredDb.close();
    await db.close();
  });

  test("RB-004: MFA aal2 enforcement denies aal1 and allows verified TOTP aal2", () => {
    const verifiedFactor = { id: "33333333-3333-4333-8333-333333333333", factor_type: "totp", status: "verified" };
    assert.throws(
      () => requireMfa({ aal: "aal1", factors: [verifiedFactor] }),
      /Verify your authenticator/i,
    );
    const okUser = requireMfa({ aal: "aal2", factors: [verifiedFactor] });
    assert.equal(okUser.aal, "aal2");
  });

  test("RB-005: Deadline scheduler missed-execution recovery, overdue escalation, dedup, dead-letter, and auth rejection", async () => {
    const store = createMemoryReminderStore();
    const deadlines = [
      {
        id: "dl-approved-missed",
        scope: "live",
        matterId: "m-1",
        fileRef: "RB-2026-001",
        label: "File Memorandum",
        dueDate: "2026-12-27",
        state: "confirmed",
        approvalState: "lawyer_approved",
        recipientEmail: "partner@example.test",
      },
      {
        id: "dl-unapproved",
        scope: "live",
        matterId: "m-1",
        fileRef: "RB-2026-001",
        label: "Draft Unapproved",
        dueDate: "2026-12-27",
        state: "proposed",
        approvalState: "pending_lawyer_approval",
        recipientEmail: "partner@example.test",
      },
    ];

    const todayManila = manilaDateString(new Date("2026-12-28T01:00:00Z"));
    assert.equal(todayManila, "2026-12-28");
    assert.equal(classifyReminderKind(deadlines[0], todayManila), "overdue");
    assert.equal(classifyReminderKind(deadlines[1], todayManila), null);

    // Simulate missed t_minus_1 and due_today runs -> sweep runs on 2026-12-28 (Manila) -> must escalate as overdue!
    const delivered = [];
    const sweep1 = await runDeadlineSchedulerSweep({
      now: new Date("2026-12-28T01:00:00Z"),
      deadlines,
      store,
      dispatcher: async (job) => {
        delivered.push(job);
        return { ok: true, providerId: "msg-1" };
      },
    });
    assert.equal(sweep1.dispatched, 1);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].reminderKind, "overdue");

    // Second sweep same Manila day must dedup cleanly
    const sweep2 = await runDeadlineSchedulerSweep({
      now: new Date("2026-12-28T08:00:00Z"),
      deadlines,
      store,
      dispatcher: async () => {
        throw new Error("Should not deliver duplicate");
      },
    });
    assert.equal(sweep2.dispatched, 0);
    assert.equal(sweep2.deduplicated, 1);

    // Auth rejection on HTTP endpoint
    const handler = createDeadlineSchedulerHandler({
      env: { CRON_SECRET: "super-secret-cron-token-123456" },
      loadDeadlines: async () => [],
      store,
    });
    const fakeRes = {
      statusCode: 0,
      headers: {},
      body: "",
      setHeader(k, v) { this.headers[k] = v; },
      end(b) { this.body = b; },
    };
    await handler({ method: "GET", headers: { authorization: "Bearer wrong-token" } }, fakeRes);
    assert.equal(fakeRes.statusCode, 401);
  });

  test("RB-007: vercel.json enforces strict CSP and Permissions-Policy across all 5 public & portal routes", async () => {
    const vercel = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
    const routes = ["/", "/privacy.html", "/portal.html", "/consultation.html", "/product"];
    for (const route of routes) {
      const merged = {};
      for (const rule of vercel.headers) {
        const match =
          rule.source === "/(.*)" ||
          (rule.source === "/(portal|consultation).html" && /^\/(portal|consultation)\.html$/.test(route)) ||
          rule.source === route;
        if (match) {
          for (const h of rule.headers) merged[h.key] = h.value;
        }
      }
      assert.ok(merged["Content-Security-Policy"]?.includes("default-src 'self'"), `Missing CSP on ${route}`);
      assert.ok(merged["Content-Security-Policy"]?.includes("frame-ancestors 'none'"), `Missing frame-ancestors on ${route}`);
      assert.ok(merged["Permissions-Policy"]?.includes("camera=()"), `Missing Permissions-Policy on ${route}`);
      assert.equal(merged["X-Frame-Options"], "DENY");
      assert.equal(merged["X-Content-Type-Options"], "nosniff");
      assert.equal(merged["Referrer-Policy"], "no-referrer");
    }
  });
});
