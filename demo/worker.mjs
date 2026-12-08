import { PGlite } from "@electric-sql/pglite";
import schema from "../db/001.sql";
import roleIsolation from "../db/002.sql";
import workingFiles from "../db/003.sql";
import upstreamPracticeSchema from "../db/004.sql";
import practiceSchema from "../db/005.sql";
import intakeWorkflow from "../db/006.sql";
import googleReferences from "../db/007.sql";
import {
  publicPractice,
  downloadRelease,
  privateProof,
  fixtureEmail,
} from "../app/practice.mjs";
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
let pg, store, instanceKey, instanceTemporary;
async function open(key, temporary, freshStart = false) {
  requireThat(
    /^[a-f\d-]{36}$/.test(key || ""),
    401,
    "Start a fresh demonstration.",
  );
  if (instanceKey !== key || instanceTemporary !== temporary) {
    if (pg) await pg.close();
    let options = {};
    // The transport allocates a new random key on start. An existing session is
    // never opened with an archive; preserve its saved database and migrations.
    if (freshStart) {
      try {
        const response = await fetch("/assets/demo/sample-seed.tar.gz?v=practice-15");
        if (!response.ok) throw Error("Sample archive unavailable");
        options = { loadDataDir: await response.blob() };
      } catch { /* retain the existing SQL initialization fallback */ }
    }
    pg = temporary ? new PGlite(options) : new PGlite("idb://lp-demo-" + key, options);
    instanceKey = key;
    instanceTemporary = temporary;
    store = { transaction: (fn) => pg.transaction(fn) };
  }
  return pg;
}
async function run({ key, path, body, temporary = false }) {
  await open(key, temporary === true, path === "start");
  const exists = (
    await pg.query("SELECT to_regclass('public.demo_session') AS t")
  ).rows[0]?.t;
  if (path === "start" && exists) {
    const seeded = (await pg.query("SELECT to_regclass('public.demo_seed') AS t")).rows[0]?.t;
    if (seeded && !(await pg.query("SELECT 1 FROM public.demo_session LIMIT 1")).rows.length) {
      const firms = (await pg.query("SELECT firms FROM public.demo_seed LIMIT 1")).rows[0]?.firms;
      requireThat(Array.isArray(firms) && firms.length, 500, "The sample archive is incomplete.");
      await pg.query("INSERT INTO public.demo_session (firms,selected,role,expires) VALUES($1,$2,'lawyer',now()+interval '30 minutes')",
        [JSON.stringify(firms), firms[0].id]);
      return { ok:true };
    }
  }
  if (path === "start" && !exists) {
    await pg.exec(schema);
    await pg.exec(roleIsolation);
    await pg.exec(workingFiles);
    await pg.exec(upstreamPracticeSchema);
    await pg.exec(practiceSchema);
    await pg.exec(intakeWorkflow);
    await pg.exec(googleReferences);
    const firms = await seedDemo(store);
    await pg.exec(
      "CREATE TABLE public.demo_session(firms jsonb,selected uuid,role text,expires timestamptz,client_email text NOT NULL DEFAULT 'client@example.test')",
    );
    await pg.query(
      "INSERT INTO public.demo_session (firms,selected,role,expires) VALUES($1,$2,'lawyer',now()+interval '30 minutes')",
      [JSON.stringify(firms), firms[0].id],
    );
    return { ok: true };
  }
  requireThat(exists, 401, "Start a fresh workspace.");
  if (
    !(
      await pg.query(
        "SELECT version FROM legal_platform.schema_version WHERE version=3",
      )
    ).rows.length
  )
    await pg.exec(workingFiles);
  if (
    !(
      await pg.query(
        "SELECT version FROM legal_platform.schema_version WHERE version=4",
      )
    ).rows.length
  )
    await pg.exec(upstreamPracticeSchema);
  if (
    !(
      await pg.query(
        "SELECT version FROM legal_platform.schema_version WHERE version=5",
      )
    ).rows.length
  ) {
    await pg.exec(practiceSchema);
    await pg.exec("CHECKPOINT");
    if (!instanceTemporary) await pg.syncToFs();
  }
  if (
    !(
      await pg.query(
        "SELECT version FROM legal_platform.schema_version WHERE version=6",
      )
    ).rows.length
  ) {
    await pg.exec(intakeWorkflow);
    await pg.exec("CHECKPOINT");
    if (!instanceTemporary) await pg.syncToFs();
  }
  if (
    !(
      await pg.query(
        "SELECT version FROM legal_platform.schema_version WHERE version=7",
      )
    ).rows.length
  ) {
    await pg.exec(googleReferences);
    await pg.exec("CHECKPOINT");
    if (!instanceTemporary) await pg.syncToFs();
  }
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
      email: s.role === "client" ? s.client_email : s.role + "@example.test",
      previewClient: s.role === "client",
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
    const clientEmail =
      body.role === "client"
        ? fixtureEmail(
            body.email ||
              body.recipient ||
              s.client_email ||
              "client@example.test",
          )
        : s.client_email || "client@example.test";
    if (
      body.role === "client" &&
      ![
        "client@example.test",
        "elena@panglao.example",
        "carlos@dauis.example",
        "second@office.example",
        s.client_email,
      ].includes(clientEmail)
    ) {
      // A new persona is selectable only from the assigned counsel sample and only
      // when that counsel can see a non-revoked grant for that exact recipient.
      requireThat(
        s.role === "lawyer" && firm.id === body.firm,
        403,
        "Choose a recipient from your assigned releases.",
      );
      const permitted = await transaction(store, ctx, (db) =>
        one(
          db,
          "SELECT id FROM releases WHERE firm=$1 AND recipient=$2 AND audience='client' AND NOT revoked AND assigned(matter) LIMIT 1",
          [firm.id, clientEmail],
        ),
      );
      requireThat(
        permitted,
        404,
        "No assigned release is available for that recipient.",
      );
    }
    await pg.query(
      "UPDATE public.demo_session SET selected=$1,role=$2,client_email=$3",
      [body.firm, body.role, clientEmail],
    );
    return { ok: true };
  }
  if (path === "context")
    return {
      firms: s.role === "client" ? [{ id: firm.id }] : s.firms,
      firm: firm.id,
      name: firm.name,
      role: s.role,
      ...(s.role === "client" ? { recipient: ctx.email } : {}),
      view,
    };
  if (path === "public-profile") {
    const intake = { plane: "intake", firm: firm.id };
    return transaction(store, intake, (db) => publicPractice(db, intake));
  }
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
    if (path === "proof") return privateProof(db, ctx, body.id);
    if (path === "download") return downloadRelease(db, ctx, body.id);
    if (path === "export") return exportWorkspace(db, ctx);
    if (path === "model") {
      const data = await (view === "owner"
        ? ownerModel(db)
        : officeModel(db, ctx));
      if (s.role === "client") {
        requireThat(
          data.roles?.length === 1 &&
            data.roles[0] === "client" &&
            Array.isArray(data.shared),
          403,
          "Client projection denied.",
        );
        return { roles: ["client"], shared: data.shared };
      }
      return data;
    }
    if (path === "preview" && view === "owner")
      return previewSite(db, ctx, body, true);
    requireThat(path === "action", 404, "Unavailable in the fictional office.");
    return view === "owner"
      ? ownerAction(db, ctx, body.op, body)
      : officeAction(db, ctx, body.op, body);
  });
}
// Initialization can reject asynchronously before a query returns.
self.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  self.postMessage({ fatal: true, code: storageFailure(event.reason) ? "storage_unavailable" : "engine_failed" });
});
function storageFailure(error) {
  return /indexeddb|\bidb\b|quotaexceeded|invalidstateerror|securityerror|notallowederror/i.test(
    String(error?.name || "") + " " + String(error?.message || "")
  );
}
let chain = Promise.resolve();
self.onmessage = (ev) => {
  const m = ev.data;
  chain = chain.then(async () => {
    try {
      const result = await run(m);
      if (pg && ["start", "action", "switch", "inquiry"].includes(m.path)) {
        await pg.exec("CHECKPOINT");
        if (!instanceTemporary) await pg.syncToFs();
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
        code: !m.temporary && storageFailure(err) ? "storage_unavailable" : "request_failed",
      });
    }
  });
};
