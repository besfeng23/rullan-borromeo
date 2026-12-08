import { PGlite } from "@electric-sql/pglite";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { seedDemo } from "../demo/seed.mjs";
import { transaction } from "../app/queries.mjs";
import { officeModel } from "../app/office.mjs";

// Generate only the repository's fictional fixtures. Never read a deployed database,
// Google connection, environment credential, or user's existing browser storage.
export async function buildSample() {
  const pg = new PGlite();
  try {
    for (let version = 1; version <= 7; version++)
      await pg.exec(await readFile("db/00" + version + ".sql", "utf8"));
    const store = { transaction: (fn) => pg.transaction(fn) };
    const firms = await seedDemo(store), firm = firms[0].id;
    const lawyer = { plane:"office", firm, actor:"lawyer", email:"lawyer@example.test", verified:true, stepup:true };
    const model = await transaction(store, lawyer, (db) => officeModel(db, lawyer));
    if (!model.matters?.length || !model.work?.length || !model.roles?.includes("lawyer"))
      throw new Error("Invalid startup sample projection");
    await pg.exec("CREATE TABLE public.demo_seed(firms jsonb NOT NULL); CREATE TABLE public.demo_session(firms jsonb,selected uuid,role text,expires timestamptz,client_email text NOT NULL DEFAULT 'client@example.test')");
    await pg.query("INSERT INTO public.demo_seed VALUES($1)", [JSON.stringify(firms)]);
    await pg.exec("CHECKPOINT");
    const archive = await pg.dumpDataDir("gzip");
    await mkdir("dist/assets/demo", { recursive:true });
    await writeFile("dist/assets/demo/sample-seed.tar.gz", new Uint8Array(await archive.arrayBuffer()));
    // Use an ESM asset instead of a network round-trip to a JSON API.
    await writeFile("dist/assets/demo/startup-model.js", "export default " + JSON.stringify(model) + ";\n");
    console.log("Generated fictional startup projection and pre-initialized database (" + archive.size + " compressed bytes).");
  } finally { await pg.close(); }
}
