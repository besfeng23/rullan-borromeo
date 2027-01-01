import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import {
  verifyDatabaseConstraints,
  verifyLocalMigrations,
} from "../scripts/check-schema-drift.mjs";
import {
  buildReminderIdempotencyKey,
  classifyReminderKind,
  createMemoryReminderStore,
  createPgReminderStore,
  loadApprovedDeadlinesFromDb,
  manilaDateString,
  runDeadlineSchedulerSweep,
  safeReminderSubject,
  verifySchedulerSecret,
} from "../app/deadline-scheduler.mjs";
import { createDeadlineSchedulerHandler } from "../api/deadline-scheduler.mjs";
import { createPortalService } from "../app/portal-service.mjs";
import { authService } from "../app/portal-session.mjs";

const MIGRATIONS_DIR = new URL("../supabase/migrations/", import.meta.url);

async function openTestDatabase() {
  if (process.env.DATABASE_URL) {
    const baseUrl = new URL(process.env.DATABASE_URL);
    const dbName = `rb_test_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);
    await admin.end();

    baseUrl.pathname = `/${dbName}`;
    const client = new pg.Client({ connectionString: baseUrl.toString() });
    await client.connect();
    return {
      connectionString: baseUrl.toString(),
      exec: (sql) => client.query(sql),
      query: (sql, params) => client.query(sql, params),
      async close() {
        await client.end();
        const cleanup = new pg.Client({ connectionString: process.env.DATABASE_URL });
        await cleanup.connect();
        await cleanup.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
        await cleanup.end();
      },
    };
  }
  const db = new PGlite();
  return {
    exec: (sql) => db.exec(sql),
    query: (sql, params) => db.query(sql, params),
    close: () => db.close(),
  };
}

async function bootstrapAllMigrations(db) {
  // Minimal Supabase Auth, Storage, and Extensions stubs matching hosted PostgreSQL 17.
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
    LANGUAGE sql VOLATILE AS $$
      SELECT decode(substr(md5(random()::text || clock_timestamp()::text) || md5(random()::text), 1, n * 2), 'hex')
    $$;
    CREATE OR REPLACE FUNCTION public.gen_random_bytes(n integer) RETURNS bytea
    LANGUAGE sql VOLATILE AS $$
      SELECT extensions.gen_random_bytes(n)
    $$;
    GRANT USAGE ON SCHEMA auth, storage, extensions TO authenticated, anon;
  `);

  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  assert.equal(files.length, 27, "Expected 26 recovered historical migrations + 1 hardening migration");
  for (const file of files) {
    const sql = await readFile(new URL(file, MIGRATIONS_DIR), "utf8");
    await db.exec(sql);
  }
}

describe("Production readiness remediation verification", () => {
  test("RB-002: local migration ledger contains all 27 ordered, unique migrations", async () => {
    const result = await verifyLocalMigrations(MIGRATIONS_DIR);
    assert.equal(result.ok, true, `Migration ledger errors: ${result.errors.join("; ")}`);
    assert.equal(result.count, 27);
  });

  test("RB-001, RB-005 & RB-008: full 27-migration bootstrap enforces aligned defaults, CHECKs, least-privilege grants, and immutable reminder audit", async () => {
    const db = await openTestDatabase();
    try {
      await bootstrapAllMigrations(db);

      const drift = await verifyDatabaseConstraints((sql) => db.query(sql));
      assert.equal(drift.ok, true, `Schema drift errors: ${drift.errors.join("; ")}`);

      const seedOwner = randomUUID();
      await db.query("INSERT INTO auth.users(id, email, email_confirmed_at) VALUES($1, 'seed@example.test', now())", [seedOwner]);
      await db.query("INSERT INTO nomothea_portal.memberships(scope, user_id, role, display_name, active) VALUES('live', $1, 'attorney', 'Seed Attorney', true)", [seedOwner]);

      // RB-001 (public_inquiries): default insert succeeds with 'rullan-borromeo'
      const inquiryId = randomUUID();
      await db.query(`
        INSERT INTO nomothea_portal.public_inquiries(id, scope, owner_id, payload)
        VALUES ($1, 'live', $2, '{"name":"Synthetic Client"}'::jsonb)
      `, [inquiryId, seedOwner]);
      const inserted = await db.query(
        "SELECT intake_practice FROM nomothea_portal.public_inquiries WHERE id = $1",
        [inquiryId],
      );
      assert.equal(inserted.rows[0].intake_practice, "rullan-borromeo");

      // RB-001 (public_inquiries): legacy 'calibugan' and underscore 'rullan_borromeo' are rejected
      for (const badPractice of ["calibugan", "rullan_borromeo"]) {
        await assert.rejects(
          db.query(`
            INSERT INTO nomothea_portal.public_inquiries(id, scope, owner_id, payload, intake_practice)
            VALUES ($1, 'live', $2, '{"name":"Synthetic"}'::jsonb, $3)
          `, [randomUUID(), seedOwner, badPractice]),
          (err) => err.code === "23514",
          `Expected CHECK violation for intake_practice=${badPractice}`,
        );
      }

      // RB-001 (discovery_plan_sections): all 8 existing baseline rows migrated to 'nomothea-rullan-borromeo-v1'
      const sections = await db.query(
        "SELECT count(*)::int AS total, count(*) FILTER (WHERE plan_key = 'nomothea-rullan-borromeo-v1')::int AS aligned FROM nomothea_portal.discovery_plan_sections",
      );
      assert.equal(sections.rows[0].total, 8);
      assert.equal(sections.rows[0].aligned, 8);

      // RB-001 (discovery_plan_sections): legacy plan_key rejected on UPDATE
      await assert.rejects(
        db.query(
          "UPDATE nomothea_portal.discovery_plan_sections SET plan_key = 'calibugan-v3.0-20261210' WHERE section = 1",
        ),
        (err) => err.code === "23514",
      );

      // RB-005: deadline reminder tables have RLS enabled & append-only audit trigger blocks DELETE
      const rls = await db.query(`
        SELECT c.relname, c.relrowsecurity
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'nomothea_portal'
          AND c.relname IN ('deadline_reminder_jobs', 'deadline_reminder_events')
        ORDER BY c.relname
      `);
      assert.equal(rls.rows.length, 2);
      assert.ok(rls.rows.every((r) => r.relrowsecurity === true));

      const jobId = randomUUID();
      const ownerId = randomUUID();
      await db.query(`
        INSERT INTO nomothea_portal.deadline_reminder_jobs(
          id, scope, deadline_id, owner_id, reminder_kind, due_date, scheduled_for_manila,
          idempotency_key, correlation_id, subject_label
        ) VALUES ($1, 'live', $2, $3, 'due_3d', '2027-01-15', '2027-01-12',
          'live:test-deadline:due_3d:2027-01-15', 'cron-test-0001', '[Nomothea] 3-day notice · Ref QA-001')
      `, [jobId, randomUUID(), ownerId]);
      await db.query(`
        INSERT INTO nomothea_portal.deadline_reminder_events(job_id, event, correlation_id)
        VALUES ($1, 'job.queued', 'cron-test-0001')
      `, [jobId]);
      await assert.rejects(
        db.query("DELETE FROM nomothea_portal.deadline_reminder_events WHERE job_id = $1", [jobId]),
        /immutable|42501|cannot/i,
      );
    } finally {
      await db.close();
    }
  });

  test("RB-005: deadline scheduler enforces Manila timezone, lawyer approval gate, idempotency, retry, and dead-lettering", async () => {
    // 2027-01-11T16:30:00Z is 2027-01-12 00:30 Asia/Manila
    const now = new Date("2027-01-11T16:30:00.000Z");
    assert.equal(manilaDateString(now), "2027-01-12");

    assert.equal(
      classifyReminderKind({ dueDate: "2027-01-15", state: "proposed" }, "2027-01-12"),
      null,
      "Proposed deadlines must never be auto-scheduled",
    );
    assert.equal(
      classifyReminderKind({ dueDate: "2027-01-15", state: "confirmed" }, "2027-01-12"),
      "due_3d",
    );
    assert.equal(
      classifyReminderKind({ dueDate: "2027-01-10", state: "confirmed" }, "2027-01-12"),
      "overdue",
    );

    const subject = safeReminderSubject("RB-2027/001\nSECRET CLIENT", "due_1d");
    assert.equal(subject.includes("\n"), false);
    assert.ok(subject.startsWith("[Nomothea] 1-day notice"));

    const store = createMemoryReminderStore();
    const deadlines = [
      { id: "d-approved", scope: "live", ownerId: "u1", fileRef: "RB-2027-001", dueDate: "2027-01-15", state: "confirmed" },
      { id: "d-proposed", scope: "live", ownerId: "u1", fileRef: "RB-2027-002", dueDate: "2027-01-15", state: "proposed" },
      { id: "d-flaky", scope: "live", ownerId: "u1", fileRef: "RB-2027-003", dueDate: "2027-01-12", state: "confirmed" },
    ];

    const dispatched = [];
    const dispatcher = async (job) => {
      if (job.idempotencyKey.includes("d-flaky")) {
        const err = new Error("Upstream timeout");
        err.code = "UPSTREAM_TIMEOUT";
        throw err;
      }
      dispatched.push(job);
    };

    const run1 = await runDeadlineSchedulerSweep({ now, deadlines, store, dispatcher, maxAttempts: 2 });
    assert.equal(run1.evaluated, 3);
    assert.equal(run1.skippedUnapproved, 1);
    assert.equal(run1.dispatched, 1);
    assert.equal(run1.retrying, 1);
    assert.equal(run1.deadLettered, 0);
    assert.equal(dispatched.length, 1);

    // Immediate second run deduplicates both d-approved and d-flaky (inside 15-min retry backoff)
    const runBackoff = await runDeadlineSchedulerSweep({ now, deadlines, store, dispatcher, maxAttempts: 2 });
    assert.equal(runBackoff.deduplicated, 2);
    assert.equal(runBackoff.dispatched, 0);
    assert.equal(runBackoff.deadLettered, 0);

    // After 20 minutes (past 15-min backoff), d-approved stays deduplicated and d-flaky dead-letters on attempt 2
    const afterBackoff = new Date(now.getTime() + 20 * 60_000);
    const run2 = await runDeadlineSchedulerSweep({ now: afterBackoff, deadlines, store, dispatcher, maxAttempts: 2 });
    assert.equal(run2.deduplicated, 1);
    assert.equal(run2.dispatched, 0);
    assert.equal(run2.deadLettered, 1);
    assert.equal(dispatched.length, 1);

    // Third run deduplicates both d-approved and dead-lettered d-flaky
    const run3 = await runDeadlineSchedulerSweep({ now: afterBackoff, deadlines, store, dispatcher, maxAttempts: 2 });
    assert.equal(run3.deduplicated, 2);
    assert.equal(
      buildReminderIdempotencyKey({ scope: "live", deadlineId: "d-approved", reminderKind: "due_3d", dueDate: "2027-01-15", todayManila: "2027-01-12" }),
      "live:d-approved:due_3d:2027-01-15",
    );
  });

  test("RB-005: Vercel Cron endpoint enforces fail-closed Bearer auth and refuses no-op sweeps when DB/SMTP are unconfigured", async () => {
    const secret = "nomothea_test_cron_secret_32_bytes_ok";
    assert.equal(verifySchedulerSecret(`Bearer ${secret}`, secret), true);
    assert.equal(verifySchedulerSecret("Bearer wrong", secret), false);
    assert.equal(verifySchedulerSecret("", secret), false);

    const mockRes = () => {
      const headers = {};
      return {
        statusCode: 0,
        headers,
        body: "",
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        end(v) { this.body = v; },
      };
    };

    const logs = [];
    const unconfigured = createDeadlineSchedulerHandler({ env: {}, logger: (e) => logs.push(e) });
    const r503 = mockRes();
    await unconfigured({ method: "GET", headers: {} }, r503);
    assert.equal(r503.statusCode, 503);

    // Secret configured, NO DB/SMTP configured -> must FAIL CLOSED (503 disabled), never fake 200 OK
    const missingDeps = createDeadlineSchedulerHandler({ env: { CRON_SECRET: secret }, logger: (e) => logs.push(e) });
    const rDisabled = mockRes();
    await missingDeps({ method: "GET", headers: { authorization: `Bearer ${secret}` } }, rDisabled);
    assert.equal(rDisabled.statusCode, 503);
    assert.equal(JSON.parse(rDisabled.body).status, "disabled");

    const configured = createDeadlineSchedulerHandler({
      env: { CRON_SECRET: secret },
      loadDeadlines: async () => [],
      createStore: createMemoryReminderStore,
      logger: (e) => logs.push(e),
    });
    const r405 = mockRes();
    await configured({ method: "DELETE", headers: { authorization: `Bearer ${secret}` } }, r405);
    assert.equal(r405.statusCode, 405);

    const r401 = mockRes();
    await configured({ method: "GET", headers: { authorization: "Bearer invalid_secret" } }, r401);
    assert.equal(r401.statusCode, 401);

    const r200 = mockRes();
    await configured({ method: "GET", headers: { authorization: `Bearer ${secret}` } }, r200);
    assert.equal(r200.statusCode, 200);
    assert.equal(r200.headers["cache-control"], "no-store, private");
    assert.equal(JSON.parse(r200.body).status, "ok");
    assert.ok(logs.some((l) => l.event === "scheduler.completed"));
  });

  test("Finding 1 & 2 regression: authenticated role executes all public SECURITY INVOKER RPC targets and Storage RLS helpers safely", async () => {
    const db = await openTestDatabase();
    try {
      await bootstrapAllMigrations(db);

      // Verify zero PUBLIC/anon EXECUTE on nomothea_portal and zero missing authenticated EXECUTE on public SECURITY INVOKER targets
      const missingAuth = await db.query(`
        SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS sig
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'nomothea_portal'
          AND p.prokind = 'f'
          AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
          AND (
            EXISTS (
              SELECT 1 FROM pg_proc pub JOIN pg_namespace pn ON pn.oid = pub.pronamespace
              WHERE pn.nspname = 'public' AND pub.prokind = 'f' AND NOT pub.prosecdef
                AND pg_get_functiondef(pub.oid) LIKE '%nomothea_portal.' || p.proname || '(%'
            )
            OR p.proname IN (
              'can_access_matter', 'can_access_client_matter', 'mfa',
              'can_read_storage_object', 'can_insert_storage_object'
            )
          )
        ORDER BY sig
      `);
      assert.deepEqual(missingAuth.rows, [], `Missing authenticated EXECUTE grants: ${JSON.stringify(missingAuth.rows)}`);

      // Storage helper security attributes: SECURITY DEFINER + pinned search_path + anon/public denied
      const storageHelpers = await db.query(`
        SELECT p.proname, p.prosecdef, p.proconfig,
               has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
               has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
               has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'nomothea_portal'
          AND p.proname IN ('can_read_storage_object', 'can_insert_storage_object')
        ORDER BY p.proname
      `);
      assert.equal(storageHelpers.rows.length, 2);
      for (const h of storageHelpers.rows) {
        assert.equal(h.prosecdef, true, `${h.proname} must be SECURITY DEFINER`);
        assert.ok((h.proconfig || []).some((c) => c.startsWith("search_path=")), `${h.proname} must pin search_path`);
        assert.equal(h.anon_exec, false, `${h.proname} must deny anon`);
        assert.equal(h.public_exec, false, `${h.proname} must deny PUBLIC`);
        assert.equal(h.auth_exec, true, `${h.proname} must allow authenticated`);
      }

      // Seed attorney, client, and matter with clean & quarantined files
      const attyId = randomUUID();
      const clientId = randomUUID();
      const outsiderId = randomUUID();
      const caseId = randomUUID();
      for (const [id, email] of [[attyId, "atty.reg@example.test"], [clientId, "client.reg@example.test"], [outsiderId, "out.reg@example.test"]]) {
        await db.query("INSERT INTO auth.users(id, email, email_confirmed_at) VALUES ($1, $2, now())", [id, email]);
        await db.query("INSERT INTO auth.mfa_factors(user_id, factor_type, status) VALUES ($1, 'totp', 'verified')", [id]);
      }
      await db.query(`
        INSERT INTO nomothea_portal.memberships(scope, user_id, role, display_name, active, client_access) VALUES
          ('live', $1, 'attorney', 'Reg Attorney', true, true),
          ('live', $2, 'client', 'Reg Client', true, false)
      `, [attyId, clientId]);
      await db.query(`
        INSERT INTO nomothea_portal.office_cases(id, scope, owner_id, recipient_id, file_ref, title, category, parties, summary, stage)
        VALUES ($1, 'live', $2, $3, 'RB-REG-001', 'Reg Test Matter', 'Estate', 'Parties', 'Summary', 'engaged')
      `, [caseId, attyId, clientId]);
      const cleanPath = `live/${caseId}/08_working_drafts/clean.pdf`;
      const releasedPath = `live/${caseId}/09_client_releases/released.pdf`;
      await db.query(`
        INSERT INTO nomothea_portal.office_files(id, scope, owner_id, case_id, name, mime, byte_count, content_sha256, folder_tab, storage_bucket, storage_path, scan_status, review_status)
        VALUES
          ($1, 'live', $2, $3, 'clean.pdf', 'application/pdf', 12, repeat('a', 64), '08_working_drafts', 'matter-originals', $4, 'clean', 'draft'),
          ($5, 'live', $2, $3, 'released.pdf', 'application/pdf', 12, repeat('b', 64), '09_client_releases', 'client-releases', $6, 'clean', 'released')
      `, [randomUUID(), attyId, caseId, cleanPath, randomUUID(), releasedPath]);

      const asRole = async (role, claims, fn) => {
        await db.exec("BEGIN");
        try {
          if (claims) {
            await db.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
          } else {
            await db.query("SELECT set_config('request.jwt.claims', '{}', true)");
          }
          await db.exec(`SET LOCAL ROLE ${role}`);
          return await fn();
        } finally {
          await db.exec("ROLLBACK");
        }
      };

      const attyClaims = { sub: attyId, role: "authenticated", aal: "aal2", is_anonymous: false };
      const clientClaims = { sub: clientId, role: "authenticated", aal: "aal2", is_anonymous: false };
      const outsiderClaims = { sub: outsiderId, role: "authenticated", aal: "aal2", is_anonymous: false };

      // Attorney AAL2 executes actual public wrappers under SET LOCAL ROLE authenticated (NO 42501!)
      await asRole("authenticated", attyClaims, async () => {
        const orders = await db.query("SELECT public.nomothea_daily_order_list('live', '{}'::jsonb) AS v");
        const today = await db.query("SELECT public.nomothea_paralegal_today('live') AS v");
        const folders = await db.query("SELECT public.nomothea_folder_list('live', $1, NULL) AS v", [caseId]);
        const sheets = await db.query("SELECT public.nomothea_sheet_sync_list('live') AS v");
        const drafts = await db.query("SELECT public.nomothea_client_draft_list('live', $1) AS v", [caseId]);
        const dls = await db.query("SELECT public.nomothea_deadline_list('live', '{}'::jsonb) AS v");
        assert.ok(orders.rows.length === 1 && today.rows.length === 1 && folders.rows.length === 1 && sheets.rows.length === 1 && drafts.rows.length === 1 && dls.rows.length === 1);

        const canReadOrig = await db.query("SELECT nomothea_portal.can_read_storage_object('matter-originals', $1) AS ok", [cleanPath]);
        const canInsertOrig = await db.query("SELECT nomothea_portal.can_insert_storage_object('matter-originals', $1) AS ok", [`live/${caseId}/08_working_drafts/new.pdf`]);
        const badTraversal = await db.query("SELECT nomothea_portal.can_insert_storage_object('matter-originals', $1) AS ok", [`live/${caseId}/../escape.pdf`]);
        const badBucket = await db.query("SELECT nomothea_portal.can_read_storage_object('other-bucket', $1) AS ok", [cleanPath]);
        assert.equal(canReadOrig.rows[0].ok, true);
        assert.equal(canInsertOrig.rows[0].ok, true);
        assert.equal(badTraversal.rows[0].ok, false);
        assert.equal(badBucket.rows[0].ok, false);
      });

      // Client AAL2 can read client_portal_overview & released file ONLY; cannot read/insert matter-originals
      await asRole("authenticated", clientClaims, async () => {
        const overview = await db.query("SELECT public.nomothea_client_portal_overview('live') AS v");
        assert.equal(overview.rows[0].v.scope, "live");
        const canReadRel = await db.query("SELECT nomothea_portal.can_read_storage_object('client-releases', $1) AS ok", [releasedPath]);
        const canReadOrig = await db.query("SELECT nomothea_portal.can_read_storage_object('matter-originals', $1) AS ok", [cleanPath]);
        const canInsertOrig = await db.query("SELECT nomothea_portal.can_insert_storage_object('matter-originals', $1) AS ok", [`live/${caseId}/08_working_drafts/hack.pdf`]);
        assert.equal(canReadRel.rows[0].ok, true);
        assert.equal(canReadOrig.rows[0].ok, false);
        assert.equal(canInsertOrig.rows[0].ok, false);
      });

      // Outsider denied client overview and storage helpers
      await asRole("authenticated", outsiderClaims, async () => {
        await assert.rejects(db.query("SELECT public.nomothea_client_portal_overview('live')"), /42501|denied/i);
      });
      await asRole("authenticated", outsiderClaims, async () => {
        const canReadRel = await db.query("SELECT nomothea_portal.can_read_storage_object('client-releases', $1) AS ok", [releasedPath]);
        assert.equal(canReadRel.rows[0].ok, false);
      });

      // Anon denied on public wrappers and storage helpers
      await asRole("anon", null, async () => {
        await assert.rejects(db.query("SELECT public.nomothea_daily_order_list('live', '{}'::jsonb)"), /42501|permission denied/i);
      });
      await asRole("anon", null, async () => {
        await assert.rejects(db.query("SELECT nomothea_portal.can_read_storage_object('matter-originals', $1)", [cleanPath]), /42501|permission denied/i);
      });
    } finally {
      await db.close();
    }
  });

  test("Finding 3 regression: PostgreSQL-backed deadline loader and durable reminder store deduplicate, retry, and dead-letter", async () => {
    const db = await openTestDatabase();
    try {
      await bootstrapAllMigrations(db);
      const ownerId = randomUUID();
      const caseId = randomUUID();
      const workId = randomUUID();
      const workId2 = randomUUID();
      const dlApproved = randomUUID();
      const dlProposed = randomUUID();

      await db.query("INSERT INTO auth.users(id, email, email_confirmed_at) VALUES ($1, 'counsel.sched@example.test', now())", [ownerId]);
      await db.query("INSERT INTO nomothea_portal.memberships(scope, user_id, role, display_name, active) VALUES ('live', $1, 'attorney', 'Counsel', true)", [ownerId]);
      await db.query(`
        INSERT INTO nomothea_portal.office_cases(id, scope, owner_id, file_ref, title, category, parties, summary, stage)
        VALUES ($1, 'live', $2, 'RB-SCHED-001', 'Sched Matter', 'Estate', 'Parties', 'Summary', 'engaged')
      `, [caseId, ownerId]);
      await db.query(`
        INSERT INTO nomothea_portal.office_work(id, scope, owner_id, case_id, kind, label, due, source, state)
        VALUES
          ($1, 'live', $2, $3, 'deadline', 'File brief', '2027-01-15', 'Court order', 'confirmed'),
          ($4, 'live', $2, $3, 'deadline', 'Proposed motion', '2027-01-15', 'Court order', 'proposed')
      `, [workId, ownerId, caseId, workId2]);
      await db.query(`
        INSERT INTO nomothea_portal.deadline_computations(
          id, scope, owner_id, case_id, work_id, deadline_type, source_document_ref, source_date,
          period_count, day_count_mode, governing_rule, proposed_due_date, explanation,
          payload_sha256, state, proposed_by
        ) VALUES
          ($1, 'live', $2, $3, $4, 'filing_deadline', 'Order 1', '2027-01-01', 14, 'calendar_days', 'Rule 18', '2027-01-15', 'Approved', repeat('c', 64), 'approved', $2),
          ($5, 'live', $2, $3, $6, 'filing_deadline', 'Order 2', '2027-01-01', 14, 'calendar_days', 'Rule 18', '2027-01-15', 'Pending', repeat('d', 64), 'pending_lawyer_approval', $2)
      `, [dlApproved, ownerId, caseId, workId, dlProposed, workId2]);

      // Use a real multi-connection pg.Pool on PostgreSQL 17 to test genuine concurrent sweeps.
      const realPool = process.env.DATABASE_URL
        ? new pg.Pool({ connectionString: db.connectionString || process.env.DATABASE_URL, max: 4 })
        : null;
      const pool = realPool || {
        query: (sql, params) => db.query(sql, params),
        async connect() {
          return {
            query: (sql, params) => db.query(sql, params),
            release() {},
          };
        },
      };

      const loaded = await loadApprovedDeadlinesFromDb(pool);
      assert.equal(loaded.length, 1, "Loader must return ONLY lawyer-approved deadlines");
      assert.equal(loaded[0].id, dlApproved);
      assert.equal(loaded[0].recipientEmail, "counsel.sched@example.test");

      const store = createPgReminderStore(pool);
      const now = new Date("2027-01-12T00:00:00Z"); // due_3d for 2027-01-15
      let sent = 0;
      // Concurrent sweeps MUST dispatch strictly once via atomic 5-minute claim lease
      const [run1, runConcurrent] = await Promise.all([
        runDeadlineSchedulerSweep({
          now,
          deadlines: loaded,
          store,
          dispatcher: async () => {
            await new Promise((r) => setTimeout(r, 25));
            sent += 1;
          },
        }),
        runDeadlineSchedulerSweep({
          now,
          deadlines: loaded,
          store,
          dispatcher: async () => {
            await new Promise((r) => setTimeout(r, 25));
            sent += 1;
          },
        }),
      ]);
      assert.equal(run1.dispatched + runConcurrent.dispatched, 1, "Concurrent sweeps must dispatch strictly once");
      assert.equal(run1.deduplicated + runConcurrent.deduplicated, 1, "Losing concurrent sweep must deduplicate");
      assert.equal(sent, 1);

      const run2 = await runDeadlineSchedulerSweep({
        now,
        deadlines: loaded,
        store,
        dispatcher: async () => { sent += 1; },
      });
      assert.equal(run2.deduplicated, 1);
      assert.equal(run2.dispatched, 0);
      assert.equal(sent, 1);

      const events = await db.query("SELECT event FROM nomothea_portal.deadline_reminder_events ORDER BY id ASC");
      assert.deepEqual(events.rows.map((r) => r.event), ["job.queued", "job.dispatched"]);

      // Test expired-lease reclaim + stale-worker fencing token + 5-worker race on a second approved deadline
      const workId3 = randomUUID();
      const dlFenced = randomUUID();
      await db.query(`
        INSERT INTO nomothea_portal.office_work(id, scope, owner_id, case_id, kind, label, due, source, state)
        VALUES ($1, 'live', $2, $3, 'deadline', 'Fenced brief', '2027-01-15', 'Court order', 'confirmed')
      `, [workId3, ownerId, caseId]);
      await db.query(`
        INSERT INTO nomothea_portal.deadline_computations(
          id, scope, owner_id, case_id, work_id, deadline_type, source_document_ref, source_date,
          period_count, day_count_mode, governing_rule, proposed_due_date, explanation,
          payload_sha256, state, proposed_by
        ) VALUES ($1, 'live', $2, $3, $4, 'filing_deadline', 'Order 3', '2027-01-01', 14, 'calendar_days', 'Rule 18', '2027-01-15', 'Fenced', repeat('e', 64), 'approved', $2)
      `, [dlFenced, ownerId, caseId, workId3]);

      const fencedKey = `live:${dlFenced}:due_3d:2027-01-15`;
      // 1) Worker A claims at T=0
      const claimA = await store.enqueueJob({
        scope: "live", deadlineId: dlFenced, caseId, ownerId, reminderKind: "due_3d",
        dueDate: "2027-01-15", scheduledForManila: "2027-01-12", idempotencyKey: fencedKey,
        maxAttempts: 3, correlationId: "cron-worker-A-0001", subjectLabel: "[Nomothea] Fenced test", now,
      });
      assert.equal(claimA.alreadyProcessed, false);

      // 2) Active lease blocks Worker B at T+2m
      const blockedB = await store.enqueueJob({
        scope: "live", deadlineId: dlFenced, caseId, ownerId, reminderKind: "due_3d",
        dueDate: "2027-01-15", scheduledForManila: "2027-01-12", idempotencyKey: fencedKey,
        maxAttempts: 3, correlationId: "cron-worker-B-0002", subjectLabel: "[Nomothea] Fenced test",
        now: new Date(now.getTime() + 2 * 60_000),
      });
      assert.equal(blockedB.alreadyProcessed, true);

      // 3) Lease expires at T+6m: 5 concurrent workers race -> strictly 1 reclaims!
      const afterExpiry = new Date(now.getTime() + 6 * 60_000);
      const race = await Promise.all(
        [1, 2, 3, 4, 5].map((i) => store.enqueueJob({
          scope: "live", deadlineId: dlFenced, caseId, ownerId, reminderKind: "due_3d",
          dueDate: "2027-01-15", scheduledForManila: "2027-01-12", idempotencyKey: fencedKey,
          maxAttempts: 3, correlationId: `cron-worker-R-${i}-000`, subjectLabel: "[Nomothea] Fenced test",
          now: afterExpiry,
        })),
      );
      const winners = race.filter((r) => !r.alreadyProcessed);
      assert.equal(winners.length, 1, "Exactly one worker must reclaim an expired lease");
      const winnerToken = winners[0].job.correlationId;

      // 4) Stale Worker A wakes up and attempts markDispatched & markFailed -> MUST BE REJECTED!
      const staleDisp = await store.markDispatched(claimA.job.id, { correlationId: "cron-worker-A-0001", now: afterExpiry });
      assert.equal(staleDisp.applied, false);
      assert.equal(staleDisp.staleLease, true);
      const staleFail = await store.markFailed(claimA.job.id, {
        correlationId: "cron-worker-A-0001", attemptCount: 1, deadLetter: true,
        nextAttemptAt: afterExpiry.toISOString(), errorCode: "SMTP_550",
      });
      assert.equal(staleFail.applied, false);
      assert.equal(staleFail.staleLease, true);

      // 5) Winning worker marks dispatched -> MUST SUCCEED
      const winDisp = await store.markDispatched(claimA.job.id, { correlationId: winnerToken, now: afterExpiry });
      assert.equal(winDisp.applied, true);
      assert.equal(winDisp.staleLease, false);

      // 6) Permanent SMTP 5xx dead-letters immediately on attempt 1 without retrying
      const permStore = createMemoryReminderStore();
      const permRes = await runDeadlineSchedulerSweep({
        now,
        deadlines: [{ id: "d-perm", scope: "live", ownerId, fileRef: "RB-PERM-001", dueDate: "2027-01-15", state: "confirmed" }],
        store: permStore,
        maxAttempts: 3,
        dispatcher: async () => {
          const err = new Error("Mailbox unavailable");
          err.code = "SMTP_550";
          throw err;
        },
      });
      assert.equal(permRes.deadLettered, 1);
      assert.equal(permRes.retrying, 0);

      if (realPool) await realPool.end();
    } finally {
      await db.close();
    }
  });

  test("RB-004: auth.logout supports local and global provider revocation scopes and reports status", async () => {
    const calls = [];
    const key = Buffer.alloc(32, 7);
    const cfg = { origin: "https://rullan-borromeo.vercel.app", authUrl: "https://example.supabase.co", authKey: "anon", encryption: key };
    const provider = async (url, init) => {
      calls.push({ url, method: init?.method });
      if (url.includes("/auth/v1/token?grant_type=password")) {
        return { ok: true, status: 200, data: { access_token: "hdr." + Buffer.from(JSON.stringify({ sub: "11111111-1111-4111-8111-111111111111", iss: cfg.authUrl + "/auth/v1", aud: "authenticated", role: "authenticated", is_anonymous: false, aal: "aal2", session_id: "22222222-2222-4222-8222-222222222222", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url") + ".sig", refresh_token: "ref", expires_in: 3600 } };
      }
      if (url.includes("/auth/v1/user")) {
        return { ok: true, status: 200, data: { id: "11111111-1111-4111-8111-111111111111", email: "lawyer@example.test", email_confirmed_at: "2026-12-01T00:00:00Z", factors: [{ id: "33333333-3333-4333-8333-333333333333", factor_type: "totp", status: "verified" }] } };
      }
      if (url.includes("/rest/v1/rpc/nomothea_portal_enrolled")) {
        return { ok: true, status: 200, data: true };
      }
      if (url.includes("/auth/v1/logout")) {
        return { ok: true, status: 204, data: null };
      }
      return { ok: true, status: 200, data: {} };
    };

    const service = createPortalService(cfg, { auth: authService(cfg, provider), provider });
    const signIn = await service.api(new Request(cfg.origin), { op: "auth.password", email: "lawyer@example.test", password: "correct-horse-battery-staple" });
    const sessionCookie = signIn.cookie[0].split(";")[0];

    const outGlobal = await service.api(new Request(cfg.origin, { headers: { cookie: sessionCookie } }), { op: "auth.logout", scope: "global" });
    assert.equal(outGlobal.state, "signed_out");
    assert.equal(outGlobal.logoutScope, "global");
    assert.equal(outGlobal.revocation, "revoked");
    assert.ok(calls.some((c) => c.url.endsWith("/auth/v1/logout?scope=global")));
  });

  test("RB-007 & branding hygiene: vercel.json enforces global CSP and zero legacy cali_workspace cookies remain", async () => {
    const vercelConfig = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
    const globalRule = vercelConfig.headers.find((h) => h.source === "/(.*)");
    assert.ok(globalRule, "Missing global /(.*) header rule in vercel.json");
    const headerKeys = new Set(globalRule.headers.map((h) => h.key));
    assert.ok(headerKeys.has("Content-Security-Policy"));
    assert.ok(headerKeys.has("Permissions-Policy"));
    assert.ok(headerKeys.has("X-Frame-Options"));
    assert.ok(headerKeys.has("X-Content-Type-Options"));
    assert.ok(headerKeys.has("Referrer-Policy"));
    assert.ok(
      Array.isArray(vercelConfig.crons) && vercelConfig.crons.some((c) => c.path === "/api/deadline-scheduler"),
      "Missing /api/deadline-scheduler cron in vercel.json",
    );

    const workspaceSrc = await readFile(new URL("../app/google-workspace.mjs", import.meta.url), "utf8");
    assert.equal(workspaceSrc.includes("cali_workspace"), false);
    assert.equal(workspaceSrc.includes("__Host-nomothea_workspace_state"), true);
    assert.equal(workspaceSrc.includes("__Host-nomothea_workspace_session"), true);
  });
});
