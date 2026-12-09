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
  env = process.env,
  request = fetch,
} = {}) {
  const report = {
    comparison: anonymous ? "not_requested" : "unconfirmed",
    health: "unavailable",
    session: "untested",
    emailSwitch: "untested",
    review: "untested",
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
    function call(body) {
      return request(origin + "/api/client-portal", {
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
        ...(body
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json", Origin: origin },
              body: JSON.stringify(body),
            }
          : {
              method: "GET",
              headers: challenge
                ? { "X-Calibugan-Check": challenge.header }
                : {},
            }),
      });
    }
    const response = await call();
    const data = await read(response, 200);
    if (data.status !== "ready" || data.anonymousAccess !== "denied")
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
      ...["office.review", "client"].map((op) => [
        op === "client" ? "client" : "review",
        op === "client"
          ? { op, scope: "review" }
          : { op, scope: "review", action: "queue", payload: {} },
        401,
        (data) =>
          typeof data.error === "string" && Object.keys(data).length === 1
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
      report.review === "anonymous_denied" &&
      report.client === "anonymous_denied" &&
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
  if (args.length > 1 || (args.length && args[0] !== "--anonymous")) {
    console.error("Usage: node scripts/hosted-preflight.mjs [--anonymous]");
    process.exitCode = 2;
  } else {
    const report = await hostedPreflight({
      anonymous: args[0] === "--anonymous",
    });
    console.log(JSON.stringify(report));
    if (!report.passed) process.exitCode = 1;
  }
}
