import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { operationsAction } from "../app/portal-operations.mjs";
import { Problem } from "../app/common.mjs";
import { renderOperationsHub } from "../preview/portal-ops-hub.js";
import { renderParalegalWorkspace } from "../preview/portal-paralegal.js";

const paralegal = { scope: "live", role: "paralegal" };
const matter = {
  id: "case-1",
  file_ref: "RB-2026-001",
  title: "Fictional Estate",
  stage: "engaged",
};
const emptyText =
  "No assigned matters yet. Ask a supervising lawyer to assign you to a matter before drafting client updates.";
const unavailable = () =>
  new Problem(503, "The records service is unavailable.");

function service(handlers, membership = paralegal) {
  const calls = [];
  const rawRpc = async (name, args) => {
    calls.push({ name, args });
    if (!(name in handlers)) throw new Error("Unexpected RPC " + name);
    const h = handlers[name];
    if (typeof h === "function") return h(args);
    return h;
  };
  return {
    calls,
    list: (scope = "live") =>
      operationsAction("ops.matter.list", { scope }, { membership, rawRpc }),
  };
}

test("paralegal lists assigned matters through the accessible-matters RPC without needing orders", async () => {
  for (const role of ["paralegal", "associate", "coordinator"]) {
    const s = service(
      { nomothea_matter_list_accessible: [matter, matter] },
      { scope: "live", role },
    );
    assert.deepEqual(await s.list(), [
      { ...matter, client_name: matter.title },
    ]);
    assert.deepEqual(s.calls, [
      { name: "nomothea_matter_list_accessible", args: { s: "live" } },
    ]);
  }
});

test("an authoritative empty matter list stays empty and clients remain blocked", async () => {
  const s = service({ nomothea_matter_list_accessible: [] });
  assert.deepEqual(await s.list(), []);
  assert.equal(s.calls.length, 1);
  const client = service({}, { scope: "live", role: "client" });
  await assert.rejects(client.list(), (e) => e.status === 403);
  assert.equal(client.calls.length, 0);
});

test("supervising lawyers keep the existing office matter list", async () => {
  const s = service(
    {
      nomothea_portal_office: {
        cases: [{ ...matter, recipient_id: "r" }],
        recipients: [{ id: "r", name: "Client" }],
      },
    },
    { scope: "live", role: "attorney" },
  );
  assert.deepEqual(await s.list(), [{ ...matter, client_name: "Client" }]);
  assert.deepEqual(
    s.calls.map((c) => c.name),
    ["nomothea_portal_office"],
  );
});

test("access denial from the accessible-matters RPC does not fall back", async () => {
  const s = service({
    nomothea_matter_list_accessible: () => {
      throw new Problem(403, "Denied");
    },
  });
  await assert.rejects(s.list(), (e) => e.status === 403);
  assert.equal(s.calls.length, 1);
});

test("fallback merges and deduplicates every existing matter source", async () => {
  const item = (n) => ({
    case_id: "case-" + n,
    file_ref: "RB-" + n,
    case_title: "Matter " + n,
    case_stage: "engaged",
    title: "Work item " + n,
  });
  const s = service({
    nomothea_matter_list_accessible: () => {
      throw unavailable();
    },
    nomothea_paralegal_today: {
      my_orders: [item(1)],
      all_assigned_orders: [item(1), item(2)],
      workstreams: [item(3)],
      recent_field_logs: [item(4)],
      deadlines: [item(5)],
    },
    nomothea_client_draft_list: [item(2), item(6)],
  });
  const result = await s.list();
  assert.deepEqual(
    result.map((m) => m.id),
    ["case-1", "case-2", "case-3", "case-4", "case-5", "case-6"],
  );
  assert.equal(result[5].title, "Matter 6");
  assert.deepEqual(s.calls[2], {
    name: "nomothea_client_draft_list",
    args: { s: "live", target_case: null },
  });
});

test("fallback keeps one successful source and reports an error when nothing can be loaded", async () => {
  const fail = () => {
    throw unavailable();
  };
  const draft = {
    case_id: matter.id,
    file_ref: matter.file_ref,
    case_title: matter.title,
    title: "Draft heading",
  };
  const draftsOnly = service({
    nomothea_matter_list_accessible: fail,
    nomothea_paralegal_today: fail,
    nomothea_client_draft_list: [draft],
  });
  assert.equal((await draftsOnly.list())[0].id, matter.id);

  const todayOnly = service({
    nomothea_matter_list_accessible: fail,
    nomothea_paralegal_today: { deadlines: [draft] },
    nomothea_client_draft_list: fail,
  });
  assert.equal((await todayOnly.list())[0].id, matter.id);

  const none = service({
    nomothea_matter_list_accessible: fail,
    nomothea_paralegal_today: fail,
    nomothea_client_draft_list: fail,
  });
  await assert.rejects(none.list(), (e) => e.status === 503);

  const partialEmpty = service({
    nomothea_matter_list_accessible: fail,
    nomothea_paralegal_today: {},
    nomothea_client_draft_list: fail,
  });
  await assert.rejects(partialEmpty.list(), (e) => e.status === 503);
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
  }
  set innerHTML(v) {
    this.html = v;
  }
  get innerHTML() {
    return this.html;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  querySelector(selector) {
    if (selector === ".error-callout")
      return this.html.includes("error-callout") ? new Element() : null;
    if (selector === ".picker-empty-hint") {
      return this.hint ?? null;
    }
    if (!this.nodes.has(selector)) {
      const el = new Element(selector);
      this.nodes.set(selector, el);
    }
    return this.nodes.get(selector);
  }
  querySelectorAll() {
    return [];
  }
  setAttribute() {}
  removeAttribute() {}
  replaceChildren() {
    this.children = [];
    this.value = "";
  }
  append(...items) {
    this.children.push(...items);
    for (const item of items) {
      if (item.className === "picker-empty-hint") this.hint = item;
    }
  }
  remove() {}
}

function fakeContainer() {
  const el = new Element();
  const group = el.querySelector(
    '[data-picker-group="paralegal-draft-matter"]',
  );
  const select = group.querySelector("[data-picker-select]");
  const original = group.append.bind(group);
  group.append = (...items) => {
    original(...items);
    for (const item of items) {
      item.remove = () => {
        if (group.hint === item) group.hint = null;
      };
    }
  };
  return { el, group, select };
}

async function settle() {
  for (let i = 0; i < 20; i++)
    await new Promise((resolve) => setImmediate(resolve));
}

function click(el, dataset) {
  const button = { dataset };
  return Promise.all(
    (el.listeners.click || []).map((fn) =>
      fn({ target: { closest: () => button } }),
    ),
  );
}

function withDocument(t) {
  const previous = globalThis.document;
  const nodes = [];
  globalThis.document = {
    createElement(tag) {
      const e = new Element(tag);
      nodes.push(e);
      return e;
    },
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
}

test("paralegal empty state explains that a supervising lawyer must assign a matter", async (t) => {
  withDocument(t);
  const c = fakeContainer();
  const args = [];
  let matters = [];
  renderParalegalWorkspace(c.el, {
    scope: "live",
    membership: paralegal,
    apiCall: async ({ op }) => ({
      result: op === "ops.client_draft.list" ? [] : {},
    }),
    getMatters: async (...a) => {
      args.push(a);
      return matters;
    },
  });
  assert.ok(c.el.innerHTML.includes(emptyText));
  await settle();
  assert.equal(c.group.hint?.textContent, emptyText);
  assert.equal(c.select.children[0].textContent, emptyText);
  assert.equal(c.select.disabled, true);

  matters = [{ ...matter, client_name: matter.title }];
  await click(c.el, { action: "refresh-today" });
  assert.deepEqual(args, [[], [true]]);
  assert.equal(c.select.disabled, false);
  assert.equal(c.select.children[1].value, matter.id);
  assert.equal(c.group.hint, null);

  matters = [];
  await click(c.el, { retryAction: "refresh-today" });
  assert.deepEqual(args.at(-1), [true]);
  assert.equal(c.group.hint?.textContent, emptyText);
});

test("operations hub retries transient matter errors, caches successes and supports forced refresh", async (t) => {
  withDocument(t);
  const hub = new Element();
  const body = fakeContainer();
  hub.nodes.set('[data-role="hub-body"]', body.el);
  let mode = "error";
  let calls = 0;
  const loaded = { ...matter, client_name: matter.title };
  renderOperationsHub(hub, {
    scope: "live",
    membership: paralegal,
    apiCall: async ({ op }) => {
      if (op === "ops.matter.list") {
        calls++;
        if (mode === "error") throw unavailable();
        if (mode === "invalid") return {};
        return { result: [loaded] };
      }
      return { result: op === "ops.client_draft.list" ? [] : {} };
    },
  });
  await settle();
  assert.equal(calls, 1);
  const status = body.el.querySelector('[data-role="status"]');
  assert.ok(status.innerHTML.includes("The records service is unavailable."));
  assert.ok(status.innerHTML.includes("Retry"));

  // Switching tabs reloads, because the error was not cached as an empty list.
  mode = "invalid";
  await Promise.all(
    hub.listeners.click.map((fn) =>
      fn({ target: { closest: () => ({ dataset: { hubTab: "paralegal" } }) } }),
    ),
  );
  await settle();
  assert.equal(calls, 2);

  mode = "ok";
  const switchTab = async () => {
    await Promise.all(
      hub.listeners.click.map((fn) =>
        fn({
          target: { closest: () => ({ dataset: { hubTab: "paralegal" } }) },
        }),
      ),
    );
    await settle();
  };
  await switchTab();
  assert.equal(calls, 3);
  assert.equal(body.select.children[1].value, matter.id);

  await switchTab();
  assert.equal(calls, 3, "successful list is cached");
});

test("forced hub refresh fetches matters again and keeps the previous successful cache after a failure", async (t) => {
  withDocument(t);
  const hub = new Element();
  let body = fakeContainer();
  hub.nodes.set('[data-role="hub-body"]', body.el);
  let calls = 0;
  let failNext = false;
  let current = [];
  renderOperationsHub(hub, {
    scope: "live",
    membership: paralegal,
    apiCall: async ({ op }) => {
      if (op === "ops.matter.list") {
        calls++;
        if (failNext) throw unavailable();
        return { result: current };
      }
      return { result: op === "ops.client_draft.list" ? [] : {} };
    },
  });
  await settle();
  assert.equal(calls, 1);
  assert.equal(body.group.hint?.textContent, emptyText);

  current = [matter];
  await click(body.el, { action: "refresh-today" });
  assert.equal(calls, 2);
  assert.equal(body.select.children[1].value, matter.id);

  failNext = true;
  await click(body.el, { action: "refresh-today" });
  assert.equal(calls, 3);
  assert.ok(
    body.el
      .querySelector('[data-role="status"]')
      .innerHTML.includes("The records service is unavailable."),
  );

  failNext = false;
  await Promise.all(
    hub.listeners.click.map((fn) =>
      fn({ target: { closest: () => ({ dataset: { hubTab: "paralegal" } }) } }),
    ),
  );
  await settle();
  assert.equal(calls, 3);
  assert.equal(body.select.children[1].value, matter.id);
});

test("accessible-matters migration enforces existing assignment, scope, MFA and execution permissions", async () => {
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
      CREATE TABLE nomothea_portal.memberships(scope text,user_id uuid,role text,active boolean);
      CREATE TABLE nomothea_portal.office_cases(id uuid primary key,scope text,owner_id uuid,file_ref text,title text,stage text);
      CREATE TABLE nomothea_portal.matter_assignments(scope text,owner_id uuid,case_id uuid,user_id uuid,active boolean,revoked_at timestamptz);
    `);
    const phase = await readFile(
      "supabase/migrations/20261224060713_nomothea_phase1_hardening_roles_and_rpcs.sql",
      "utf8",
    );
    for (const name of [
      "is_managing_partner",
      "can_author",
      "is_firm_lawyer",
      "can_access_matter",
    ]) {
      const start = phase.indexOf(
        "CREATE OR REPLACE FUNCTION nomothea_portal." + name + "(",
      );
      assert.ok(start >= 0);
      const end = phase.indexOf("$function$;", start) + "$function$;".length;
      await pg.exec(phase.slice(start, end));
    }
    const { readdir } = await import("node:fs/promises");
    const file = (await readdir("supabase/migrations")).find((f) =>
      f.endsWith("_nomothea_accessible_matter_list.sql"),
    );
    const migration = await readFile("supabase/migrations/" + file, "utf8");
    await pg.exec(migration);
    await pg.exec(migration);

    const id = (n) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
    const [owner, assigned, unassigned, client] = [1, 2, 3, 4].map(id);
    await pg.query(
      `INSERT INTO nomothea_portal.memberships VALUES
       ('live',$1,'attorney',true),('live',$2,'paralegal',true),('live',$3,'paralegal',true),
       ('live',$4,'client',true),('review',$2,'client',true)`,
      [owner, assigned, unassigned, client],
    );
    await pg.query(
      `INSERT INTO nomothea_portal.office_cases VALUES
       ($1,'live',$4,'RB-1','Assigned matter','engaged'),
       ($2,'live',$4,'RB-2','Unassigned matter','engaged'),
       ($3,'review',$4,'RB-3','Review matter','engaged')`,
      [id(11), id(12), id(13), owner],
    );
    await pg.query(
      `INSERT INTO nomothea_portal.matter_assignments VALUES
       ('live',$1,$2,$3,true,null),('review',$1,$4,$3,true,null),('live',$1,$2,$5,true,null)`,
      [owner, id(11), assigned, id(13), client],
    );
    const list = (user, scope = "live", aal = "aal2", role = "authenticated") =>
      pg.transaction(async (tx) => {
        await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: user, aal }),
        ]);
        await tx.exec("SET LOCAL ROLE " + role);
        return (
          await tx.query(
            "SELECT * FROM public.nomothea_matter_list_accessible($1)",
            [scope],
          )
        ).rows;
      });

    assert.deepEqual(await list(assigned), [
      {
        id: id(11),
        file_ref: "RB-1",
        title: "Assigned matter",
        stage: "engaged",
      },
    ]);
    assert.deepEqual(await list(unassigned), []);
    assert.equal((await list(owner)).length, 2);
    const denied = (e) => e.code === "42501";
    await assert.rejects(list(client), denied);
    await assert.rejects(list(assigned, "review"), denied);
    await assert.rejects(list(assigned, "live", "aal1"), denied);
    await assert.rejects(list(assigned, "live", "aal2", "anon"), denied);

    await pg.query(
      "UPDATE nomothea_portal.matter_assignments SET revoked_at=now() WHERE user_id=$1",
      [assigned],
    );
    assert.deepEqual(await list(assigned), []);
    await pg.query(
      "UPDATE nomothea_portal.memberships SET active=false WHERE user_id=$1",
      [unassigned],
    );
    await assert.rejects(list(unassigned), denied);
  } finally {
    await pg.close();
  }
});
