let worker,
  queue = new Map(),
  counter = 0;
const sessionName = new URLSearchParams(location.search).get("workspace")==="reference" ? "lp-calibugan-reference-v1" : "lp-demo-browser-v1";
function removeDatabase(key) {
  if (key) indexedDB.deleteDatabase("/pglite/lp-demo-" + key);
}
async function cleanExpired() {
  try {
    for (const entry of await indexedDB.databases()) {
      const match = /lp-demo-([a-f\d-]{36})/.exec(entry.name);
      if (!match) continue;
      const k = "lp-exp-" + match[1],
        t = Number(localStorage.getItem(k));
      if (!t || t < Date.now()) {
        indexedDB.deleteDatabase(entry.name);
        localStorage.removeItem(k);
      }
    }
  } catch {}
}
function discard() {
  const old = sessionStorage.getItem(sessionName);
  if (worker) {
    worker.terminate();
    worker = null;
  }
  removeDatabase(old);
  if (old) localStorage.removeItem("lp-exp-" + old);
  sessionStorage.removeItem(sessionName);
  void cleanExpired();
}
export async function demoCall(path, body) {
  let key = sessionStorage.getItem(sessionName);
  if (path === "start") {
    discard();
    key = crypto.randomUUID();
    sessionStorage.setItem(sessionName, key);
    localStorage.setItem("lp-exp-" + key, String(Date.now() + 1800000));
  }
  if (!key || Number(localStorage.getItem("lp-exp-" + key)) <= Date.now()) {
    discard();
    const e = new Error("Start a fresh demonstration.");
    e.status = 401;
    throw e;
  }
  if (!worker) {
    worker = new Worker("/assets/demo/worker.js", { type: "module" });
    worker.onmessage = ({ data }) => {
      const cb = queue.get(data.id);
      if (!cb) return;
      queue.delete(data.id);
      if (data.error) {
        const err = new Error(data.error);
        err.status = data.status;
        cb.reject(err);
      } else cb.resolve(data.result);
    };
    worker.onerror = () => {
      for (const cb of queue.values())
        cb.reject(
          new Error("The demo engine could not start. Reload and try again."),
        );
      queue.clear();
      worker.terminate();
      worker = null;
    };
  }
  const result = await new Promise((resolve, reject) => {
    const id = ++counter;
    queue.set(id, { resolve, reject });
    worker.postMessage({ id, key, path, body });
  });
  if (path === "reset") discard();
  return result;
}
