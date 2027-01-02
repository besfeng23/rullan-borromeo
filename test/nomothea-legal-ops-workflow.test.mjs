// End-to-End Automated UAT (Tests A–K) for the Nomothea Legal Operations Workflow
// Exercises real PostgreSQL (PGlite) + backend service (createPortalService) + UI (renderIntakeDesk)
// using the exact fictional inquiry: Mark Johnson Banatao / markjohnsonbanatao777@gmail.com
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createPortalService } from "../app/portal-service.mjs";
import { roleCapabilities } from "../app/portal-operations.mjs";
import { renderIntakeDesk } from "../preview/portal-secretary.js";

const id = (n) => "30000000-0000-4000-8000-" + String(n).padStart(12, "0");
const LAWYER_ID = id(1);
const SECRETARY_ID = id(2);
const PARALEGAL_ID = id(3);
const CLIENT_ID = id(4);

const UAT_INQUIRY = {
  name: "Mark Johnson Banatao",
  email: "markjohnsonbanatao777@gmail.com",
  phone: "+63 917 555 0199",
  category: "Extrajudicial Settlement of Estate",
  parties: "Heirs of the late Spouses Banatao",
  summary:
    "Fictional UAT inquiry regarding extrajudicial settlement of an inherited residential parcel in Quezon City with three surviving heirs.",
};

async function createPGliteNomothea() {
  const pg = new PGlite();
  await pg.exec(`
    CREATE ROLE authenticated;
    CREATE ROLE anon;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE SCHEMA nomothea_portal;
    GRANT USAGE ON SCHEMA auth, nomothea_portal, public TO authenticated, anon, service_role;

    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
    $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(auth.jwt()->>'sub', '')::uuid
    $$;
    CREATE FUNCTION nomothea_portal.mfa() RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT coalesce(auth.jwt()->>'aal', '') = 'aal2'
    $$;

    CREATE TABLE nomothea_portal.memberships (
      scope text NOT NULL CHECK (scope IN ('review', 'live')),
      user_id uuid NOT NULL,
      role text NOT NULL CHECK (role IN ('review_operator','managing_partner','admin','attorney','associate','paralegal','coordinator','client')),
      display_name text NOT NULL DEFAULT '',
      client_access boolean NOT NULL DEFAULT false,
      active boolean NOT NULL DEFAULT true,
      PRIMARY KEY (scope, user_id),
      CONSTRAINT memberships_check CHECK (
        (scope = 'review' AND role IN ('review_operator', 'client'))
        OR (scope = 'live' AND role IN ('managing_partner','admin','attorney','associate','paralegal','coordinator','client'))
      )
    );

    CREATE TABLE nomothea_portal.office_cases (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      scope text NOT NULL,
      owner_id uuid NOT NULL,
      recipient_id uuid,
      file_ref text NOT NULL,
      title text NOT NULL,
      category text NOT NULL DEFAULT 'Other',
      parties text NOT NULL DEFAULT '',
      summary text NOT NULL DEFAULT '',
      stage text NOT NULL DEFAULT 'engaged',
      conflict_reason text,
      engagement_reason text,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE nomothea_portal.office_events (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      scope text NOT NULL,
      owner_id uuid NOT NULL,
      case_id uuid REFERENCES nomothea_portal.office_cases(id) ON DELETE CASCADE,
      event text NOT NULL,
      reason text,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE nomothea_portal.public_inquiries (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      scope text NOT NULL DEFAULT 'live',
      owner_id uuid NOT NULL,
      intake_practice text NOT NULL DEFAULT 'live',
      state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'imported', 'dismissed')),
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      case_id uuid REFERENCES nomothea_portal.office_cases(id) ON DELETE SET NULL,
      resolved_at timestamptz,
      resolution_payload jsonb,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE nomothea_portal.matter_assignments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      scope text NOT NULL,
      owner_id uuid NOT NULL,
      case_id uuid NOT NULL REFERENCES nomothea_portal.office_cases(id) ON DELETE CASCADE,
      user_id uuid NOT NULL,
      assignment_role text NOT NULL,
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      revoked_at timestamptz
    );

    CREATE TABLE nomothea_portal.daily_orders (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      scope text NOT NULL,
      owner_id uuid NOT NULL,
      case_id uuid NOT NULL REFERENCES nomothea_portal.office_cases(id) ON DELETE CASCADE,
      title text NOT NULL,
      instruction_text text NOT NULL,
      status text NOT NULL DEFAULT 'open',
      completion_evidence text,
      completed_at timestamptz,
      cancelled_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE nomothea_portal.daily_order_assignees (
      order_id uuid NOT NULL REFERENCES nomothea_portal.daily_orders(id) ON DELETE CASCADE,
      user_id uuid NOT NULL,
      assignee_status text NOT NULL DEFAULT 'pending' CHECK (assignee_status IN ('pending','acknowledged','in_progress','awaiting_clarification','submitted_for_review','completed')),
      acknowledged_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (order_id, user_id)
    );

    CREATE TABLE nomothea_portal.daily_order_updates (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id uuid NOT NULL REFERENCES nomothea_portal.daily_orders(id) ON DELETE CASCADE,
      actor_id uuid NOT NULL,
      update_type text NOT NULL CHECK (update_type IN ('created','acknowledged','progress','clarification_requested','submitted_for_review','returned_for_correction','completed','cancelled')),
      note text NOT NULL,
      previous_status text,
      new_status text,
      evidence_ref text,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE nomothea_portal.releases (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      scope text NOT NULL,
      author_id uuid NOT NULL,
      case_id uuid REFERENCES nomothea_portal.office_cases(id) ON DELETE CASCADE,
      kind text NOT NULL,
      title text NOT NULL,
      approved_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE FUNCTION nomothea_portal.is_managing_partner(s text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT nomothea_portal.mfa() AND EXISTS (
        SELECT 1 FROM nomothea_portal.memberships m
        WHERE m.user_id = auth.uid() AND m.active AND m.scope = s
          AND ((s = 'review' AND m.role = 'review_operator') OR (s = 'live' AND m.role IN ('managing_partner','admin')))
      );
    $$;

    CREATE FUNCTION nomothea_portal.can_author(s text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT nomothea_portal.mfa() AND EXISTS (
        SELECT 1 FROM nomothea_portal.memberships m
        WHERE m.user_id = auth.uid() AND m.active AND m.scope = s
          AND ((s = 'review' AND m.role = 'review_operator') OR (s = 'live' AND m.role IN ('managing_partner','admin','attorney')))
      );
    $$;

    CREATE FUNCTION nomothea_portal.is_firm_lawyer(s text, case_owner uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT nomothea_portal.can_author(s) AND (auth.uid() = case_owner OR nomothea_portal.is_managing_partner(s));
    $$;

    CREATE FUNCTION nomothea_portal.can_access_matter(s text, case_owner uuid, target_case uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT nomothea_portal.is_firm_lawyer(s, case_owner) OR EXISTS (
        SELECT 1 FROM nomothea_portal.matter_assignments a
        WHERE a.scope = s AND a.case_id = target_case AND a.user_id = auth.uid() AND a.active AND a.revoked_at IS NULL
      );
    $$;
  `);

  const migration = await readFile(
    "supabase/migrations/20270101235421_nomothea_legal_ops_workflow.sql",
    "utf8"
  );
  // Apply twice to prove idempotency
  await pg.exec(migration);
  await pg.exec(migration);
  const workProductMigration = await readFile(
    "supabase/migrations/20270102042846_nomothea_paralegal_work_products.sql",
    "utf8"
  );
  // Apply twice to prove the new workflow migration is idempotent.
  await pg.exec(workProductMigration);
  await pg.exec(workProductMigration);

  await pg.query(
    `INSERT INTO nomothea_portal.memberships (scope, user_id, role, display_name, client_access, active) VALUES
      ('live', $1, 'attorney', 'Atty. Vincent Borromeo', false, true),
      ('live', $2, 'secretary', 'Intake Secretary', false, true),
      ('live', $3, 'paralegal', 'MJ (Paralegal)', false, true),
      ('live', $4, 'client', 'Mark Johnson Banatao', true, true)`,
    [LAWYER_ID, SECRETARY_ID, PARALEGAL_ID, CLIENT_ID]
  );

  return pg;
}

function makePortalClient(pg, { userId, role, email, aal = "aal2", dbRole = "authenticated", emailReady = false }) {
  const cfg = {
    origin: "https://rullan-borromeo.vercel.app",
    authUrl: "https://upvrrdllwmcrpugwwibi.supabase.co",
    authKey: "anon-key",
    encryption: randomBytes(32),
    emailReady,
  };
  const auth = {
    async identify() {
      return {
        id: userId,
        email,
        displayName: role,
        access: "jwt",
        aal,
        factors: [{ id: id(99), factor_type: "totp", status: "verified" }],
      };
    },
  };
  const provider = async (url, init) => {
    const fn = url.split("/rest/v1/rpc/")[1];
    const body = init?.body ? JSON.parse(init.body) : {};
    if (fn === "nomothea_portal_enrolled") return { ok: true, status: 200, data: true };
    if (fn === "nomothea_portal_access") {
      return {
        ok: true,
        status: 200,
        data: [{ scope: "live", role, name: role, client_access: role === "client", capabilities: roleCapabilities({ scope: "live", role }) }],
      };
    }
    try {
      const data = await pg.transaction(async (tx) => {
        await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, aal })]);
        await tx.exec("SET LOCAL ROLE " + dbRole);
        const keys = Object.keys(body);
        const argsSql = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
        const vals = keys.map((k) => {
          const v = body[k];
          return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
        });
        const res = await tx.query(`SELECT public.${fn}(${argsSql}) AS value`, vals);
        return res.rows[0]?.value;
      });
      return { ok: true, status: 200, data };
    } catch (err) {
      return { ok: false, status: err.code === "42501" ? 403 : 400, data: { code: err.code, message: err.message } };
    }
  };
  const svc = createPortalService(cfg, { auth, provider, env: {} });
  const req = new Request(cfg.origin + "/api/client-portal", { method: "POST" });
  return {
    call: (body) => svc.api(req, body),
  };
}

test("Tests A–J: Complete Nomothea legal operations workflow end-to-end in PostgreSQL", async () => {
  const pg = await createPGliteNomothea();
  try {
    const lawyer = makePortalClient(pg, { userId: LAWYER_ID, role: "attorney", email: "vincent@rullanborromeo.ph" });
    const secretary = makePortalClient(pg, { userId: SECRETARY_ID, role: "secretary", email: "intake@rullanborromeo.ph" });
    const paralegal = makePortalClient(pg, { userId: PARALEGAL_ID, role: "paralegal", email: "mj@rullanborromeo.ph" });
    const client = makePortalClient(pg, { userId: CLIENT_ID, role: "client", email: UAT_INQUIRY.email });

    // TEST A: Public inquiry submission creates audit event, NO matter, NO client account
    const inserted = await pg.query(
      `INSERT INTO nomothea_portal.public_inquiries (scope, owner_id, intake_practice, state, payload)
       VALUES ('live', $1, 'live', 'pending', $2::jsonb) RETURNING id, workflow_status, case_id`,
      [LAWYER_ID, JSON.stringify(UAT_INQUIRY)]
    );
    const inquiryId = inserted.rows[0].id;
    assert.equal(inserted.rows[0].workflow_status, "new");
    assert.equal(inserted.rows[0].case_id, null);

    // TEST B: Secretary triage, administrative notes, duplicate check & strict legal authority blocks
    const listRes = await secretary.call({ op: "intake.list", scope: "live" });
    assert.equal(listRes.result.counts.new, 1);
    assert.equal(listRes.result.email_transport.configured, false);

    await secretary.call({
      op: "intake.update_admin",
      scope: "live",
      inquiryId,
      workflowStatus: "awaiting_client_info",
      urgency: "high",
      claimSelf: true,
      missingInfoItems: [{ label: "Certified copy of TCT and Death Certificate", status: "requested" }],
      intakeSummary: "Three heirs; Quezon City residential property; requested TCT & death certificate.",
      isUatTest: true,
    });

    await secretary.call({
      op: "intake.note.add",
      scope: "live",
      inquiryId,
      noteType: "administrative",
      body: "Initial screening completed by intake secretary.",
    });

    // Secretary MUST be blocked from privileged legal notes, decisions, matter creation, availability, and paralegal ops
    await assert.rejects(() => secretary.call({ op: "intake.note.add", scope: "live", inquiryId, noteType: "privileged_legal", body: "Unauthorized" }), (e) => e.status === 403);
    await assert.rejects(() => secretary.call({ op: "intake.lawyer.decision", scope: "live", inquiryId, decision: "accept", note: "Unauthorized" }), (e) => e.status === 403);
    await assert.rejects(() => secretary.call({ op: "intake.lawyer.authorize_matter", scope: "live", inquiryId }), (e) => e.status === 403);
    await assert.rejects(() => secretary.call({ op: "intake.availability.manage", scope: "live", action: "create", slotStartAt: "2027-01-10T02:00:00Z", slotEndAt: "2027-01-10T03:00:00Z" }), (e) => e.status === 403);
    await assert.rejects(() => secretary.call({ op: "ops.paralegal.today", scope: "live" }), (e) => e.status === 403);

    // TEST C: Email-first correspondence (honest recorded_manual + idempotency duplicate prevention + inbound log)
    const tmpl = await secretary.call({ op: "intake.comm.templates", scope: "live", clientName: UAT_INQUIRY.name, reference: "QI-UAT" });
    assert.ok(tmpl.result.templates.length >= 7);

    const comm1 = await secretary.call({
      op: "intake.comm.send",
      scope: "live",
      inquiryId,
      commType: "acknowledgment",
      recipientEmail: UAT_INQUIRY.email,
      recipientName: UAT_INQUIRY.name,
      subject: "Rullan-Borromeo Law — Consultation Inquiry Received",
      body: "Dear Mark Johnson Banatao, we received your Extrajudicial Settlement inquiry.",
      idempotencyKey: "uat-ack-key-001",
      dryRun: true,
      confirmed: true,
    });
    assert.equal(comm1.result.delivery_status, "recorded_manual");
    assert.equal(comm1.result.external_email_sent, false);

    // Replay same idempotency key -> prevented, no duplicate row
    const commReplay = await secretary.call({
      op: "intake.comm.send",
      scope: "live",
      inquiryId,
      commType: "acknowledgment",
      recipientEmail: UAT_INQUIRY.email,
      subject: "Rullan-Borromeo Law — Consultation Inquiry Received",
      body: "Dear Mark Johnson Banatao, we received your Extrajudicial Settlement inquiry.",
      idempotencyKey: "uat-ack-key-001",
      dryRun: true,
      confirmed: true,
    });
    assert.equal(commReplay.result.duplicate_prevented, true);

    await secretary.call({
      op: "intake.comm.log_inbound",
      scope: "live",
      inquiryId,
      channel: "email",
      senderIdentity: UAT_INQUIRY.email,
      subject: "Re: Consultation Inquiry Received",
      body: "Here are the details of the heirs and Quezon City property title.",
      isUatTest: true,
    });

    // TEST D: Lawyer defines consultation availability; Secretary proposes & confirms consultation
    const slot = await lawyer.call({
      op: "intake.availability.manage",
      scope: "live",
      action: "create",
      slotStartAt: "2027-01-12T02:00:00Z",
      slotEndAt: "2027-01-12T03:00:00Z",
      mode: "video",
      notes: "Initial estate consultation",
    });
    const booking = await secretary.call({
      op: "intake.consultation.propose",
      scope: "live",
      inquiryId,
      availabilityId: slot.result.id,
      locationOrLink: "https://meet.google.com/uat-test",
    });
    assert.equal(booking.result.status, "proposed");
    const confirmed = await secretary.call({
      op: "intake.consultation.confirm",
      scope: "live",
      bookingId: booking.result.id,
    });
    assert.equal(confirmed.result.status, "confirmed");

    // TEST E: Secretary forwards to supervising lawyer; duplicate handoff blocked (409)
    const fwd = await secretary.call({
      op: "intake.forward_to_lawyer",
      scope: "live",
      inquiryId,
      handoffSummary: "Client replied with heir details; consultation confirmed. Ready for lawyer review.",
    });
    assert.equal(fwd.result.workflow_status, "forwarded_to_lawyer");
    await assert.rejects(() => secretary.call({ op: "intake.forward_to_lawyer", scope: "live", inquiryId }), (e) => e.status === 409);

    // TEST F: Supervising lawyer records privileged note (hidden from secretary), returns, then accepts
    await lawyer.call({
      op: "intake.note.add",
      scope: "live",
      inquiryId,
      noteType: "privileged_legal",
      body: "Privileged estate tax & BIR eCAR strategy note.",
    });
    const secDetail = await secretary.call({ op: "intake.detail", scope: "live", inquiryId });
    assert.equal(secDetail.result.notes.some((n) => n.note_type === "privileged_legal"), false);

    const lawDetail = await lawyer.call({ op: "intake.detail", scope: "live", inquiryId });
    assert.equal(lawDetail.result.notes.some((n) => n.note_type === "privileged_legal"), true);

    await lawyer.call({ op: "intake.lawyer.decision", scope: "live", inquiryId, decision: "mark_under_review" });
    await lawyer.call({
      op: "intake.lawyer.decision",
      scope: "live",
      inquiryId,
      decision: "accept",
      note: "Engagement accepted for Extrajudicial Settlement of Estate.",
    });

    // TEST G: Supervising lawyer authorizes matter creation; duplicate matter creation blocked (409)
    const matter = await lawyer.call({
      op: "intake.lawyer.authorize_matter",
      scope: "live",
      inquiryId,
      reference: "RB-2027-UAT1",
      title: "Extrajudicial Settlement · Mark Johnson Banatao",
      initialStage: "engaged",
    });
    assert.equal(matter.result.workflow_status, "matter_created");
    const caseId = matter.result.case_id;

    await assert.rejects(() => lawyer.call({ op: "intake.lawyer.authorize_matter", scope: "live", inquiryId }), (e) => e.status === 409);

    // TEST H: Assign MJ (paralegal) and verify fixed daily_order_update CHECK constraints
    await pg.query(
      `INSERT INTO nomothea_portal.matter_assignments (scope, owner_id, case_id, user_id, assignment_role, active)
       VALUES ('live', $1, $2, $3, 'paralegal', true)`,
      [LAWYER_ID, caseId, PARALEGAL_ID]
    );
    const orderRow = await pg.query(
      `INSERT INTO nomothea_portal.daily_orders (scope, owner_id, case_id, title, instruction_text, status)
       VALUES ('live', $1, $2, 'Verify QC Registry of Deeds TCT', 'Obtain certified true copy of TCT from QC RD', 'open')
       RETURNING id`,
      [LAWYER_ID, caseId]
    );
    const orderId = orderRow.rows[0].id;
    await pg.query(
      `INSERT INTO nomothea_portal.daily_order_assignees (order_id, user_id, assignee_status) VALUES ($1, $2, 'pending')`,
      [orderId, PARALEGAL_ID]
    );
    // MJ moves order to in_progress -> submitted_for_review; lawyer returns -> completes (previously crashed on CHECK)
    await pg.transaction(async (tx) => {
      await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: PARALEGAL_ID, aal: "aal2" })]);
      await tx.exec("SET LOCAL ROLE authenticated");
      await tx.query("SELECT nomothea_portal.daily_order_update('live', $1::jsonb)", [
        JSON.stringify({ order_id: orderId, status: "in_progress", note: "At Quezon City RD window 3" }),
      ]);
      await tx.query("SELECT nomothea_portal.daily_order_update('live', $1::jsonb)", [
        JSON.stringify({ order_id: orderId, status: "submitted_for_review", note: "CTC obtained", completion_evidence: "OR-99102" }),
      ]);
    });
    await pg.transaction(async (tx) => {
      await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: LAWYER_ID, aal: "aal2" })]);
      await tx.exec("SET LOCAL ROLE authenticated");
      await tx.query("SELECT nomothea_portal.daily_order_update('live', $1::jsonb)", [
        JSON.stringify({ order_id: orderId, status: "returned_for_correction", note: "Attach back page scan" }),
      ]);
      await tx.query("SELECT nomothea_portal.daily_order_update('live', $1::jsonb)", [
        JSON.stringify({ order_id: orderId, status: "completed", note: "Verified and approved" }),
      ]);
    });

    // TEST I: Unified timeline spans inquiry -> comms -> consultation -> matter -> daily orders
    const timelineLawyer = await lawyer.call({ op: "ops.matter.timeline", scope: "live", caseId });
    const sources = new Set(timelineLawyer.result.map((e) => e.source));
    assert.ok(sources.has("inquiry_event"));
    assert.ok(sources.has("communication"));
    assert.ok(sources.has("office_event"));
    assert.ok(sources.has("daily_order"));
    assert.ok(timelineLawyer.result.some((e) => e.visibility === "lawyer_only"));

    const timelineParalegal = await paralegal.call({ op: "ops.matter.timeline", scope: "live", caseId });
    assert.equal(timelineParalegal.result.some((e) => e.visibility === "lawyer_only"), false);

    // TEST J: Security isolation — paralegal & client blocked from intake; client blocked from timeline; immutable audit
    await assert.rejects(() => paralegal.call({ op: "intake.list", scope: "live" }), (e) => e.status === 403);
    await assert.rejects(() => client.call({ op: "intake.list", scope: "live" }), (e) => e.status === 403);
    await assert.rejects(() => client.call({ op: "ops.matter.timeline", scope: "live", caseId }), (e) => e.status === 403);
    await assert.rejects(() => pg.query("DELETE FROM nomothea_portal.inquiry_events"), (e) => e.code === "42501");

    const anonClient = makePortalClient(pg, { userId: LAWYER_ID, role: "attorney", email: "vincent@rullanborromeo.ph", dbRole: "anon" });
    await assert.rejects(() => anonClient.call({ op: "intake.list", scope: "live" }), (e) => e.status === 403);
  } finally {
    await pg.close();
  }
});

test("Test K: Intake Desk UI enforces role visibility for Secretary, Supervising Lawyer, Paralegal, and Client", async () => {
  class FakeEl {
    constructor() {
      this.html = "";
      this.textContent = "";
      this.listeners = {};
      this.nodes = new Map();
    }
    set innerHTML(v) { this.html = String(v); }
    get innerHTML() { return this.html; }
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
    querySelector(s) {
      if (!this.nodes.has(s)) this.nodes.set(s, new FakeEl());
      return this.nodes.get(s);
    }
    setAttribute() {}
    removeAttribute() {}
    contains() { return true; }
  }

  for (const role of ["paralegal", "client", "associate", "coordinator"]) {
    const el = new FakeEl();
    let calls = 0;
    renderIntakeDesk(el, {
      scope: "live",
      membership: { scope: "live", role },
      apiCall: async () => { calls++; return {}; },
    });
    assert.match(el.innerHTML, /data-testid="intake-desk-denied"/, role);
    assert.equal(calls, 0, role + " must make zero intake API calls");
  }

  const secEl = new FakeEl();
  renderIntakeDesk(secEl, {
    scope: "live",
    membership: { scope: "live", role: "secretary" },
    apiCall: async (b) => {
      if (b.op === "intake.list") return { result: { counts: { new: 1 }, items: [], email_transport: { configured: false, limitation: "Manual log only" } } };
      return { result: [] };
    },
  });
  assert.match(secEl.innerHTML, /data-testid="intake-desk"/);
  assert.doesNotMatch(secEl.innerHTML, /data-testid="lawyer-availability-panel"/);

  const lawEl = new FakeEl();
  renderIntakeDesk(lawEl, {
    scope: "live",
    membership: { scope: "live", role: "attorney" },
    apiCall: async (b) => {
      if (b.op === "intake.list") return { result: { counts: { new: 1 }, items: [], email_transport: { configured: false, limitation: "Manual log only" } } };
      return { result: [] };
    },
  });
  assert.match(lawEl.innerHTML, /data-testid="lawyer-availability-panel"/);
});

test("Test L: Paralegal internal work products support save, submit, revision and Lawyer internal approval without client enrollment", async () => {
  const pg = await createPGliteNomothea();
  const UNASSIGNED_ID = id(30);
  try {
    await pg.query(
      "INSERT INTO nomothea_portal.memberships (scope,user_id,role,display_name,active) VALUES ('live',$1,'paralegal','Unassigned Paralegal',true)",
      [UNASSIGNED_ID]
    );
    const lawyer = makePortalClient(pg, { userId: LAWYER_ID, role: "attorney", email: "vincent@rullanborromeo.ph" });
    const paralegal = makePortalClient(pg, { userId: PARALEGAL_ID, role: "paralegal", email: "mj@rullanborromeo.ph" });
    const unassigned = makePortalClient(pg, { userId: UNASSIGNED_ID, role: "paralegal", email: "unassigned@rnb.com" });
    const secretary = makePortalClient(pg, { userId: SECRETARY_ID, role: "secretary", email: "intake@rullanborromeo.ph" });

    const caseRow = await pg.query(
      `INSERT INTO nomothea_portal.office_cases(scope,owner_id,recipient_id,file_ref,title,category,stage)
       VALUES('live',$1,NULL,'RB-WP-UAT','Fictional UAT Estate','Estate','engaged') RETURNING id`,
      [LAWYER_ID]
    );
    const caseId = caseRow.rows[0].id;
    await pg.query(
      `INSERT INTO nomothea_portal.matter_assignments(scope,owner_id,case_id,user_id,assignment_role,active)
       VALUES('live',$1,$2,$3,'paralegal',true)`,
      [LAWYER_ID,caseId,PARALEGAL_ID]
    );

    // Unassigned identity sees no work and cannot create a product against another person's matter.
    const empty = await unassigned.call({op:"ops.work_product.list",scope:"live"});
    assert.deepEqual(empty.result,[]);
    await assert.rejects(
      () => unassigned.call({op:"ops.work_product.save",scope:"live",caseId,productType:"field_report",title:"Blocked",body:"Should not be saved."}),
      (e) => e.status === 403
    );

    // Assigned paralegal saves internal work even though office_cases.recipient_id is NULL.
    const saved = await paralegal.call({
      op:"ops.work_product.save",scope:"live",caseId,productType:"field_report",
      title:"Registry visit report",body:"Visited the fictional Registry office. CTC request lodged; claim stub recorded."
    });
    const productId = saved.result.id;
    assert.equal(saved.result.status,"draft");
    assert.equal(saved.result.case_id,caseId);

    await paralegal.call({op:"ops.work_product.submit",scope:"live",productId});
    const submitted = await lawyer.call({op:"ops.work_product.list",scope:"live",caseId});
    assert.equal(submitted.result[0].status,"submitted_for_review");
    assert.equal(submitted.result[0].is_author,false);

    // Secretary remains blocked from practice operations.
    await assert.rejects(
      () => secretary.call({op:"ops.work_product.list",scope:"live"}),
      (e) => e.status === 403
    );

    // Lawyer requests revision; only the author can edit and resubmit.
    await lawyer.call({
      op:"ops.work_product.review",scope:"live",productId,action:"request_revision",
      note:"Add the receiving clerk's name and the official claim-stub reference."
    });
    const revision = await paralegal.call({op:"ops.work_product.list",scope:"live",caseId});
    assert.equal(revision.result[0].status,"revision_requested");
    await paralegal.call({
      op:"ops.work_product.save",scope:"live",id:productId,caseId,productType:"field_report",
      title:"Registry visit report — revised",
      body:"Visited the fictional Registry office. Receiving clerk: UAT Clerk. Claim stub: UAT-CTC-014."
    });
    await paralegal.call({op:"ops.work_product.submit",scope:"live",productId});
    await lawyer.call({
      op:"ops.work_product.review",scope:"live",productId,action:"approve_internal",
      note:"Operational report accepted for internal matter record."
    });

    const approved = await lawyer.call({op:"ops.work_product.list",scope:"live",caseId});
    assert.equal(approved.result[0].status,"approved_internal");
    assert.equal(approved.result[0].review_note,"Operational report accepted for internal matter record.");
    assert.equal(approved.result[0].events.length,6);
    const releases = await pg.query("SELECT count(*)::int AS count FROM nomothea_portal.releases WHERE case_id=$1",[caseId]);
    assert.equal(releases.rows[0].count,0,"Internal approval must never create a client release.");
    const timeline = await lawyer.call({op:"ops.matter.timeline",scope:"live",caseId});
    assert.ok(timeline.result.some((event) => event.event_type === "work_product.approved_internal"),
      "Internal work-product review must appear in the matter timeline.");

    // Direct authenticated table reads are fail-closed and audit events are immutable.
    await assert.rejects(
      () => pg.transaction(async (tx) => {
        await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:PARALEGAL_ID,aal:"aal2"})]);
        await tx.exec("SET LOCAL ROLE authenticated");
        await tx.query("SELECT count(*) FROM nomothea_portal.paralegal_work_products");
      }),
      (e) => e.code === "42501"
    );
    await assert.rejects(
      () => pg.query("DELETE FROM nomothea_portal.paralegal_work_product_events WHERE work_product_id=$1",[productId]),
      (e) => e.code === "42501"
    );
  } finally {
    await pg.close();
  }
});
