import { readFile, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
const auth = "http://127.0.0.1:54710";
async function post(path, body) {
  const reply = await fetch(auth + path, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const data = await reply.json();
  if (!reply.ok)
    throw Error(
      "Local " +
        path +
        " failed, HTTP " +
        reply.status +
        " code " +
        String(data.error_code || "unknown")
          .replace(/[^a-z_]/g, "")
          .slice(0, 45),
    );
  return data;
}
export async function signup(email, password) {
  if (!process.env.QA_MAILBOX || !/[.](test|invalid)$/i.test(email))
    throw Error("Only loopback rehearsal addresses");
  const addr =
    process.env.QA_MAILBOX +
    "/" +
    createHash("sha256").update(email.toLowerCase()).digest("hex");
  const first = await post("/signup", { email, password });
  if (first.access_token || !first.id)
    throw Error("Expected pending account confirmation");
  let token_hash;
  for (let n = 0; n < 50; n++) {
    try {
      token_hash = await readFile(addr, "utf8");
      await unlink(addr);
      break;
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    await wait(50);
  }
  if (!token_hash) throw Error("No local confirmation mail");
  const approved = await post("/verify", { type: "signup", token_hash });
  if (!approved.user?.email_confirmed_at || approved.user.id !== first.id)
    throw Error("Local account mismatch");
  return first.id;
}
