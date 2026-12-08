import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDemoTransport } from "../web/demo-transport.js";
function fixture({ stall = false, blocked = false } = {}) {
  const workers = [], deleted = [];
  const storage = () => {
    const data = new Map();
    return {
      getItem(k) { if (blocked) throw new Error("Storage blocked"); return data.get(k) ?? null; },
      setItem(k,v) { data.set(k,v); },
      removeItem(k) { data.delete(k); },
    };
  };
  class Worker {
    constructor() { workers.push(this); }
    postMessage(m) {
      this.last = m;
      if (!stall) queueMicrotask(() => this.onmessage?.({ data: { id: m.id, result: { temporary: m.temporary } } }));
    }
    terminate() { this.terminated = true; }
  }
  const env = { Worker, crypto: { randomUUID }, sessionStorage: storage(), localStorage: storage(),
    indexedDB: { databases: async () => [], deleteDatabase: k => deleted.push(k) },
    setTimeout, clearTimeout, location: { search: "" } };
  return { env, workers, deleted };
}
test("a silent worker times out and preserves its saved session", async () => {
  const { env, workers, deleted } = fixture({ stall: true });
  const t = createDemoTransport(env, { startupMs: 15 });
  await assert.rejects(t.call("start"), { code: "engine_timeout" });
  assert.equal(workers[0].terminated, true);
  assert.ok(env.sessionStorage.getItem("lp-demo-browser-v1"));
  assert.deepEqual(deleted, []);
});
test("temporary mode does not delete or overwrite saved records", async () => {
  const { env, workers, deleted } = fixture();
  const t = createDemoTransport(env);
  await t.call("start");
  const key = env.sessionStorage.getItem("lp-demo-browser-v1");
  t.useTemporary();
  assert.deepEqual(await t.call("start"), { temporary: true });
  assert.equal(env.sessionStorage.getItem("lp-demo-browser-v1"), key);
  assert.notEqual(workers.at(-1).last.key, key);
  await t.call("reset");
  assert.equal(env.sessionStorage.getItem("lp-demo-browser-v1"), key);
  assert.deepEqual(deleted, []);
});
test("blocked browser storage automatically opens a memory-only session", async () => {
  const { env } = fixture({ blocked: true });
  const t = createDemoTransport(env);
  await assert.rejects(t.call("context"), { status: 401 });
  assert.deepEqual(await t.call("start"), { temporary: true });
  assert.equal(t.mode(), "temporary");
});
