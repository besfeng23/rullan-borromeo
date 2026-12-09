import { pathToFileURL } from "node:url";
import { bindingChallenge } from "../app/hosted-binding.mjs";

const production = "calibugan.vercel.app";
const limit = 4096;
async function read(response, status) {
  if (
    response.status !== status ||
    response.redirected ||
    !/^application\/json\b/i.test(response.headers.get("content-type") || "") ||
    !/\bno-store\b/i.test(response.headers.get("cache-control") || "") ||
    response.headers.has("set-cookie") ||
    !response.body
  ) {
    await response.body?.cancel().catch(() => {});
    throw Error();
  }
  const reader = response.body.getReader(),
    chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw Error();
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export async function hostedPreflight({
  anonymous = false,
  trustedPreview = false,
  env = process.env,
  request = fetch,
} = {}) {
  const report = {
    comparison: anonymous ? "not_requested" : "unconfirmed",
    health: "unavailable",
    session: "untested",
    emailSwitch: "untested",
    review: "untested",
    research: "untested",
    team: "untested",
    recovery: "untested",
    client: "untested",
    passed: false,
  };
  try {
    const expected = anonymous
      ? null
      : JSON.parse(env.CALIBUGAN_EXPECTED_BINDING);
    const challenge = anonymous
      ? null
      : bindingChallenge(expected, env.CALIBUGAN_BINDING_KEY);
    const origin = "https://" + (anonymous ? production : expected.host);
    // Never inherit runner credentials in ordinary/production mode. A trusted
    // caller must pin the immutable destination separately from the comparison.
    const protection = {};
    if (trustedPreview) {
      const token = env.VERCEL_OIDC_TOKEN;
      if (
        anonymous ||
        expected.environment !== "preview" ||
        expected.host !== env.CALIBUGAN_TRUSTED_PREVIEW_HOST ||
        !expected.host.endsWith("-mbanatao.vercel.app") ||
        typeof token !== "string" ||
        token.length > 16384 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
      )
        return report;
      const claims = JSON.parse(
        Buffer.from(token.split(".")[1], "base64url").toString(),
      );
      const now = Math.floor(Date.now() / 1000);
      if (
        !Number.isSafeInteger(claims.exp) ||
        claims.exp <= now ||
        claims.exp > now + 3600
      )
        return report;
      protection["x-vercel-trusted-oidc-idp-token"] = token;
    }
    function call(body) {
      return request(origin + "/api/client-portal", {
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
        ...(body
          ? {
              method: "POST",
              headers: {
                ...protection,
                "Content-Type": "application/json",
                Origin: origin,
              },
              body: JSON.stringify(body),
            }
          : {
              method: "GET",
              headers: challenge
                ? { ...protection, "X-Calibugan-Check": challenge.header }
                : {},
            }),
      });
    }
    const response = await call();
    const data = await read(response, 200);
    if (
      Object.keys(data).length !== 2 ||
      data.status !== "ready" ||
      data.anonymousAccess !== "denied"
    )
      return report;
    report.health = "anonymous_rpc_denied";
    if (challenge) {
      if (!challenge.verify(response.headers.get("x-calibugan-binding")))
        return report;
      report.comparison = "matched";
    }
    // No cookies, access tokens, credentials, record identifiers or writes.
    const checks = [
      [
        "session",
        { op: "state" },
        200,
        (data) =>
          data.state === "signed_out" && Object.keys(data).length === 1
            ? "signed_out"
            : null,
      ],
      [
        "emailSwitch",
        { op: "auth.flow" },
        200,
        (data) =>
          data.state === "idle" &&
          data.flow === null &&
          data.email === "" &&
          Object.keys(data).length === 4 &&
          typeof data.emailReady === "boolean"
            ? data.emailReady
              ? "enabled"
              : "disabled"
            : null,
      ],
      ...[
        ["review", "office.review", "queue"],
        ["research", "office.research", "list"],
        ["team", "office.team", "list"],
        ["recovery", "office.export"],
        ["client", "client"],
      ].map(([name, op, action]) => [
        name,
        { op, scope: "review", ...(action ? { action, payload: {} } : {}) },
        401,
        (data) =>
          data.error === "Sign in to continue." &&
          Object.keys(data).length === 1
            ? "anonymous_denied"
            : null,
      ]),
    ];
    for (const [name, body, status, interpret] of checks) {
      try {
        const reply = await call(body);
        if (status === 401 && reply.status === 404) {
          const error = await read(reply, 404);
          report[name] =
            error.error === "Unknown portal action." &&
            Object.keys(error).length === 1
              ? "operation_missing"
              : "unconfirmed";
        } else {
          report[name] = interpret(await read(reply, status)) || "unconfirmed";
        }
      } catch {
        report[name] = "unconfirmed";
      }
    }
    report.passed =
      report.session === "signed_out" &&
      ["review", "research", "team", "recovery", "client"].every(
        (k) => report[k] === "anonymous_denied",
      ) &&
      ["enabled", "disabled"].includes(report.emailSwitch) &&
      (anonymous ||
        report.emailSwitch === (expected.emailReady ? "enabled" : "disabled"));
  } catch {
    /* Do not reflect a provider message, request, credential, URL or configuration. */
  }
  return report;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  if (
    args.length > 1 ||
    (args.length && !["--anonymous", "--trusted-preview"].includes(args[0]))
  ) {
    console.error(
      "Usage: node scripts/hosted-preflight.mjs [--anonymous | --trusted-preview]",
    );
    process.exitCode = 2;
  } else {
    const report = await hostedPreflight({
      anonymous: args[0] === "--anonymous",
      trustedPreview: args[0] === "--trusted-preview",
    });
    console.log(JSON.stringify(report));
    if (!report.passed) process.exitCode = 1;
  }
}
