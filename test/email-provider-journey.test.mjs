import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createPortalService } from "../app/portal-service.mjs";
import { authService } from "../app/portal-session.mjs";
import { createPortalOnboarding } from "../app/portal-onboarding.mjs";
import { digest, seal, unseal } from "../app/common.mjs";

const cfg = {
  origin: "https://portal.example.test",
  authUrl: "https://synthetic.supabase.co",
  authKey: "synthetic",
  encryption: randomBytes(32),
  emailReady: true,
};
const address = "new-client@example.test";
const ok = (data) => ({ ok: true, status: 200, data });
const bad = { ok: false, status: 401, data: {} };
const req = (cookies = []) =>
  new Request(cfg.origin, {
    headers: {
      cookie: [cookies]
        .flat()
        .filter(Boolean)
        .filter((x) => !x.includes("Max-Age=0"))
        .map((x) => x.split(";")[0])
        .join("; "),
    },
  });

test("disabled email, factor replacement and unconfirmed ticket results cannot mutate passwords", async () => {
  const key = randomUUID(),
    factor = randomUUID();
  let factors = [],
    claim = false,
    begin = false,
    writes = 0,
    calls = 0;
  const provider = async (url, options) => {
    calls++;
    if (url.includes("/rpc/calibugan_portal_finish_begin")) return ok(begin);
    if (url.includes("/rpc/calibugan_portal_finish_claim")) return ok(claim);
    if (url.includes("/rpc/calibugan_portal_invitation_check")) return ok(null);
    if (url.includes("/recover?")) return ok({});
    if (url.includes("grant_type=pkce"))
      return ok({ access_token: "synthetic" });
    if (options.method === "PUT") writes++;
    return bad;
  };
  const auth = {
    verifyAccess: async () => ({
      actor: key,
      email: address,
      access: "synthetic",
      aal: "aal1",
      factors,
    }),
  };
  const service = createPortalOnboarding(cfg, { provider, auth });
  const closed = createPortalOnboarding(
    { ...cfg, emailReady: false },
    { provider, auth },
  );
  const start = await service.api(req(), {
    op: "auth.recovery.request",
    email: address,
  });
  const callback = { op: "auth.callback", code: randomUUID() };
  const denied = (e) => e.status === 403;
  await assert.rejects(
    service.api(req(), {
      op: "invitation.start",
      email: address,
      token: "A".repeat(43),
      consent: true,
    }),
    denied,
  );
  await assert.rejects(service.api(req(start.cookie), callback), denied);
  begin = true;
  const proof = await service.api(req(start.cookie), callback);
  const finish = {
    op: "auth.recovery.finish",
    password: randomBytes(24).toString("base64url"),
  };
  const keyName = "__Host-calibugan-auth-proof";
  const purpose = keyName + ":" + cfg.origin;
  const raw = proof.cookie
    .find((c) => c.startsWith(keyName + "="))
    .split(";")[0]
    .slice(keyName.length + 1);
  const legacy = unseal(cfg.encryption, raw, purpose);
  delete legacy.factorSet;
  const legacyCookie = keyName + "=" + seal(cfg.encryption, legacy, purpose);
  await assert.rejects(
    service.api(req(legacyCookie), finish),
    (e) => e.status === 401,
  );
  await assert.rejects(
    service.api(req(legacyCookie), { op: "auth.flow" }),
    (e) => e.status === 401,
  );
  for (claim of [false, null, {}, [true], "true"])
    await assert.rejects(service.api(req(proof.cookie), finish), denied);
  const before = calls;
  for (const op of [
    "auth.callback",
    "auth.proof.mfa.verify",
    "invitation.finish",
    "auth.recovery.finish",
  ])
    await assert.rejects(
      closed.api(req([...start.cookie, ...proof.cookie]), { op }),
      (e) => e.publicCode === "EMAIL_NOT_READY",
    );
  const retired = await closed.api(req(proof.cookie), { op: "auth.flow" });
  assert.equal(retired.email, "");
  assert.equal(retired.state, "idle");
  assert.ok(retired.cookie.every((c) => c.includes("Max-Age=0")));
  assert.equal(calls, before);
  factors = [{ id: factor, factor_type: "totp", status: "verified" }];
  const challenged = await service.api(req(start.cookie), callback);
  assert.equal(challenged.state, "mfa_required");
  claim = true;
  for (factors of [
    [],
    [{ id: randomUUID(), factor_type: "totp", status: "verified" }],
  ]) {
    await assert.rejects(
      service.api(req(challenged.cookie), finish),
      (e) => e.status === 401,
    );
  }
  assert.equal(writes, 0);
});

// Exercise the real application, session encryption, PKCE generation and
// cumulative SQL. Only the remote Auth, SMTP and PostgREST transport are doubles.
test("invitation to MFA enrollment to recovery and new sign-in with persisted recipient-only access", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,email_confirmed_at timestamptz,
      deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
    CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),factor_type text,status text);
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated,anon;`);
  for (const m of [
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
    "client_onboarding",
    "matter_recovery_export",
    "public_inquiries",
    "required_authenticator",
  ])
    await db.exec(await readFile("supabase/calibugan_" + m + ".sql", "utf8"));
  const owner = randomUUID(),
    person = randomUUID(),
    matter = randomUUID(),
    invitation = randomBytes(32).toString("base64url");
  await db.query(
    "INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,'owner@example.test',now())",
    [owner],
  );
  await db.query(
    "INSERT INTO auth.mfa_factors VALUES ($1,$2,'totp','verified')",
    [randomUUID(), owner],
  );
  await db.query(
    "INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,active) VALUES ('review',$1,'review_operator','Owner',true)",
    [owner],
  );
  await db.query(
    "INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,file_ref,title,category,parties,summary,stage) VALUES ($1,'review',$2,'T-1','Case','Other','Parties','INTERNAL_ONLY','engaged')",
    [matter, owner],
  );
  const who = (sub, aal, method, session_id = randomUUID()) => ({
    sub,
    aal,
    role: "authenticated",
    session_id,
    iss: cfg.authUrl + "/auth/v1",
    aud: "authenticated",
    exp: Math.floor(Date.now() / 1000) + 3600,
    amr: [{ method, timestamp: Math.floor(Date.now() / 1000) }],
  });
  const rpc = (claims, sql, args) =>
    db.transaction(async (tx) => {
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [
        JSON.stringify(claims),
      ]);
      await tx.exec(
        claims.role === "authenticated"
          ? "SET LOCAL ROLE authenticated"
          : "SET LOCAL ROLE anon",
      );
      return (
        await tx.query(
          "SELECT public.calibugan_portal_" + sql + " AS value",
          args,
        )
      ).rows[0].value;
    });
  await rpc(
    who(owner, "aal2", "totp"),
    "invitation_create('review',$1,$2,$3,$4,true)",
    [matter, address, digest(invitation), randomUUID()],
  );
  const sessions = new Map(),
    inbox = new Map(),
    factors = [];
  let password, challenge;
  const session = (claims) => {
    const access_token =
      "test." +
      Buffer.from(JSON.stringify(claims)).toString("base64url") +
      ".test";
    sessions.set(access_token, claims);
    return ok({ access_token, expires_in: 3600 });
  };
  const statements = {
    invitation_check: [
      "invitation_check($1,$2,$3)",
      "v",
      "address",
      "for_email",
    ],
    finish_begin: ["finish_begin($1,$2,$3)", "k", "v", "invitation"],
    finish_claim: ["finish_claim($1)", "v"],
    invitation_accept: [
      "invitation_accept($1,$2,$3)",
      "v",
      "display",
      "consent",
    ],
    enrolled: ["enrolled()"],
    access: ["access()"],
    client: ["client($1)", "s"],
  };
  const provider = async (url, options) => {
    const target = new URL(url),
      b = JSON.parse(options.body || "{}"),
      bearer = options.headers.Authorization?.slice(7);
    const claims = sessions.get(bearer);
    assert.equal(target.origin, cfg.authUrl);
    if (target.pathname.startsWith("/rest/v1/rpc/")) {
      const [sql, ...fields] =
        statements[target.pathname.split("calibugan_portal_")[1]];
      return ok(
        await rpc(
          claims || { role: "anon" },
          sql,
          fields.map((f) => b[f]),
        ),
      );
    }
    const path = target.pathname.slice("/auth/v1/".length);
    if (path === "otp" || path === "recover") {
      assert.equal(b.email, address);
      assert.equal(
        target.searchParams.get("redirect_to"),
        cfg.origin + "/portal.html",
      );
      assert.equal(b.code_challenge_method, "s256");
      inbox.set(randomUUID(), { challenge: b.code_challenge, kind: path });
      return ok({});
    }
    if (path === "token" && target.searchParams.get("grant_type") === "pkce") {
      const message = inbox.get(b.auth_code);
      if (
        !message ||
        createHash("sha256").update(b.code_verifier).digest("base64url") !==
          message.challenge
      )
        return bad;
      inbox.delete(b.auth_code);
      if (message.kind === "otp")
        await db.query(
          "INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())",
          [person, address],
        );
      return session(
        who(person, "aal1", message.kind === "otp" ? "otp" : "recovery"),
      );
    }
    if (path === "token")
      return password && b.email === address && b.password === password
        ? session(who(person, "aal1", "password"))
        : bad;
    if (!claims) return bad;
    if (path === "user" && options.method === "PUT") {
      if (factors.length && claims.aal !== "aal2") return bad;
      password = b.password;
      return ok({ id: person, email: address });
    }
    if (path === "user")
      return ok({
        id: person,
        email: address,
        email_confirmed_at: new Date().toISOString(),
        factors,
      });
    if (path === "factors") {
      const factor = {
        id: randomUUID(),
        status: "unverified",
        factor_type: "totp",
        friendly_name: b.friendly_name,
      };
      factors.push(factor);
      return ok({
        id: factor.id,
        type: "totp",
        totp: {
          secret: "A".repeat(32),
          qr_code: "synthetic",
          uri: "otpauth://totp/synthetic",
        },
      });
    }
    if (path === "factors/" + factors[0]?.id + "/challenge")
      return ok({ id: (challenge = randomUUID()) });
    if (path === "factors/" + factors[0]?.id + "/verify") {
      if (!challenge || challenge !== b.challenge_id || b.code !== "123456")
        return bad;
      challenge = null;
      if (factors[0].status !== "verified") {
        factors[0].status = "verified";
        await db.query(
          "INSERT INTO auth.mfa_factors VALUES ($1,$2,'totp','verified')",
          [factors[0].id, person],
        );
      }
      return session(who(person, "aal2", "totp", claims.session_id));
    }
    if (path === "logout") {
      sessions.delete(bearer);
      return ok({});
    }
    throw Error("Unexpected synthetic Auth call");
  };
  const service = createPortalService(cfg, {
    auth: authService(cfg, provider),
    provider,
  });
  const call = (cookies, op, fields = {}) =>
    service.api(req(cookies), { op, ...fields });
  const verifyMail = async (start) => {
    assert.equal(start.state, "email_requested");
    const code = [...inbox.keys()][0];
    await assert.rejects(
      call([], "auth.callback", { code }),
      (e) => e.status === 401,
    );
    const proof = await call(start.cookie, "auth.callback", { code });
    await assert.rejects(
      call(start.cookie, "auth.callback", { code }),
      (e) => e.status === 401,
    );
    return proof;
  };
  const password1 = randomBytes(24).toString("base64url"),
    password2 = randomBytes(24).toString("base64url");
  const started = await call([], "invitation.start", {
    email: address,
    token: invitation,
    consent: true,
  });
  const proof = await verifyMail(started);
  assert.equal(proof.state, "set_password");
  const accepted = await call(proof.cookie, "invitation.finish", {
    password: password1,
    displayName: "Fictional client",
    consent: true,
  });
  assert.equal(accepted.scope, "review");
  assert.equal(accepted.mfa.stage, "enroll");
  const mfaDenied = (e) => e.publicCode === "MFA_REQUIRED";
  await assert.rejects(
    call(accepted.cookie, "client", { scope: "review" }),
    mfaDenied,
  );
  const setup = await call(accepted.cookie, "auth.mfa.enroll");
  const verification = { factorId: setup.factorId, code: "123456" };
  const signed = await call(accepted.cookie, "auth.mfa.verify", verification);
  const state = await call(signed.cookie, "state");
  assert.deepEqual(
    state.memberships.map((m) => [m.scope, m.role]),
    [["review", "client"]],
  );
  assert.deepEqual(
    (await call(signed.cookie, "client", { scope: "review" })).result,
    [],
  );
  await assert.rejects(
    call(signed.cookie, "office", { scope: "review" }),
    (e) => e.status === 403,
  );
  await assert.rejects(
    call(signed.cookie, "client", { scope: "live" }),
    (e) => e.status === 403,
  );
  await call(signed.cookie, "auth.logout");
  const reset = await verifyMail(
    await call([], "auth.recovery.request", { email: address }),
  );
  assert.equal(reset.mfa.stage, "challenge");
  await assert.rejects(
    call(reset.cookie, "auth.recovery.finish", { password: password2 }),
    (e) => e.publicCode === "AUTH_PROOF_MFA_REQUIRED",
  );
  const elevated = await call(
    reset.cookie,
    "auth.proof.mfa.verify",
    verification,
  );
  const recovered = await call(elevated.cookie, "auth.recovery.finish", {
    password: password2,
  });
  assert.equal(recovered.mfa.stage, "challenge");
  await assert.rejects(
    call(recovered.cookie, "client", { scope: "review" }),
    mfaDenied,
  );
  await assert.rejects(
    call([], "auth.password", { email: address, password: password1 }),
    (e) => e.status === 401,
  );
  const other = await call([], "auth.password", {
    email: address,
    password: password2,
  });
  const current = await call(other.cookie, "auth.mfa.verify", verification);
  assert.deepEqual(
    (await call(current.cookie, "state")).memberships,
    state.memberships,
  );
  assert.equal(
    (
      await db.query(
        "SELECT recipient_id FROM calibugan_portal.office_cases WHERE id=$1",
        [matter],
      )
    ).rows[0].recipient_id,
    person,
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*) AS n FROM calibugan_portal.onboarding_finishes WHERE used_at IS NOT NULL",
      )
    ).rows[0].n,
    2,
  );
});
