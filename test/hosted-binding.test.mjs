import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import handler from "../api/client-portal.mjs";
import {
  assistanceScopeDigest,
  bindingChallenge,
  hostedProof,
} from "../app/hosted-binding.mjs";
import { hostedPreflight } from "../scripts/hosted-preflight.mjs";

const expected = {
  host: "calibugan-1a2b3c4d5-mbanatao.vercel.app",
  environment: "preview",
  project: "prj_FuL2JChR4yzwUj8Rafi0oRUys20q",
  repository: "1487397833",
  deployment: "dpl_SyntheticPreview123456",
  commit: "a".repeat(40),
  database: "b".repeat(20),
  matterReview: true,
  emailReady: false,
  documentGateway: false,
  assistance: true,
  assistanceScope: assistanceScopeDigest("a".repeat(64)),
  publicResearch: "off",
};
const key = randomBytes(32).toString("base64url");
const operator = {
  CALIBUGAN_EXPECTED_BINDING: JSON.stringify(expected),
  CALIBUGAN_BINDING_KEY: key,
};
const env = {
  VERCEL_ENV: expected.environment,
  VERCEL_URL: expected.host,
  VERCEL_PROJECT_ID: expected.project,
  VERCEL_GIT_REPO_ID: expected.repository,
  VERCEL_DEPLOYMENT_ID: expected.deployment,
  VERCEL_GIT_COMMIT_SHA: expected.commit,
  CALIBUGAN_BINDING_KEY: key,
  CALIBUGAN_AUTH_URL: "https://" + expected.database + ".supabase.co",
  CALIBUGAN_AUTH_KEY: "sb_publishable_synthetic",
  CALIBUGAN_SESSION_KEY: randomBytes(32).toString("base64"),
  CALIBUGAN_MATTER_REVIEW: "true",
  CALIBUGAN_EMAIL_READY: "false",
  CALIBUGAN_ASSISTANCE: "review",
  CALIBUGAN_ASSISTANCE_RECEIPT_KEY: randomBytes(32).toString("hex"),
  CALIBUGAN_ASSISTANCE_DIGESTS: "a".repeat(64),
  CALIBUGAN_GEMINI_API_KEY: "fixture",
  CALIBUGAN_RESEARCH_GEMINI: "",
  CALIBUGAN_DOCUMENT_GATEWAY_USER_ID: "",
  CALIBUGAN_DOCUMENT_GATEWAY_EMAIL: "",
  CALIBUGAN_DOCUMENT_GATEWAY_PASSWORD: "",
};
const cfg = {
  origin: "https://" + expected.host,
  authUrl: env.CALIBUGAN_AUTH_URL,
  authKey: env.CALIBUGAN_AUTH_KEY,
  encryption: Buffer.from(env.CALIBUGAN_SESSION_KEY, "base64"),
  matterReview: true,
  emailReady: false,
  documentGateway: null,
};

function simulatedPortal(t, { code = "42501", status = 401 } = {}) {
  const before = process.env;
  process.env = { ...before, ...env };
  t.after(() => {
    process.env = before;
  });
  const requests = [],
    providers = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    providers.push({ url, method: options.method });
    return Response.json({ code }, { status });
  });
  async function request(url, options) {
    requests.push({ url, options });
    const headers = new Headers(options.headers),
      response = {
        headers: new Headers(),
        setHeader(k, v) {
          this.headers.set(k, v);
        },
        end(body) {
          this.body = body;
        },
      };
    headers.set("host", new URL(url).host);
    await handler(
      {
        method: options.method,
        headers: Object.fromEntries(headers),
        body: options.body,
      },
      response,
    );
    return new Response(response.body, {
      status: response.statusCode,
      headers: response.headers,
    });
  }
  return { request, requests, providers };
}
test("operator preflight exercises the real portal handler without establishing a session or transmitting configuration", async (t) => {
  const { request, requests, providers } = simulatedPortal(t);
  const result = await hostedPreflight({ env: operator, request });
  assert.deepEqual(result, {
    comparison: "matched",
    health: "anonymous_rpc_denied",
    session: "signed_out",
    emailSwitch: "disabled",
    review: "anonymous_denied",
    research: "anonymous_denied",
    team: "anonymous_denied",
    recovery: "anonymous_denied",
    client: "anonymous_denied",
    passed: true,
  });
  assert.deepEqual(providers, [
    {
      url: cfg.authUrl + "/rest/v1/rpc/calibugan_portal_enrolled",
      method: "POST",
    },
  ]);
  assert.equal(requests.length, 8);
  for (const { url, options } of requests) {
    assert.equal(url, cfg.origin + "/api/client-portal");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(
      new Headers(options.headers).has("x-calibugan-check"),
      options.method === "GET",
    );
    for (const secret of [
      key,
      env.CALIBUGAN_AUTH_KEY,
      env.CALIBUGAN_SESSION_KEY,
      expected.database,
      expected.commit,
      expected.deployment,
    ])
      assert.equal(JSON.stringify([options, result]).includes(secret), false);
  }
});

test("unauthenticated and tampered challenges keep the same public GET", async (t) => {
  const { request } = simulatedPortal(t);
  const wrong = bindingChallenge(
    expected,
    randomBytes(32).toString("base64url"),
  );
  for (const header of [
    "",
    wrong.header,
    ".v1.invalid",
    "v1." + "f".repeat(2000),
  ]) {
    const response = await request(cfg.origin + "/api/client-portal", {
      method: "GET",
      headers: header ? { "X-Calibugan-Check": header } : {},
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.has("x-calibugan-binding"), false);
    assert.deepEqual(await response.json(), {
      status: "ready",
      anonymousAccess: "denied",
    });
  }
});

test("a provider 401 from a bad key cannot prove a database binding", async (t) => {
  const { request, requests } = simulatedPortal(t, { code: "invalid_api_key" });
  const result = await hostedPreflight({ request, env: operator });
  assert.equal(result.health, "unavailable");
  assert.equal(result.comparison, "unconfirmed");
  assert.equal(result.passed, false);
  assert.equal(requests.length, 1);
});

test("proof is bound to nonce, time, exact source, database, deployment and switches", () => {
  const now = Date.now(),
    challenge = bindingChallenge(expected, key, now);
  const proof = hostedProof(challenge.header, cfg, env, now);
  assert.ok(challenge.verify(proof, now));
  assert.equal(challenge.verify(proof, now + 61000), false);
  assert.equal(challenge.verify(challenge.header.split(".").at(-1)), false);
  assert.equal(bindingChallenge(expected, key).verify(proof), false);
  for (const delta of [61000, -61000])
    assert.equal(hostedProof(challenge.header, cfg, env, now + delta), null);
  for (const changed of [
    { VERCEL_GIT_COMMIT_SHA: "c".repeat(40) },
    { VERCEL_PROJECT_ID: "prj_other" },
    { VERCEL_GIT_REPO_ID: "1" },
    { VERCEL_DEPLOYMENT_ID: "dpl_OtherPreview123456" },
    { VERCEL_URL: "calibugan-other999-mbanatao.vercel.app" },
    { VERCEL_ENV: "production" },
    { CALIBUGAN_BINDING_KEY: undefined },
    { CALIBUGAN_ASSISTANCE: "" },
    { CALIBUGAN_RESEARCH_GEMINI: "review" },
  ])
    assert.equal(
      hostedProof(challenge.header, cfg, { ...env, ...changed }, now),
      null,
    );
  for (const changed of [
    { authUrl: "https://" + "c".repeat(20) + ".supabase.co" },
    { authUrl: "https://upvrrdllwmcrpugwwibi.supabase.co" },
    { matterReview: false },
    { emailReady: true },
    { documentGateway: { machineEmail: "partial@example.test" } },
    { encryption: Buffer.from(key, "base64url") },
  ])
    assert.equal(
      hostedProof(challenge.header, { ...cfg, ...changed }, env, now),
      null,
    );
});

test("refuses shared production database previews, aliases and invalid expected configuration before any network call", async () => {
  let calls = 0;
  for (const change of [
    { database: "upvrrdllwmcrpugwwibi" },
    { host: "calibugan.vercel.app" },
    { host: "calibugan-1a2b3c4d5-barangayoss-projects.vercel.app" },
    { host: expected.host + ".example.invalid" },
    { host: "calibugan-git-preview-mbanatao.vercel.app" },
    { host: expected.host + "@example.invalid" },
    { project: "prj_other" },
    { matterReview: "true" },
    { assistance: undefined },
    { unexpected: true },
    { environment: "production" },
  ]) {
    const env = {
      ...operator,
      CALIBUGAN_EXPECTED_BINDING: JSON.stringify({ ...expected, ...change }),
    };
    assert.equal(
      (
        await hostedPreflight({
          env,
          request: async () => {
            calls++;
          },
        })
      ).passed,
      false,
    );
  }
  assert.equal(calls, 0);
});

test("public check cannot report a passing result for a caching proxy, oversized body, unknown route or leaked response", async () => {
  for (const scenario of ["cached", "oversized", "unknown", "leak", "outage"]) {
    const result = await hostedPreflight({
      anonymous: true,
      env: operator,
      request: async (url, options) => {
        assert.equal(url, "https://calibugan.vercel.app/api/client-portal");
        assert.equal(
          new Headers(options.headers).has("x-calibugan-check"),
          false,
        );
        const reply = (data, status = 200) =>
          Response.json(data, {
            status,
            headers: {
              "Cache-Control":
                scenario === "cached" ? "public" : "private, no-store",
            },
          });
        if (scenario === "outage") throw Error(key);
        if (scenario === "oversized")
          return reply({
            status: "ready",
            anonymousAccess: "denied",
            pad: key.repeat(100),
          });
        switch (JSON.parse(options.body || "{}").op) {
          case "state":
            return reply({ state: "signed_out" });
          case "auth.flow":
            return reply({
              state: "idle",
              flow: null,
              email: "",
              emailReady: false,
            });
          case "office.review":
            return scenario === "unknown"
              ? reply({ error: "Unknown portal action." }, 404)
              : reply({ error: "denied", result: key }, 401);
          case "client":
            return reply({ error: "denied" }, 401);
          default:
            return reply({ status: "ready", anonymousAccess: "denied" });
        }
      },
    });
    assert.equal(result.passed, false);
    assert.equal(JSON.stringify(result).includes(key), false);
    assert.equal(result.comparison, "not_requested");
    if (scenario === "unknown")
      assert.equal(result.review, "operation_missing");
  }
});

test("comparison rejects incomplete, expanded or reused assistance credentials", () => {
  const { header } = bindingChallenge(expected, key);
  for (const override of [
    { CALIBUGAN_ASSISTANCE_RECEIPT_KEY: "" },
    {
      CALIBUGAN_ASSISTANCE_RECEIPT_KEY: Buffer.from(key, "base64url").toString(
        "hex",
      ),
    },
    { CALIBUGAN_ASSISTANCE_RECEIPT_KEY: cfg.encryption.toString("hex") },
    { CALIBUGAN_ASSISTANCE_DIGESTS: "a".repeat(64) + "," + "b".repeat(64) },
    { CALIBUGAN_ASSISTANCE_DIGESTS: "a".repeat(64) + "," + "a".repeat(64) },
    { CALIBUGAN_ASSISTANCE_DIGESTS: "malformed" },
    { CALIBUGAN_GEMINI_API_KEY: "   " },
  ])
    assert.equal(hostedProof(header, cfg, { ...env, ...override }), null);
  const off = bindingChallenge(
    { ...expected, assistance: false, assistanceScope: null },
    key,
  );
  assert.ok(
    off.verify(
      hostedProof(off.header, cfg, { ...env, CALIBUGAN_ASSISTANCE: "" }),
    ),
  );
});

test("trusted preview requires independent pinning and sends the short-lived transport header only to the exact preview", async (t) => {
  const { request, requests } = simulatedPortal(t);
  const stamp = Math.floor(Date.now() / 1000);
  const token = (exp) =>
    "synthetic." +
    Buffer.from(JSON.stringify({ exp })).toString("base64url") +
    ".placeholder";
  const trusted = {
    ...operator,
    VERCEL_OIDC_TOKEN: token(stamp + 300),
    CALIBUGAN_TRUSTED_PREVIEW_HOST: expected.host,
  };
  const prod = {
    ...expected,
    host: "calibugan.vercel.app",
    environment: "production",
    database: "upvrrdllwmcrpugwwibi",
  };
  for (const extra of [
    { CALIBUGAN_TRUSTED_PREVIEW_HOST: "other.vercel.app" },
    { VERCEL_OIDC_TOKEN: token(stamp - 1) },
    { VERCEL_OIDC_TOKEN: token(stamp + 5000) },
    { VERCEL_OIDC_TOKEN: "invalid" },
    {
      CALIBUGAN_TRUSTED_PREVIEW_HOST: prod.host,
      CALIBUGAN_EXPECTED_BINDING: JSON.stringify(prod),
    },
  ]) {
    assert.equal(
      (
        await hostedPreflight({
          env: { ...trusted, ...extra },
          trustedPreview: true,
          request,
        })
      ).passed,
      false,
    );
  }
  assert.equal(
    (
      await hostedPreflight({
        env: trusted,
        trustedPreview: true,
        anonymous: true,
        request,
      })
    ).passed,
    false,
  );
  assert.equal(requests.length, 0);
  const result = await hostedPreflight({
    env: trusted,
    trustedPreview: true,
    request,
  });
  assert.equal(result.passed, true);
  assert.equal(
    JSON.stringify(result).includes(trusted.VERCEL_OIDC_TOKEN),
    false,
  );
  assert.equal(requests.length, 8);
  for (const { url, options } of requests) {
    assert.equal(url, cfg.origin + "/api/client-portal");
    assert.equal(options.redirect, "error");
    assert.equal(
      new Headers(options.headers).get("x-vercel-trusted-oidc-idp-token"),
      trusted.VERCEL_OIDC_TOKEN,
    );
  }
  requests.length = 0;
  await hostedPreflight({ env: trusted, request });
  assert.ok(
    requests.every(
      (r) =>
        !new Headers(r.options.headers).has("x-vercel-trusted-oidc-idp-token"),
    ),
  );
});

test("unexpected health fields or a generic proxy 401 cannot stand in for portal checks", async (t) => {
  const { request } = simulatedPortal(t);
  for (const target of [
    "health",
    "office.team",
    "office.research",
    "office.export",
    "office.review",
    "client",
  ]) {
    const result = await hostedPreflight({
      env: operator,
      request: async (url, options) => {
        const res = await request(url, options);
        if ((JSON.parse(options.body || "{}").op || "health") !== target)
          return res;
        const payload =
          target === "health"
            ? { ...(await res.json()), unexpected: key }
            : { error: "proxy login required" };
        return Response.json(payload, {
          status: res.status,
          headers: res.headers,
        });
      },
    });
    assert.equal(result.passed, false);
    assert.equal(JSON.stringify(result).includes(key), false);
  }
});
