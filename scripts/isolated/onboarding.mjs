// Isolated SMTP sink. The user chooses a password and completes real MFA.
import { isolatedRuntime, origin } from "./runtime.mjs";
import { createPortalService } from "../../app/portal-service.mjs";
import { readFile, unlink } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { signup } from "./signup.mjs";
import { totp } from "./totp.mjs";
const { db: sql, anonKey, close } = await isolatedRuntime();
const svc = createPortalService({
  origin,
  authUrl: origin,
  encryption: randomBytes(32),
  emailReady: true,
  authKey: anonKey,
});
function jar() {
  const cookies = new Map();
  return async (op, b = {}) => {
    const req = new Request(origin, {
      method: "POST",
      headers: { cookie: [...cookies].map(([k, v]) => k + "=" + v).join("; ") },
    });
    let data;
    try {
      data = await svc.api(req, { op, scope: "review", ...b });
    } catch (e) {
      e.phase = op;
      throw e;
    }
    for (const item of [data.cookie ?? []].flat()) {
      const [name, value] = item.split(";")[0].split("=");
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    delete data.cookie;
    return data;
  };
}
const owner = jar(),
  client = jar(),
  reset = jar();
const attorney = "counsel@example.test",
  email = "client@example.test",
  pw = randomBytes(18).toString("hex"),
  pass = randomBytes(18).toString("hex"),
  next = randomBytes(18).toString("hex");
async function callback(actor) {
  const path =
    process.env.QA_MAILBOX +
    "/" +
    createHash("sha256").update(email).digest("hex") +
    ".link";
  let u;
  for (let i = 0; i < 50; i++) {
    try {
      u = new URL(await readFile(path, "utf8"));
      await unlink(path);
      break;
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    await wait(100);
  }
  assert.ok(
    u && u.origin === origin && u.pathname === "/auth/v1/verify",
    "Missing local email link",
  );
  const r = await fetch(u, { redirect: "manual" });
  const loc = new URL(r.headers.get("location"));
  const code = loc.searchParams.get("code");
  assert.ok(r.status === 303 || r.status === 302);
  assert.ok(loc.origin === origin && code, "Missing local PKCE redirect");
  // A fresh code must survive a failed attempt in an unrelated cookie jar.
  await assert.rejects(
    jar()("auth.callback", { code }),
    (e) => e.status === 401,
  );
  const callback = await actor("auth.callback", { code });
  await assert.rejects(
    jar()("auth.callback", { code }),
    (e) => e.status === 401,
  );
  return callback;
}
let stage = "setup";
async function run() {
  stage = "signup";
  const id = await signup(attorney, pw);
  await sql.query(
    "INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('review',$1,'review_operator','Fictional counsel')",
    [id],
  );
  stage = "counsel";
  assert.equal(
    (await owner("auth.password", { email: attorney, password: pw })).state,
    "mfa_required",
  );
  const a = await owner("auth.mfa.enroll");
  assert.equal(
    (
      await owner("auth.mfa.verify", {
        factorId: a.factorId,
        code: totp(a.secret),
      })
    ).state,
    "signed_in",
  );
  stage = "case";
  const caseId = randomUUID();
  await owner("office.action", {
    action: "case.create",
    payload: {
      id: caseId,
      reference: "SYN-65",
      title: "Synthetic order",
      category: "Civil",
      parties: "Fictional matter",
      summary: "No live records",
    },
  });
  await owner("office.action", {
    action: "case.transition",
    payload: {
      caseId,
      expected: "pending_conflict",
      stage: "conflict_cleared",
      reason: "Fictional conflict clearance",
    },
  });
  const { result } = await owner("invitation.create", {
    caseId,
    requestId: randomUUID(),
    email,
    confirmed: true,
  });
  const token = result.url.split("/").at(-1);
  stage = "invitation";
  await assert.rejects(
    client("invitation.start", {
      token,
      email: "wrong@example.test",
      consent: true,
    }),
    (e) => e.status === 403,
  );
  assert.equal(
    (await client("invitation.start", { token, email, consent: true })).state,
    "email_requested",
  );
  assert.equal((await callback(client)).state, "set_password");
  assert.equal(
    (
      await client("invitation.finish", {
        password: pass,
        displayName: "Fictional client",
        consent: true,
      })
    ).state,
    "mfa_required",
  );
  await assert.rejects(client("client"), (e) => e.status === 403);
  const c = await client("auth.mfa.enroll");
  assert.equal(
    (
      await client("auth.mfa.verify", {
        factorId: c.factorId,
        code: totp(c.secret),
      })
    ).state,
    "signed_in",
  );
  const state = await client("state");
  assert.ok(
    state.memberships.length === 1 && state.memberships[0].role === "client",
  );
  await client("client");
  await assert.rejects(client("office"), (e) => e.status === 403);
  await assert.rejects(
    jar()("invitation.start", { token, email, consent: true }),
    (e) => e.status === 403,
  );
  console.log(
    "Passed real review invitation, wrong recipient denial, local SMTP verification, wrong-browser refusal, PKCE exchange, password choice, MFA, client-only access and invitation replay denial.",
  );
  stage = "recovery";
  await wait(1100);
  assert.equal(
    (await reset("auth.recovery.request", { email })).state,
    "email_requested",
  );
  const proof = await callback(reset);
  assert.equal(proof.state, "mfa_required");
  await assert.rejects(
    reset("auth.recovery.finish", { password: next }),
    (e) => e.publicCode === "AUTH_PROOF_MFA_REQUIRED",
  );
  await wait(30200 - (Date.now() % 30000));
  assert.equal(
    (
      await reset("auth.proof.mfa.verify", {
        factorId: c.factorId,
        code: totp(c.secret),
      })
    ).state,
    "set_password",
  );
  assert.equal(
    (await reset("auth.recovery.finish", { password: next })).state,
    "mfa_required",
  );
  await assert.rejects(
    jar()("auth.password", { email, password: pass }),
    (e) => e.status === 401,
  );
  await assert.rejects(
    reset("auth.recovery.finish", { password: next }),
    (e) => e.status === 401,
  );
  await wait(30200 - (Date.now() % 30000));
  assert.equal(
    (
      await reset("auth.mfa.verify", {
        factorId: c.factorId,
        code: totp(c.secret),
      })
    ).state,
    "signed_in",
  );
  await reset("client");
  assert.equal((await client("state")).state, "signed_out");
  console.log(
    "Passed local SMTP recovery, existing MFA proof before change, old password and recovery replay denial, fresh MFA, client access and old session loss.",
  );
}

try {
  await run();
} catch {
  console.error("Isolated account exercise failed during " + stage);
  process.exitCode = 1;
} finally {
  await close();
}
