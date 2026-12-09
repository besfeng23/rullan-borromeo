import test from "node:test";
import assert from "node:assert/strict";
import { migrateDocuments } from "../scripts/migrate-documents-to-private-storage.mjs";

const files = Array.from({ length: 501 }, (_, index) => ({
  id: "81000000-0000-4000-8000-" + String(index).padStart(12, "0"),
  case_id: "81000000-0000-4000-8000-999999999999", name: "synthetic-" + index + ".pdf",
  mime: "application/pdf", bytes: 100, created_at: "2026-12-09T00:00:00Z",
}));
const inventory = async (name, { s, after_id }) => {
  assert.equal(name, "object_migration_inventory"); assert.equal(s, "live");
  const eligible = files.filter((f) => after_id === null || f.id > after_id), page = eligible.slice(0, 200);
  return { files: page, next: eligible.length > 200 ? page.at(-1).id : null };
};

test("migration inventories every page without copying or certifying originals in its default mode", async () => {
  const report = await migrateDocuments({ scope: "live", rpc: inventory });
  assert.equal(report.fileCount, 501); assert.equal(report.byteCount, 50100);
  assert.equal(report.apply, false); assert.equal(report.activationAttempted, false);
  assert.equal(report.metadataSha256Before, report.metadataSha256After);
  assert.ok(report.results.every((r) => r.action === "would_copy_and_queue_scan"));
  assert.equal(JSON.stringify(report).includes("synthetic-"), false, "Report omits original filenames");
});

test("copying selected originals retains identity and cannot silently include an unauthorized file", async () => {
  const calls = [], id = files[450].id;
  const store = { migrate: async (input) => { calls.push(input.id); return { id: input.id, state: "complete", availability: "quarantined" }; } };
  const report = await migrateDocuments({ scope: "live", apply: true, ids: [id], rpc: inventory, store });
  assert.deepEqual(calls, [id]); assert.equal(report.fileCount, 1);
  assert.equal(report.results[0].availability, "quarantined");
  assert.equal(report.originalDatabaseBytesRetained, true);
  await assert.rejects(migrateDocuments({ scope: "live", apply: true, ids: ["unavailable"], rpc: inventory, store }), /authorized inventory/);
  assert.deepEqual(calls, [id]);
});

test("a broken pagination cursor or changed canonical metadata blocks migration evidence", async () => {
  await assert.rejects(migrateDocuments({ scope: "live", rpc: async () => ({ files: files.slice(0, 1), next: "wrong-cursor" }) }), /paginated safely/);
  let count = 0;
  await assert.rejects(migrateDocuments({ scope: "live", rpc: async () => ({ files: [{ ...files[0], bytes: ++count === 1 ? 100 : 101 }], next: null }) }), /metadata changed/);
});
