import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createPortalService } from "../app/portal-service.mjs";
import { roleCapabilities } from "../app/portal-operations.mjs";
import { renderOperationsHub } from "../preview/portal-ops-hub.js";
import { renderAssignmentsWorkspace } from "../preview/portal-assignments.js";

const CASE_ID = "2726c95d-7224-4e86-871c-f897201a5dfc";
const STAFF_ID = "39d2c79d-9ab0-487a-8bc0-58cdec3f08d9";
const USER_ID = "68163056-88c5-477b-b91b-86d5950a0853";

function makeHarness(role, scope = "live") {
  const calls = [];
  const cfg = {
    origin: "https://rullan-borromeo.vercel.app",
    authUrl: "https://upvrrdllwmcrpugwwibi.supabase.co",
    authKey: "anon-key",
    encryption: randomBytes(32),
    emailReady: false,
  };
  const auth = {
    async identify() {
      return {
        id: USER_ID,
        email: "staff@rullanborromeo.ph",
        displayName: role,
        access: "jwt",
        aal: "aal2",
        factors: [
          {
            id: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",
            factor_type: "totp",
            status: "verified",
          },
        ],
      };
    },
  };
  const provider = async (url, init) => {
    const fn = url.split("/rest/v1/rpc/")[1];
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ fn, body });
    if (fn === "nomothea_portal_enrolled")
      return { ok: true, status: 200, data: true };
    if (fn === "nomothea_portal_access") {
      return {
        ok: true,
        status: 200,
        data: [
          {
            scope,
            role,
            name: role,
            client_access: false,
            capabilities: roleCapabilities({ scope, role }),
          },
        ],
      };
    }
    if (fn === "nomothea_matter_assignment_board") {
      return {
        ok: true,
        status: 200,
        data: {
          scope,
          matters: [
            {
              id: CASE_ID,
              file_ref: "Test",
              title: "Test matter",
              stage: "conflict_cleared",
              assignments: [],
            },
          ],
          staff: [
            { user_id: STAFF_ID, name: "MJ (Paralegal)", role: "paralegal" },
          ],
        },
      };
    }
    if (fn === "nomothea_matter_assign_staff") {
      return {
        ok: true,
        status: 200,
        data: {
          id: "a",
          case_id: body.target_case,
          user_id: body.target_user,
          active: body.p_active,
        },
      };
    }
    return { ok: true, status: 200, data: [] };
  };
  const svc = createPortalService(cfg, { auth, provider });
  const req = new Request(cfg.origin + "/api/client-portal", {
    method: "POST",
  });
  return { svc, req, calls };
}

test("supervising lawyers can read the assignment board and assign or revoke staff", async () => {
  for (const role of ["attorney", "managing_partner", "admin"]) {
    const h = makeHarness(role);
    const board = await h.svc.api(h.req, {
      op: "ops.matter.assignments",
      scope: "live",
    });
    assert.equal(board.result.matters[0].id, CASE_ID);
    await h.svc.api(h.req, {
      op: "ops.matter.assign",
      scope: "live",
      caseId: CASE_ID,
      userId: STAFF_ID,
      role: "paralegal",
    });
    await h.svc.api(h.req, {
      op: "ops.matter.assign",
      scope: "live",
      caseId: CASE_ID,
      userId: STAFF_ID,
      role: "paralegal",
      active: false,
    });
    const writes = h.calls
      .filter((c) => c.fn === "nomothea_matter_assign_staff")
      .map((c) => c.body);
    assert.deepEqual(
      writes.map((b) => [b.p_role, b.p_active, b.target_user]),
      [
        ["paralegal", true, STAFF_ID],
        ["paralegal", false, STAFF_ID],
      ],
    );
  }
  const review = makeHarness("review_operator", "review");
  await review.svc.api(review.req, {
    op: "ops.matter.assignments",
    scope: "review",
  });
});

test("attorney assignments are stored with the database role name", async () => {
  const h = makeHarness("attorney");
  await h.svc.api(h.req, {
    op: "ops.matter.assign",
    scope: "live",
    caseId: CASE_ID,
    userId: STAFF_ID,
    role: "attorney",
  });
  const call = h.calls.find((c) => c.fn === "nomothea_matter_assign_staff");
  assert.equal(call.body.p_role, "lawyer");
});

test("paralegals, associates, coordinators and clients cannot read or change assignments", async () => {
  for (const [role, scope] of [
    ["paralegal", "live"],
    ["associate", "live"],
    ["coordinator", "live"],
    ["client", "live"],
  ]) {
    const h = makeHarness(role, scope);
    for (const body of [
      { op: "ops.matter.assignments", scope },
      {
        op: "ops.matter.assign",
        scope,
        caseId: CASE_ID,
        userId: STAFF_ID,
        role: "paralegal",
      },
      {
        op: "ops.matter.assign",
        scope,
        caseId: CASE_ID,
        userId: STAFF_ID,
        role: "paralegal",
        active: false,
      },
    ]) {
      await assert.rejects(
        () => h.svc.api(h.req, body),
        (err) => err.status === 403,
        role + " " + body.op,
      );
    }
    assert.equal(
      h.calls.filter((c) =>
        [
          "nomothea_matter_assignment_board",
          "nomothea_matter_assign_staff",
        ].includes(c.fn),
      ).length,
      0,
      role + " must not reach assignment RPCs",
    );
  }
});

class Element {
  constructor(tag = "div") {
    this.tag = tag;
    this.dataset = {};
    this.children = [];
    this.listeners = {};
    this.nodes = new Map();
    this.html = "";
    this.textContent = "";
    this.value = "";
    this.disabled = false;
    this.attrs = {};
  }
  set innerHTML(v) {
    this.html = String(v);
  }
  get innerHTML() {
    return this.html;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  querySelector(selector) {
    if (!this.nodes.has(selector))
      this.nodes.set(selector, new Element(selector));
    return this.nodes.get(selector);
  }
  querySelectorAll(selector) {
    if (selector !== "[data-hub-tab]") return [];
    return [...this.html.matchAll(/data-hub-tab="([^"]+)"/g)].map((m) => {
      const b = new Element("button");
      b.dataset.hubTab = m[1];
      return b;
    });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  removeAttribute(k) {
    delete this.attrs[k];
  }
  contains() {
    return true;
  }
}

async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

function fire(el, type, target, extra = {}) {
  return Promise.all(
    (el.listeners[type] || []).map((fn) =>
      fn({ target, preventDefault() {}, ...extra }),
    ),
  );
}

function boardFixture(assigned) {
  return {
    matters: [
      {
        id: CASE_ID,
        file_ref: "Test",
        title: "Test matter",
        stage: "conflict_cleared",
        assignments: assigned
          ? [
              {
                id: "x",
                user_id: STAFF_ID,
                name: "MJ (Paralegal)",
                assignment_role: "paralegal",
                active: true,
              },
            ]
          : [],
      },
    ],
    staff: [{ user_id: STAFF_ID, name: "MJ (Paralegal)", role: "paralegal" }],
  };
}

test("assignment panel lists matters and assignees, assigns and revokes, and reports success", async () => {
  const previous = globalThis.FormData;
  globalThis.FormData = class {
    constructor(form) {
      this.form = form;
    }
    get(name) {
      return this.form.values?.[name] ?? null;
    }
  };
  try {
    const el = new Element();
    const calls = [];
    let assigned = false;
    renderAssignmentsWorkspace(el, {
      scope: "live",
      membership: { scope: "live", role: "attorney" },
      apiCall: async (body) => {
        calls.push(body);
        if (body.op === "ops.matter.assignments")
          return { result: boardFixture(assigned) };
        if (body.op === "ops.matter.assign") {
          assigned = body.active !== false;
          return { result: {} };
        }
        throw new Error("unexpected " + body.op);
      },
    });
    await settle();
    const board = el.querySelector('[data-role="assign-board"]');
    const status = el.querySelector('[data-role="assign-status"]');
    assert.match(board.innerHTML, /Test matter/);
    assert.match(board.innerHTML, /No staff assigned to this matter yet/);
    assert.match(board.innerHTML, /MJ \(Paralegal\) · Paralegal/);

    const form = {
      dataset: { caseId: CASE_ID },
      values: { user_id: STAFF_ID },
    };
    await fire(el, "submit", { closest: () => form });
    await settle();
    assert.deepEqual(
      calls.find((c) => c.op === "ops.matter.assign"),
      {
        op: "ops.matter.assign",
        scope: "live",
        caseId: CASE_ID,
        userId: STAFF_ID,
        role: "paralegal",
        active: true,
      },
    );
    assert.match(board.innerHTML, /MJ \(Paralegal\)/);
    assert.match(board.innerHTML, /data-revoke-user="/);
    assert.equal(
      status.textContent,
      "MJ (Paralegal) is now assigned to Test — Test matter.",
    );

    await fire(el, "click", {
      closest: () => ({
        dataset: {
          revokeCase: CASE_ID,
          revokeUser: STAFF_ID,
          revokeRole: "paralegal",
        },
      }),
    });
    await settle();
    assert.equal(
      calls.filter((c) => c.op === "ops.matter.assign").at(-1).active,
      false,
    );
    assert.equal(
      status.textContent,
      "MJ (Paralegal) was revoked from Test — Test matter.",
    );
  } finally {
    if (previous === undefined) delete globalThis.FormData;
    else globalThis.FormData = previous;
  }
});

test("assignment panel shows server errors and denies non-supervising roles in the UI", async () => {
  const el = new Element();
  renderAssignmentsWorkspace(el, {
    scope: "live",
    membership: { scope: "live", role: "attorney" },
    apiCall: async (body) => {
      if (body.op === "ops.matter.assignments")
        return { result: boardFixture(true) };
      const err = new Error(
        "Only an authorized lawyer can manage matter assignments",
      );
      err.status = 403;
      throw err;
    },
  });
  await settle();
  await fire(el, "click", {
    closest: () => ({
      dataset: {
        revokeCase: CASE_ID,
        revokeUser: STAFF_ID,
        revokeRole: "paralegal",
      },
    }),
  });
  await settle();
  assert.match(
    el.querySelector('[data-role="assign-status"]').innerHTML,
    /Only an authorized lawyer can manage matter assignments/,
  );

  const loadFail = new Element();
  renderAssignmentsWorkspace(loadFail, {
    scope: "live",
    membership: { scope: "live", role: "attorney" },
    apiCall: async () => {
      throw new Error("The records service is unavailable.");
    },
  });
  await settle();
  assert.match(
    loadFail.querySelector('[data-role="assign-board"]').innerHTML,
    /The records service is unavailable/,
  );

  for (const role of ["paralegal", "associate", "coordinator", "client"]) {
    const denied = new Element();
    let called = 0;
    renderAssignmentsWorkspace(denied, {
      scope: "live",
      membership: { scope: "live", role },
      apiCall: async () => {
        called++;
        return { result: boardFixture(false) };
      },
    });
    await settle();
    assert.match(denied.innerHTML, /data-testid="assignments-denied"/, role);
    assert.equal(called, 0, role);
  }
});

test("operations hub shows the Matter Assignments tab only to supervising lawyers", async () => {
  for (const [role, expected] of [
    ["attorney", true],
    ["managing_partner", true],
    ["paralegal", false],
    ["associate", false],
    ["coordinator", false],
  ]) {
    const hub = new Element();
    hub.nodes.set('[data-role="hub-body"]', new Element());
    renderOperationsHub(hub, {
      scope: "live",
      membership: { scope: "live", role },
      apiCall: async () => ({ result: [] }),
    });
    await settle();
    assert.equal(
      hub.innerHTML.includes('data-hub-tab="assignments"'),
      expected,
      role,
    );
  }
});

test("assignment board migration restricts reads to supervising lawyers and owned matters", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
      CREATE SCHEMA auth; CREATE SCHEMA nomothea_portal;
      GRANT USAGE ON SCHEMA auth, nomothea_portal, public TO authenticated, anon, service_role;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
      CREATE FUNCTION nomothea_portal.mfa() RETURNS boolean LANGUAGE sql STABLE AS $$
        SELECT coalesce(auth.jwt()->>'aal','')='aal2' $$;
      CREATE TABLE nomothea_portal.memberships(scope text,user_id uuid,role text,display_name text,active boolean);
      CREATE TABLE nomothea_portal.office_cases(id uuid primary key,scope text,owner_id uuid,file_ref text,title text,stage text,updated_at timestamptz default now());
      CREATE TABLE nomothea_portal.matter_assignments(id uuid default gen_random_uuid(),scope text,owner_id uuid,case_id uuid,user_id uuid,assignment_role text,active boolean,created_at timestamptz default now(),revoked_at timestamptz);
    `);
    const phase = await readFile(
      "supabase/migrations/20261224060713_nomothea_phase1_hardening_roles_and_rpcs.sql",
      "utf8",
    );
    for (const name of [
      "is_managing_partner",
      "can_author",
      "is_firm_lawyer",
    ]) {
      const start = phase.indexOf(
        "CREATE OR REPLACE FUNCTION nomothea_portal." + name + "(",
      );
      const end = phase.indexOf("$function$;", start) + "$function$;".length;
      await pg.exec(phase.slice(start, end));
    }
    const file = (await readdir("supabase/migrations")).find((f) =>
      f.endsWith("_nomothea_matter_assignment_board.sql"),
    );
    const migration = await readFile("supabase/migrations/" + file, "utf8");
    await pg.exec(migration);
    await pg.exec(migration);

    const id = (n) => "20000000-0000-4000-8000-" + String(n).padStart(12, "0");
    const [owner, other, mj, para2] = [1, 2, 3, 4].map(id);
    await pg.query(
      `INSERT INTO nomothea_portal.memberships VALUES
       ('live',$1,'attorney','Owner attorney',true),('live',$2,'attorney','Other attorney',true),
       ('live',$3,'paralegal','MJ (Paralegal)',true),('live',$4,'paralegal','Second paralegal',true)`,
      [owner, other, mj, para2],
    );
    await pg.query(
      `INSERT INTO nomothea_portal.office_cases(id,scope,owner_id,file_ref,title,stage) VALUES
       ($1,'live',$3,'Test','Owned matter','engaged'),($2,'live',$4,'Other','Other matter','engaged')`,
      [id(11), id(12), owner, other],
    );
    await pg.query(
      `INSERT INTO nomothea_portal.matter_assignments(scope,owner_id,case_id,user_id,assignment_role,active) VALUES
       ('live',$1,$2,$3,'paralegal',true)`,
      [owner, id(11), mj],
    );
    const board = (user, aal = "aal2", role = "authenticated") =>
      pg.transaction(async (tx) => {
        await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: user, aal }),
        ]);
        await tx.exec("SET LOCAL ROLE " + role);
        return (
          await tx.query(
            "SELECT public.nomothea_matter_assignment_board('live') AS value",
          )
        ).rows[0].value;
      });
    const owned = await board(owner);
    assert.deepEqual(
      owned.matters.map((m) => m.file_ref),
      ["Test"],
    );
    assert.deepEqual(
      owned.matters[0].assignments.map((a) => [a.name, a.active]),
      [["MJ (Paralegal)", true]],
    );
    assert.deepEqual(owned.staff.map((s) => s.name).sort(), [
      "MJ (Paralegal)",
      "Second paralegal",
    ]);
    const otherBoard = await board(other);
    assert.deepEqual(
      otherBoard.matters.map((m) => m.file_ref),
      ["Other"],
    );
    const denied = (e) => e.code === "42501";
    await assert.rejects(board(mj), denied);
    await assert.rejects(board(owner, "aal1"), denied);
    await assert.rejects(board(owner, "aal2", "anon"), denied);
  } finally {
    await pg.close();
  }
});
