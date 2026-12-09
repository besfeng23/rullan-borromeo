import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createPrivateDocumentStore } from "../app/private-document-store.mjs";
import { providerJson } from "../app/common.mjs";
import { documentError } from "../app/portal-documents.mjs";

// Run with a short-lived, MFA-verified owner's access token in a local secret
// file. The gateway's dedicated nonhuman credentials belong in the authorized
// secret provider. This script never prints either credential or file contents.
// It cannot activate the document policy, delete old bytes or modify releases.
export async function migrateDocuments({ scope, apply = false, ids, rpc, store, now = () => new Date().toISOString() }) {
  if (!["review", "live"].includes(scope)) throw new Error("Choose review or live scope.");
  async function inventory() {
    const files = [], seen = new Set();
    let after = null;
    for (;;) {
      const page = await rpc("object_migration_inventory", { s: scope, after_id: after });
      if (!Array.isArray(page?.files) || page.files.length > 200 ||
          page.files.some((f) => typeof f.id !== "string" || seen.has(f.id)))
        throw new Error("The authorized file inventory was incomplete.");
      for (const file of page.files) { seen.add(file.id); files.push(file); }
      if (page.next === null) return files;
      if (typeof page.next !== "string" || page.next === after || page.files.at(-1)?.id !== page.next)
        throw new Error("The authorized file inventory could not be paginated safely.");
      after = page.next;
    }
  }
  const files = await inventory();
  const selected = ids?.length ? files.filter((f) => ids.includes(f.id)) : files;
  if (ids?.length && new Set(selected.map((f) => f.id)).size !== new Set(ids).size)
    throw new Error("A selected file is outside this owner's current authorized inventory.");
  // Fingerprint metadata without serializing filenames, parties or matter notes
  // into the migration report. SQL preserves original IDs and release bindings.
  const fingerprint = (files) => createHash("sha256").update(JSON.stringify(files.map((f) => ({
    id: f.id, case_id: f.case_id, name: f.name, mime: f.mime, bytes: f.bytes, created_at: f.created_at,
  })).sort((a, b) => a.id.localeCompare(b.id)))).digest("hex");
  const before = fingerprint(selected);
  const results = [];
  for (const file of selected) {
    if (!apply) { results.push({ id: file.id, bytes: file.bytes, action: "would_copy_and_queue_scan" }); continue; }
    const result = await store.migrate({ rpc, scope, id: file.id });
    results.push({ id: file.id, bytes: file.bytes, state: result.state, availability: result.availability });
  }
  const after = await inventory();
  const afterSelected = after.filter((f) => selected.some((beforeFile) => beforeFile.id === f.id));
  if (!afterSelected || fingerprint(afterSelected) !== before) throw new Error("File metadata changed during migration; activation is blocked.");
  return { schemaVersion: 1, operation: "copy_originals_to_private_storage", scope, apply, completedAt: now(),
    fileCount: selected.length, byteCount: selected.reduce((n, f) => n + f.bytes, 0),
    metadataSha256Before: before, metadataSha256After: fingerprint(afterSelected),
    originalDatabaseBytesRetained: true, activationAttempted: false, results };
}

async function main() {
  const args = process.argv.slice(2), values = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === "--apply") { values.apply = true; continue; }
    if (!["--scope", "--access-token-file", "--gateway-secret-file", "--output", "--file-id"].includes(key) || !args[i + 1])
      throw new Error("Use --scope review|live --access-token-file PATH --output PATH [--gateway-secret-file PATH --apply] [--file-id UUID].");
    if (key === "--file-id") (values.ids ||= []).push(args[++i]);
    else values[key.slice(2)] = args[++i];
  }
  if (!values["access-token-file"] || !values.output || !["review", "live"].includes(values.scope))
    throw new Error("An exact scope, access-token file and output path are required.");
  const authUrl = process.env.CALIBUGAN_AUTH_URL, authKey = process.env.CALIBUGAN_AUTH_KEY;
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(authUrl || "") || !authKey)
    throw new Error("The exact Supabase project and public key must be configured.");
  const access = (await readFile(values["access-token-file"], "utf8")).trim();
  if (!access || access.length > 16384) throw new Error("The authorized access-token file is invalid.");
  const rpc = async (name, args) => {
    const result = await providerJson(authUrl + "/rest/v1/rpc/calibugan_portal_" + name, {
      method: "POST", headers: { apikey: authKey, Authorization: "Bearer " + access, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!result.ok) throw documentError(result.data?.code) || new Error("The authorized migration request was rejected.");
    return result.data;
  };
  let store;
  if (values.apply) {
    if (!values["gateway-secret-file"]) throw new Error("An authorized gateway secret file is required to copy originals.");
    const documentGateway = JSON.parse(await readFile(values["gateway-secret-file"], "utf8"));
    store = createPrivateDocumentStore({ authUrl, authKey, documentGateway });
  }
  const result = await migrateDocuments({ scope: values.scope, apply: !!values.apply, ids: values.ids, rpc, store });
  await writeFile(resolve(values.output), JSON.stringify(result, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  process.stdout.write(JSON.stringify({ apply: result.apply, fileCount: result.fileCount, byteCount: result.byteCount,
    metadataPreserved: true, activationAttempted: false }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    // Do not print provider bodies, token-bearing request options, filenames or
    // secret configuration if a dependency throws a detailed error.
    process.stderr.write("Document migration did not complete. No activation was attempted; retain the existing originals and inspect authorized operational evidence.\n");
    process.exitCode = 1;
  });
}
