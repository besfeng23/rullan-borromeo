import { PGlite } from "@electric-sql/pglite";
import schema from "../db/001.sql";
import roleIsolation from "../db/002.sql";
import workingFiles from "../db/003.sql";
import { seedDemo } from "./seed.mjs";
import { transaction, one } from "../app/queries.mjs";
import { ownerModel, ownerAction, previewSite } from "../app/owner.mjs";
import {
  exportWorkspace,
  officeModel,
  officeAction,
  publishedInquiry,
} from "../app/office.mjs";
import { publicPage } from "../app/views.mjs";
import { providerCredit } from "../src/tenant-registry.mjs";
import { requireThat } from "../app/common.mjs";
let pg, store, instanceKey;
async function open(key) {
  requireThat(
    /^[a-f\d-]{36}$/.test(key || ""),
    401,
    "Start a fresh demonstration.",
  );
  if (instanceKey !== key) {
    if (pg) await pg.close();
    pg = new PGlite("idb://lp-demo-" + key);
    instanceKey = key;
    store = { transaction: (fn) => pg.transaction(fn) };
  }
  return pg;
}
async function run({ key, path, body }) {
  await open(key);
  const exists = (
    await pg.query("SELECT to_regclass('public.demo_session') AS t")
  ).rows[0]?.t;
  if (path === "start" && !exists) {
    await pg.exec(schema);
    await pg.exec(roleIsolation);
    await pg.exec(workingFiles);
    const firms = await seedDemo(store);
    await pg.exec(
      "CREATE TABLE public.demo_session(firms jsonb,selected uuid,role text,expires timestamptz)",
    );
    await pg.query(
      "INSERT INTO public.demo_session VALUES($1,$2,'lawyer',now()+interval '30 minutes')",
      [JSON.stringify(firms), firms[0].id],
    );
    return { ok: true };
  }
  requireThat(exists, 401, "Start a fresh workspace.");
  if (!(await pg.query("SELECT version FROM legal_platform.schema_version WHERE version=3")).rows.length) await pg.exec(workingFiles);
  const s = (
    await pg.query("SELECT * FROM public.demo_session WHERE expires>now()")
  ).rows[0];
  requireThat(s, 401, "The demonstration expired.");
  if (path === "reset") {
    await pg.close();
    pg = null;
    instanceKey = null;
    return { ok: true };
  }
  const firm = s.firms.find((f) => f.id === s.selected),
    view = s.role === "provider" ? "owner" : "office",
    ctx = {
      plane: view === "owner" ? "provider" : "office",
      actor: s.role,
      email: s.role + "@example.test",
      verified: true,
      stepup: true,
      firm: view === "owner" ? null : firm.id,
    };
  if (path === "switch") {
    requireThat(
      [
        "lawyer",
        "associate",
        "admin",
        "coordinator",
        "finance",
        "client",
        "provider",
      ].includes(body.role) && s.firms.some((f) => f.id === body.firm),
      400,
      "Unknown demo role or firm.",
    );
    await pg.query("UPDATE public.demo_session SET selected=$1,role=$2", [
      body.firm,
      body.role,
    ]);
    return { ok: true };
  }
  if (path === "context")
    return {
      firms: s.firms,
      firm: firm.id,
      name: firm.name,
      role: s.role,
      view,
    };
  if (path === "inquiry")
    return transaction(store, { plane: "intake", firm: firm.id }, (db) =>
      publishedInquiry(
        db,
        { firm: firm.id },
        firm.slug + ".example.test",
        body,
        "browser-demo",
      ),
    );
  if (path === "site") {
    const x = await transaction(store, { plane: "resolve" }, (db) =>
      one(db, "SELECT * FROM routing($1)", [firm.slug + ".example.test"]),
    );
    requireThat(x?.design, 404, "Site unavailable.");
    return {
      html: publicPage(
        { ...x, credit: providerCredit(x.design, x.provider) },
        "demo",
      ),
    };
  }
  return transaction(store, ctx, async (db) => {
    if (ctx.plane === "office")
      requireThat(
        await one(db, "SELECT id FROM firms WHERE id=$1 AND status='active'", [
          firm.id,
        ]),
        403,
        "Firm access is suspended.",
      );
    if (path === "export") return exportWorkspace(db, ctx);
    if (path === "model")
      return view === "owner" ? ownerModel(db) : officeModel(db, ctx);
    if (path === "preview" && view === "owner")
      return previewSite(db, ctx, body, true);
    requireThat(path === "action", 404, "Unavailable in the fictional office.");
    return view === "owner"
      ? ownerAction(db, ctx, body.op, body)
      : officeAction(db, ctx, body.op, body);
  });
}
let chain = Promise.resolve();
self.onmessage = (ev) => {
  const m = ev.data;
  chain = chain.then(async () => {
    try {
      const result = await run(m);
      if (pg && ["start", "action", "switch", "inquiry"].includes(m.path)) {
        await pg.exec("CHECKPOINT");
        await pg.syncToFs();
      }
      self.postMessage({ id: m.id, result });
    } catch (err) {
      self.postMessage({
        id: m.id,
        error: err.status
          ? err.message
          : err.code === "23505"
            ? "A matching record already exists."
            : "The demonstration could not complete this request.",
        status: err.status || 400,
      });
    }
  });
};
