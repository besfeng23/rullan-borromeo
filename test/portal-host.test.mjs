import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/client-portal.mjs";
import { portalHosts } from "../app/portal-host.mjs";
import { seal } from "../app/common.mjs";

const production = "calibugan.vercel.app";
const branch = "calibugan-git-calibugan-private-chambers-mbanatao.vercel.app";
const deployment = "calibugan-ea2d5hski-mbanatao.vercel.app";
const envNames = [
  "VERCEL_ENV", "VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL",
  "CALIBUGAN_PORTAL_HOST", "CALIBUGAN_AUTH_URL", "CALIBUGAN_AUTH_KEY", "CALIBUGAN_SESSION_KEY",
];

async function withEnvironment(values, fn) {
  const before = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
  for (const name of envNames) delete process.env[name];
  Object.assign(process.env, {
    VERCEL_ENV: "production",
    CALIBUGAN_AUTH_URL: "https://example.supabase.co",
    CALIBUGAN_AUTH_KEY: "test-only-key",
    CALIBUGAN_SESSION_KEY: Buffer.alloc(32, 7).toString("base64"),
    ...values,
  });
  try { return await fn(); }
  finally {
    for (const name of envNames) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
  }
}

async function request(host, { origin = "https://" + host, body = { op: "state" }, headers = {} } = {}) {
  const response = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(body) { this.body = JSON.parse(body); } };
  await handler({ method: "POST", headers: { host, origin, "content-type": "application/json", ...headers }, body }, response);
  return response;
}

test("the portal returns actionable document security codes without provider diagnostics", async t => {
  const id = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const claims = { sub: id, iss: "https://example.supabase.co/auth/v1", aud: "authenticated", role: "authenticated", aal: "aal2", exp };
  const access = "test." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".test";
  const cookie = "__Host-calibugan-portal=" + seal(Buffer.alloc(32, 7), { exp: exp * 1000, access }, "https://" + production);
  let databaseCode;
  t.mock.method(globalThis, "fetch", async url => {
    if (url.endsWith("/user")) return Response.json({id, email:"approved@example.test", email_confirmed_at:"2026-01-01",
      factors:[{id, factor_type:"totp", status:"verified"}]});
    if (url.endsWith("_enrolled")) return Response.json(true);
    if (url.endsWith("_access")) return Response.json([{scope:"live",role:"client"}]);
    if (url.endsWith("_document")) return Response.json({code:databaseCode, message:"internal diagnostic"}, {status:400});
    throw new Error("Unexpected provider call");
  });
  await withEnvironment({}, async () => {
    for (const [code, publicCode] of [["PDS01", "DOCUMENT_SECURITY_PENDING"], ["PDS02", "DOCUMENT_INTEGRITY_BLOCKED"]]) {
      databaseCode = code;
      const response = await request(production, {headers:{cookie}, body:{op:"document",scope:"live",id}});
      assert.equal(response.statusCode, 409);
      assert.equal(response.body.code, publicCode);
      assert.doesNotMatch(response.body.error, /internal diagnostic/);
    }
  });
});

test("missing production metadata admits only the canonical portal and neither retired alias", async () => {
  assert.deepEqual(portalHosts({ VERCEL_ENV: "production" }), [production]);
  await withEnvironment({}, async () => {
    assert.equal((await request(production)).statusCode, 200);
    for (const host of [
      "calibugan-barangayoss-projects.vercel.app",
      "calibugan-git-calibugan-private-chambers-barangayoss-projects.vercel.app",
      branch,
      deployment,
    ]) assert.equal((await request(host)).statusCode, 404, host);
  });
});

test("exact deployment and branch URLs remain usable alongside the canonical portal", async () => {
  await withEnvironment({ VERCEL_URL: deployment, VERCEL_BRANCH_URL: branch }, async () => {
    for (const host of [production, branch, deployment]) {
      const response = await request(host);
      assert.equal(response.statusCode, 200, host);
      assert.deepEqual(response.body, { state: "signed_out" });
      assert.match(response.headers["Cache-Control"], /no-store/);
    }
  });
});

test("production host changes use exact deployment configuration without retaining the old team aliases", () => {
  const hosts = portalHosts({
    VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "practice.example.test",
    VERCEL_URL: "deployment.example.test", VERCEL_BRANCH_URL: "branch.example.test",
  });
  assert.deepEqual(hosts, ["practice.example.test", "deployment.example.test", "branch.example.test"]);
  assert.ok(!hosts.includes(production));
  assert.equal(portalHosts({ CALIBUGAN_PORTAL_HOST: "portal.example.test", VERCEL_PROJECT_PRODUCTION_URL: production })[0], "portal.example.test");
});

test("preview uses only its deployment and branch host, never the production host", async () => {
  const env = {
    VERCEL_ENV: "preview", VERCEL_URL: deployment, VERCEL_BRANCH_URL: "preview-branch.example.test",
    VERCEL_PROJECT_PRODUCTION_URL: production, CALIBUGAN_PORTAL_HOST: production,
  };
  assert.deepEqual(portalHosts(env), [deployment, "preview-branch.example.test"]);
  assert.throws(() => portalHosts({ VERCEL_ENV: "preview", VERCEL_PROJECT_PRODUCTION_URL: production }));
  await withEnvironment(env, async () => {
    assert.equal((await request(deployment)).statusCode, 200);
    assert.equal((await request(production)).statusCode, 404);
  });
});

test("unknown hosts, forwarded-host spoofing and cross-origin requests are rejected", async () => {
  await withEnvironment({}, async () => {
    for (const host of ["attacker.example.test", production + ".evil.test", production + ":443", production + ".", production + ",evil.test"]) {
      assert.equal((await request(host, { headers: { "x-forwarded-host": production } })).statusCode, 404, host);
    }
    for (const origin of ["https://attacker.example.test", "https://" + branch, "http://" + production, "null", ""]) {
      assert.equal((await request(production, { origin })).statusCode, 403, origin);
    }
    assert.equal((await request(production, { headers: { "x-forwarded-host": "attacker.example.test" } })).statusCode, 200);
  });
});

test("malformed configured hosts fail closed instead of creating wildcard or URL allowlists", () => {
  for (const host of ["*.vercel.app", "https://example.test", "example.test/path", "example.test:443", "example.test.", "example.test,other.test", " example.test", "example.test\n", "user@example.test"]) {
    assert.throws(() => portalHosts({ CALIBUGAN_PORTAL_HOST: host }), host);
    assert.throws(() => portalHosts({ VERCEL_ENV: "preview", VERCEL_URL: host }), host);
  }
});

test("password sessions remain bound to the exact alias and use secure host-only cookies", async () => {
  const originalFetch = globalThis.fetch;
  const uid = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const claims = { iss: "https://example.supabase.co/auth/v1", sub: uid, aud: "authenticated", role: "authenticated", aal: "aal1", is_anonymous: false, exp: Math.floor(Date.now() / 1000) + 3600 };
  const access = "test." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".test";
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    let data;
    if (url.endsWith("/token?grant_type=password")) data = { access_token: access, expires_in: 3600 };
    else if (url.endsWith("/user")) data = { id: uid, email: "approved@example.test", email_confirmed_at: "2026-01-01", is_anonymous: false };
    else if (url.endsWith("calibugan_portal_enrolled")) data = true;
    else if (url.endsWith("calibugan_portal_access")) data = [{ scope: "review", role: "review_operator", name: "Approved" }];
    else throw new Error("Unexpected provider call: " + url);
    return Response.json(data);
  };
  try {
    await withEnvironment({ VERCEL_BRANCH_URL: branch }, async () => {
      const signed = await request(production, { body: { op: "auth.password", email: "approved@example.test", password: "synthetic-test-only" } });
      assert.equal(signed.statusCode, 200);
      const cookies = signed.headers["Set-Cookie"];
      assert.equal(cookies.length, 3, "Password sign-in replaces the ordinary session and clears both verification cookies");
      const cookie = cookies[0];
      assert.match(cookie, /^__Host-calibugan-portal=/);
      for (const value of cookies) {
        assert.match(value, /; Path=\/; HttpOnly; Secure; SameSite=Lax;/);
        assert.doesNotMatch(value, /Domain=/i);
      }
      assert.match(cookies[1], /^__Host-calibugan-auth-flow=;.*Max-Age=0$/);
      assert.match(cookies[2], /^__Host-calibugan-auth-proof=;.*Max-Age=0$/);
      const headers = { cookie: cookie.split(";")[0] };
      const sameHost = await request(production, { headers });
      assert.equal(sameHost.statusCode, 200);
      assert.equal(sameHost.body.state, "mfa_required");
      assert.equal(sameHost.body.mfa.stage, "enroll");
      const before = calls;
      const otherHost = await request(branch, { headers });
      assert.deepEqual(otherHost.body, { state: "signed_out" });
      assert.equal(calls, before, "A cookie copied to another host must be rejected before provider access");
    });
  } finally { globalThis.fetch = originalFetch; }
});
