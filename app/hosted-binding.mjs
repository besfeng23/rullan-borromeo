import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createDocumentMachineAuth } from "./document-machine-auth.mjs";

// A separate operator key authenticates a read-only comparison. No actual
// identifiers, cookie, key or GET field is returned as part of this proof.
const version = "calibugan-hosted-binding-v1";
const production = "calibugan.vercel.app";
const productionRef = "upvrrdllwmcrpugwwibi";
const previewHost =
  /^calibugan-[a-z0-9]{6,20}-(?:mbanatao|barangayoss-projects)\.vercel\.app$/;
const requireValid = (condition) => {
  if (!condition) throw new Error("Invalid deployment comparison.");
};
function operatorKey(raw) {
  requireValid(typeof raw === "string" && /^[a-zA-Z0-9_-]{43}$/.test(raw));
  const key = Buffer.from(raw, "base64url");
  requireValid(key.length === 32 && key.toString("base64url") === raw);
  return key;
}
function binding(values) {
  const {
    host,
    environment,
    project,
    repository,
    deployment,
    commit,
    database,
    matterReview,
    emailReady,
    documentGateway,
    assistance,
    publicResearch,
  } = values;
  const fields = [
    host,
    environment,
    project,
    repository,
    deployment,
    commit,
    database,
    matterReview,
    emailReady,
    documentGateway,
    assistance,
    publicResearch,
  ];
  requireValid(
    Object.keys(values).length === fields.length &&
      fields.slice(0, 7).every((v) => typeof v === "string") &&
      project === "prj_FuL2JChR4yzwUj8Rafi0oRUys20q" &&
      repository === "1487397833" &&
      /^dpl_[a-zA-Z0-9]{12,64}$/.test(deployment) &&
      /^[0-9a-f]{40}$/.test(commit) &&
      /^[a-z0-9]{20}$/.test(database) &&
      ((environment === "production" &&
        host === production &&
        database === productionRef) ||
        (environment === "preview" &&
          previewHost.test(host) &&
          database !== productionRef)) &&
      [matterReview, emailReady, documentGateway, assistance].every(
        (v) => typeof v === "boolean",
      ) &&
      ["off", "review", "live"].includes(publicResearch),
  );
  return fields;
}
function tag(key, purpose, timestamp, nonce, fields) {
  return createHmac("sha256", key)
    .update(JSON.stringify([version, purpose, timestamp, nonce, fields]))
    .digest("hex");
}
function same(expected, actual) {
  return (
    typeof actual === "string" &&
    /^[a-f0-9]{64}$/.test(actual) &&
    timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(actual, "hex"))
  );
}
const fresh = (timestamp, now) =>
  Math.abs(Math.floor(now / 1000) - Number(timestamp)) <= 60;

export function bindingChallenge(expected, raw, now = Date.now()) {
  const fields = binding(expected),
    key = operatorKey(raw);
  const timestamp = String(Math.floor(now / 1000)),
    nonce = randomBytes(32).toString("hex");
  const request = tag(key, "request", timestamp, nonce, fields);
  const response = tag(key, "response", timestamp, nonce, fields);
  return Object.freeze({
    header: ["v1", timestamp, nonce, request].join("."),
    verify: (proof, at = Date.now()) =>
      fresh(timestamp, at) && same(response, proof),
  });
}

export function hostedProof(header, cfg, env = process.env, now = Date.now()) {
  if (typeof header !== "string" || header.length !== 143) return null;
  const match = /^v1\.([0-9]{10})\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(
    header,
  );
  if (!match || !fresh(match[1], now)) return null;
  try {
    const [, timestamp, nonce, request] = match,
      key = operatorKey(env.CALIBUGAN_BINDING_KEY);
    requireValid(
      !key.equals(cfg.encryption) &&
        ![
          cfg.authKey,
          env.CALIBUGAN_GEMINI_API_KEY,
          cfg.documentGateway?.machinePassword,
        ].includes(env.CALIBUGAN_BINDING_KEY),
    );
    const host = new URL(cfg.origin).hostname;
    if (env.VERCEL_ENV === "preview") requireValid(host === env.VERCEL_URL);
    // Constructor validation only. Never acquire a machine session here.
    if (cfg.documentGateway)
      createDocumentMachineAuth({ ...cfg, ...cfg.documentGateway });
    const fields = binding({
      host,
      environment: env.VERCEL_ENV,
      project: env.VERCEL_PROJECT_ID,
      repository: env.VERCEL_GIT_REPO_ID,
      deployment: env.VERCEL_DEPLOYMENT_ID,
      commit: env.VERCEL_GIT_COMMIT_SHA,
      database: new URL(cfg.authUrl).hostname.split(".")[0],
      matterReview: cfg.matterReview,
      emailReady: cfg.emailReady,
      documentGateway: Boolean(cfg.documentGateway),
      assistance: env.CALIBUGAN_ASSISTANCE === "review",
      publicResearch: env.CALIBUGAN_RESEARCH_GEMINI || "off",
    });
    if (same(tag(key, "request", timestamp, nonce, fields), request))
      return tag(key, "response", timestamp, nonce, fields);
  } catch {
    // Missing, malformed and mismatched bindings all look like a normal GET.
  }
  return null;
}
