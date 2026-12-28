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
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    return {
      exec: (sql) => client.query(sql),
      query: (sql, params) => client.query(sql, params),
      close: () => client.end(),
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

    // Second run deduplicates d-approved and dead-letters d-flaky on attempt 2
    const run2 = await runDeadlineSchedulerSweep({ now, deadlines, store, dispatcher, maxAttempts: 2 });
    assert.equal(run2.deduplicated, 1);
    assert.equal(run2.dispatched, 0);
    assert.equal(run2.deadLettered, 1);
    assert.equal(dispatched.length, 1);

    // Third run deduplicates both d-approved and dead-lettered d-flaky
    const run3 = await runDeadlineSchedulerSweep({ now, deadlines, store, dispatcher, maxAttempts: 2 });
    assert.equal(run3.deduplicated, 2);
    assert.equal(
      buildReminderIdempotencyKey({ scope: "live", deadlineId: "d-approved", reminderKind: "due_3d", dueDate: "2027-01-15", todayManila: "2027-01-12" }),
      "live:d-approved:due_3d:2027-01-15",
    );
  });

  test("RB-005: Vercel Cron endpoint enforces fail-closed Bearer secret authentication", async () => {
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

    const unconfigured = createDeadlineSchedulerHandler({ env: {} });
    const r503 = mockRes();
    await unconfigured({ method: "GET", headers: {} }, r503);
    assert.equal(r503.statusCode, 503);

    const configured = createDeadlineSchedulerHandler({
      env: { CRON_SECRET: secret },
      loadDeadlines: async () => [],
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
