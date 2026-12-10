// The production portal service and SQL run unchanged. Only the identity,
// storage HTTP and scanner verdict are synthetic. Supply transport explicitly.
import { randomUUID, randomBytes } from "node:crypto";
import { createPortalService } from "../app/portal-service.mjs";
import { createAssistanceFixture } from "./assistance-fixture.mjs";

export async function runtime(sendModel, overrides = {}) {
  if (typeof sendModel !== "function")
    throw Error("Supply an explicit transport");
  const f = await createAssistanceFixture();
  const cfg = {
    origin: "https://test.invalid",
    authUrl: "https://synthetic.invalid",
    authKey: "fixture",
    matterReview: true,
  };
  const env = {
    CALIBUGAN_ASSISTANCE: "review",
    CALIBUGAN_ASSISTANCE_RECEIPT_KEY: randomBytes(32).toString("hex"),
    ...overrides,
  };
  const session = {
    actor: f.owner,
    sessionId: f.sessionIds.get(f.owner),
    expiresAt: Date.now() + 3600000,
    aal: "aal2",
    factors: [{ id: randomUUID(), factor_type: "totp", status: "verified" }],
  };
  const auth = {
    identify: async () => ({
      ...structuredClone(session),
      access: session.actor,
      email: "fixture@example.test",
    }),
  };
  const provider = async (url, options) => {
    const name = url.slice((cfg.authUrl + "/rest/v1/rpc/").length);
    const args = JSON.parse(options.body),
      keys = Object.keys(args);
    if (
      !/^calibugan_portal_[a-z_]+$/.test(name) ||
      keys.some((k) => !/^[a-z_]+$/.test(k))
    )
      throw Error("Unexpected fixture RPC");
    try {
      const argsSQL = keys
        .map((k, i) => '"' + k + '" => $' + (i + 1))
        .join(",");
      const data = await f.as(
        options.headers.Authorization.slice(7),
        "SELECT public." + name + "(" + argsSQL + ")",
        Object.values(args),
      );
      return { ok: true, data };
    } catch (e) {
      if (!["42501", "23505", "40001", "22023"].includes(e.code)) throw e;
      return {
        ok: false,
        status: e.code === "42501" ? 403 : 400,
        data: { code: e.code },
      };
    }
  };
  const { api } = createPortalService(cfg, {
    auth,
    provider,
    sendModel,
    assistanceEnv: env,
  });
  const call = async (
    action,
    payload,
    { scope = f.scope, signal, op = "office.review" } = {},
  ) =>
    (
      await api(new Request(cfg.origin, { method: "POST", signal }), {
        op,
        scope,
        action,
        payload,
      })
    ).result;
  const detail = () => call("detail", { caseId: f.caseId });
  const analysis = async () => ({
    caseId: f.caseId,
    fileId: f.fileId,
    fileHash: f.fileHash,
    passage: f.passage,
    locator: "Page 1",
    frame: (await detail()).frame,
    purpose: "analysis",
  });
  const preview = (p) => call("assist", { ...p, preview: true });
  const authorize = (p, view) => ({
    ...p,
    digest: view.digest,
    previewReceipt: view.previewReceipt,
    confirmed: true,
    requestId: randomUUID(),
    preview: false,
  });
  return { ...f, api, call, detail, analysis, preview, authorize, env, session };
}
