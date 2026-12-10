// Operator-only harness for a fresh disposable cluster. Nothing in the deployed
// application imports this directory. There are no configurable network hosts.
import { readFile, realpath } from "node:fs/promises";
import { createServer, request } from "node:http";
import { resolve, dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import pg from "pg";
import { stagedMatterSql } from "../stage-matter-sql.mjs";
export const origin = "http://127.0.0.1:19180";
const port = { auth: 54710, rest: 54711, storage: 54713 };
const migration = (name) =>
  readFile(new URL("../../supabase/" + name + ".sql", import.meta.url), "utf8");
const sources = [
  "portal_schema",
  "portal_enrollment_gate",
  "persistent_office_and_release_gate",
  "intake_recipient_enrollment",
  "matter_document_register",
  "authorized_case_search",
  "scoped_matter_detail",
  "password_only_account_gate",
  "explicit_live_client_access",
  "chunked_private_documents",
  "matter_recovery_export",
  "client_onboarding",
  "public_inquiries",
  "required_authenticator",
  "private_object_documents",
  "document_scan_worker",
  "private_document_capacity",
];
export async function isolatedRuntime() {
  try {
    return await startRuntime();
  } catch {
    // Even a URL or JSON parser error can include part of a credential.
    throw Error("Isolated setup failed");
  }
}
async function startRuntime() {
  const { QA_CLUSTER, QA_MAILBOX, QA_STORAGE, CALIBUGAN_REHEARSAL_CONFIG } =
    process.env;
  if (
    !QA_CLUSTER ||
    !QA_MAILBOX ||
    !QA_STORAGE ||
    !CALIBUGAN_REHEARSAL_CONFIG ||
    process.env.VERCEL
  )
    throw Error("Disposable test environment required");
  const cluster = await realpath(QA_CLUSTER);
  assert.match(cluster, /\/rehearsal\.[a-zA-Z0-9]+\/db$/);
  assert.equal(await realpath(QA_MAILBOX), join(dirname(cluster), "mail"));
  assert.equal(await realpath(QA_STORAGE), join(dirname(cluster), "storage"));
  const config = JSON.parse(
    await readFile(resolve(CALIBUGAN_REHEARSAL_CONFIG), "utf8"),
  );
  const url = new URL(config.pgUrl);
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:")
    throw Error("Local cluster required");
  if (
    url.host !== "127.0.0.1:54709" ||
    url.search ||
    url.hash ||
    url.pathname !== "/postgres" ||
    url.username !== "postgres"
  )
    throw Error("Local cluster required");
  const anonKey = config.anonKey;
  if (
    JSON.parse(Buffer.from(anonKey.split(".")[1], "base64url")).role !== "anon"
  )
    throw Error("Local anonymous key required");
  const db = new pg.Client({
    host: "127.0.0.1",
    port: 54709,
    database: "postgres",
    user: "postgres",
    password: decodeURIComponent(url.password),
    ssl: false,
    connectionTimeoutMillis: 5000,
  });
  const proxy = createServer((req, res) => {
    const m = /^\/(auth|rest|storage)\/v1(\/.*)$/.exec(req.url);
    if (
      !m ||
      (req.headers.apikey !== anonKey &&
        !(
          req.method === "GET" &&
          m[1] === "auth" &&
          m[2].startsWith("/verify?")
        ))
    ) {
      res.writeHead(403).end();
      return;
    }
    const dest = request(
      {
        host: "127.0.0.1",
        port: port[m[1]],
        method: req.method,
        path: m[2],
        headers: { ...req.headers, host: "127.0.0.1:" + port[m[1]] },
      },
      (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      },
    );
    dest.on("error", () => res.writeHead(502).end());
    req.pipe(dest);
  });
  async function close() {
    proxy.closeAllConnections();
    proxy.close();
    await db.end().catch(() => {});
  }
  try {
    await db.connect();
    // Reject any shared, pre-populated, or forwarded database before writes.
    const state = (
      await db.query(
        "SELECT current_setting('data_directory') AS home,inet_server_addr()::text AS ip,to_regnamespace('calibugan_portal') IS NULL AND NOT EXISTS(SELECT FROM auth.users) AND NOT EXISTS(SELECT FROM storage.buckets) AS fresh",
      )
    ).rows[0];
    if (state.home !== cluster || state.ip !== "127.0.0.1/32" || !state.fresh)
      throw Error("Fresh local cluster required");
    await new Promise((ok, fail) =>
      proxy.once("error", fail).listen(19180, "127.0.0.1", ok),
    );
    for (const name of sources)
      await db.query(await migration("calibugan_" + name));
    await db.query(await stagedMatterSql());
    assert.ok(
      !(
        await db.query(
          "select has_function_privilege('authenticated','public.calibugan_portal_review(text,text,jsonb)','execute') as x",
        )
      ).rows[0].x,
    );
    await db.query(
      "begin;select set_config('calibugan.approved_review_transaction',txid_current()::text,true);" +
        (await migration("operations/calibugan_matter_unlock")) +
        "\ncommit;",
    );
    await db.query("NOTIFY pgrst, 'reload schema'");
    for (let n = 0; n < 35; n++) {
      await wait(120);
      const r = await fetch(origin + "/rest/v1/rpc/calibugan_portal_enrolled", {
        method: "POST",
        redirect: "error",
        headers: { apikey: anonKey, "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(3000),
      });
      const body = await r.json();
      if (r.status === 401 && body.code === "42501")
        return { db, anonKey, close };
      if (r.status !== 404 || body.code !== "PGRST202") break;
    }
    throw Error("Expected anonymous denial");
  } catch {
    await close();
    throw Error("Isolated setup failed");
  }
}
