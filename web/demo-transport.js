// A lost or stalled browser worker must never leave the application loading indefinitely.
export function createDemoTransport(env = globalThis, { startupMs = 45000, requestMs = 25000 } = {}) {
  let worker = null, counter = 0, temporary = false, memoryKey = null, memoryExpiry = 0;
  const queue = new Map();
  const sessionName = new URLSearchParams(env.location?.search || "").get("workspace") === "reference"
    ? "lp-calibugan-reference-v1" : "lp-demo-browser-v1";
  const failure = (message, code, status = 503) => Object.assign(new Error(message), { code, status });
  const now = () => Date.now();

  function stopWorker(error = failure("The workspace connection was restarted. Try again.", "engine_restarted")) {
    const old = worker;
    worker = null;
    if (old) old.terminate();
    for (const { reject, timer } of queue.values()) {
      env.clearTimeout(timer);
      reject(error);
    }
    queue.clear();
    if (temporary) { memoryKey = null; memoryExpiry = 0; }
  }
  function useTemporary() {
    // Never remove or overwrite the browser's saved session to open a temporary one.
    stopWorker();
    temporary = true;
  }
  function removeDatabase(key) {
    try { if (key) env.indexedDB?.deleteDatabase("/pglite/lp-demo-" + key); } catch {}
  }
  async function cleanExpired() {
    try {
      for (const entry of await env.indexedDB.databases()) {
        const match = /lp-demo-([a-f\d-]{36})/.exec(entry.name);
        if (!match) continue;
        const k = "lp-exp-" + match[1], t = Number(env.localStorage.getItem(k));
        if (!t || t < now()) {
          env.indexedDB.deleteDatabase(entry.name);
          env.localStorage.removeItem(k);
        }
      }
    } catch {}
  }
  function savedRecord() {
    try {
      const key = env.sessionStorage.getItem(sessionName);
      return { key, expires: key ? Number(env.localStorage.getItem("lp-exp-" + key)) : 0 };
    } catch {
      useTemporary();
      return { key: memoryKey, expires: memoryExpiry };
    }
  }
  function current() {
    return temporary ? { key: memoryKey, expires: memoryExpiry } : savedRecord();
  }
  function discard() {
    if (temporary) { stopWorker(); return; }
    const old = savedRecord().key;
    stopWorker();
    if (temporary) return;
    try {
      removeDatabase(old);
      if (old) env.localStorage.removeItem("lp-exp-" + old);
      env.sessionStorage.removeItem(sessionName);
      void cleanExpired();
    } catch { useTemporary(); }
  }
  function start() {
    discard();
    const key = env.crypto.randomUUID(), expires = now() + 1800000;
    if (!temporary) {
      try {
        env.localStorage.setItem("lp-exp-" + key, String(expires));
        env.sessionStorage.setItem(sessionName, key);
        return;
      } catch {
        try { env.localStorage.removeItem("lp-exp-" + key); } catch {}
        useTemporary();
      }
    }
    memoryKey = key;
    memoryExpiry = expires;
  }
  function ensureWorker() {
    if (worker) return false;
    let w;
    try { w = new env.Worker("/assets/demo/worker.js?v=practice-13", { type: "module" }); }
    catch { throw failure("This browser could not start the workspace engine.", "engine_failed"); }
    worker = w;
    const fail = (message, code = "engine_failed") => {
      if (worker === w) stopWorker(failure(message, code));
    };
    w.onmessage = ({ data }) => {
      if (worker !== w) return;
      if (data?.fatal) {
        fail("The workspace engine stopped before completing a request.", data.code || "engine_failed");
        return;
      }
      const cb = queue.get(data?.id);
      if (!cb) return;
      queue.delete(data.id);
      env.clearTimeout(cb.timer);
      if (data.error) cb.reject(failure(data.error, data.code || "request_failed", data.status || 400));
      else cb.resolve(data.result);
    };
    w.onerror = () => fail("The workspace engine could not start. Try opening it again.");
    w.onmessageerror = () => fail("The browser could not read a workspace response.");
    return true;
  }
  async function call(path, body) {
    if (path === "start") start();
    const { key, expires } = current();
    if (!key || expires <= now()) {
      discard();
      throw failure("Start a fresh workspace.", "session_expired", 401);
    }
    const fresh = ensureWorker();
    const result = await new Promise((resolve, reject) => {
      const id = ++counter;
      const timer = env.setTimeout(() => {
        stopWorker(failure(
          "The workspace is taking too long to respond. Try again or open a temporary workspace. If an action was interrupted, check its record before repeating it.",
          "engine_timeout"
        ));
      }, fresh || path === "start" ? startupMs : requestMs);
      queue.set(id, { resolve, reject, timer });
      try { worker.postMessage({ id, key, path, body, temporary }); }
      catch { stopWorker(failure("The browser could not contact the workspace engine.", "engine_failed")); }
    });
    if (path === "reset") discard();
    return result;
  }
  return { call, useTemporary, mode: () => temporary ? "temporary" : "browser" };
}
const transport = createDemoTransport();
export const demoCall = transport.call;
export const useTemporaryWorkspace = transport.useTemporary;
export const workspaceStorageMode = transport.mode;
