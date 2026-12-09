// Session notices contain no identity, credentials, records or account links.
// BroadcastChannel reaches open tabs; storage events cover older browsers.
const key = "calibugan:session-change:v1";
export function createSessionSync({ invalidate, suspend, revalidate }, target = window) {
  const seen = new Set();
  let channel;
  function receive(event) {
    const value = event?.data;
    if (!value || !["logout", "changed"].includes(value.kind) ||
        typeof value.nonce !== "string" || value.nonce.length > 80 || seen.has(value.nonce)) return;
    seen.add(value.nonce);
    if (seen.size > 32) seen.delete(seen.values().next().value);
    invalidate(value.kind);
  }
  try {
    channel = new target.BroadcastChannel(key);
    channel.addEventListener("message", receive);
  } catch { /* Storage and foreground revalidation remain available. */ }
  const storage = event => {
    if (event.key !== key || !event.newValue) return;
    try { receive({ data: JSON.parse(event.newValue) }); } catch { /* Ignore unrelated storage. */ }
  };
  const focus = () => { if (target.document.visibilityState !== "hidden") revalidate(); };
  const visibility = () => target.document.visibilityState === "hidden" ? suspend() : revalidate();
  const pagehide = () => suspend({ discard: true });
  const pageshow = event => { if (event.persisted) revalidate({ restored: true }); };
  target.addEventListener("storage", storage);
  // WebKit subscribes this document to storage events only after its storage
  // area is opened. Listening alone leaves the fallback disconnected.
  try { target.localStorage.getItem(key); } catch { /* Foreground checks remain available. */ }
  target.addEventListener("focus", focus);
  target.document.addEventListener("visibilitychange", visibility);
  target.addEventListener("pagehide", pagehide);
  target.addEventListener("pageshow", pageshow);
  return {
    publish(kind) {
      if (!["logout", "changed"].includes(kind)) return;
      const value = { kind, nonce: target.crypto.randomUUID() };
      seen.add(value.nonce);
      if (seen.size > 32) seen.delete(seen.values().next().value);
      try { channel?.postMessage(value); } catch { /* Use the storage event below. */ }
      try {
        target.localStorage.setItem(key, JSON.stringify(value));
        target.localStorage.removeItem(key);
      } catch { /* Foreground checks fail closed. */ }
    },
    close() {
      channel?.close();
      target.removeEventListener("storage", storage);
      target.removeEventListener("focus", focus);
      target.document.removeEventListener("visibilitychange", visibility);
      target.removeEventListener("pagehide", pagehide);
      target.removeEventListener("pageshow", pageshow);
    },
  };
}
