import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyMailConfig,
  inspectEmail,
} from "../scripts/check-email-readiness.mjs";

const origin = "https://calibugan.vercel.app";
const cfg = {
  external_email_enabled: true,
  disable_signup: false,
  mailer_autoconfirm: false,
  site_url: origin,
  uri_allow_list: origin + "/portal.html",
  mailer_templates_confirmation_content: "{{ .ConfirmationURL }}",
  mailer_templates_magic_link_content: "{{.ConfirmationURL}}",
  mailer_templates_recovery_content: "SENSITIVE {{ .ConfirmationURL }}",
  mfa_totp_enroll_enabled: true,
  mfa_totp_verify_enabled: true,
  smtp_host: "smtp.example.test",
  smtp_user: "SENSITIVE",
  smtp_port: "587",
  smtp_admin_email: "synthetic@example.test",
  smtp_pass: "SENSITIVE",
  hook_send_email_enabled: false,
  rate_limit_email_sent: 25,
  security_captcha_enabled: false,
  external_email_magic_link_disabled: false,
};
const json = (obj) =>
  Response.json(obj, { headers: { "cache-control": "no-store, private" } });
function fixture({ enabled = false, config = cfg, error = false } = {}) {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, ...options });
    if (error) throw Error("SENSITIVE");
    if (url.startsWith("https://api.supabase.com/")) return json(config);
    if (options.method === "GET")
      return json({ status: "ready", anonymousAccess: "denied" });
    return json({ state: "idle", flow: null, email: "", emailReady: enabled });
  };
  return { request, calls };
}

test("readiness inspects anonymous admission and email status without initiating verification or sending credentials", async () => {
  const f = fixture();
  const status = await inspectEmail({ request: f.request, token: "SENSITIVE" });
  assert.deepEqual(status, {
    portal: "disabled",
    provider: "not_checked",
    delivery: "unproven",
    journey: "unproven",
  });
  assert.deepEqual(
    f.calls.map((c) => [c.url, c.method, c.body]),
    [
      [origin + "/api/client-portal", "GET", undefined],
      [origin + "/api/client-portal", "POST", '{"op":"auth.flow"}'],
    ],
  );
  assert.ok(
    f.calls.every(
      (c) =>
        c.redirect === "error" &&
        !c.headers?.Authorization &&
        c.cache === "no-store",
    ),
  );
});

test("management read is explicit, scoped to the fixed project and never reveals settings or claims delivery", async () => {
  const f = fixture({ enabled: true });
  const status = await inspectEmail({
    request: f.request,
    provider: true,
    token: "SENSITIVE",
  });
  assert.equal(status.portal, "enabled");
  assert.equal(status.provider.configurationCandidate, true);
  assert.equal(status.delivery, "unproven");
  assert.equal(status.journey, "unproven");
  assert.doesNotMatch(JSON.stringify(status), /SENSITIVE|@|example\.test/);
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[2].method, "GET");
  assert.equal(
    f.calls[2].url,
    "https://api.supabase.com/v1/projects/upvrrdllwmcrpugwwibi/config/auth",
  );
  assert.equal(f.calls[2].headers.Authorization, "Bearer SENSITIVE");
  assert.ok(f.calls.every((c) => c.redirect === "error"));
});

test("built-in sender, ambiguous configuration, unsupported challenges and unverifiable links fail preflight", async () => {
  for (const issue of [
    { smtp_host: null },
    { smtp_port: "0" },
    { smtp_user: "" },
    { smtp_admin_email: null },
    { hook_send_email_enabled: true },
    { rate_limit_email_sent: 0 },
    { security_captcha_enabled: true },
    { mailer_templates_confirmation_content: "{{ .Token }}" },
    { uri_allow_list: origin + "/**" },
    { uri_allow_list: origin + "/portal.html.evil" },
    { disable_signup: true },
    { mailer_autoconfirm: true },
    { mfa_totp_verify_enabled: false },
    { mfa_totp_enroll_enabled: false },
    { external_email_magic_link_disabled: true },
  ])
    assert.equal(
      classifyMailConfig({ ...cfg, ...issue }).configurationCandidate,
      false,
    );
  assert.equal(classifyMailConfig(null).configurationCandidate, false);
  const f = fixture({ error: true });
  const status = await inspectEmail({
    request: f.request,
    provider: true,
    token: "SENSITIVE",
  });
  assert.equal(status.provider, "unavailable");
  assert.equal(status.portal, "unavailable");
  assert.doesNotMatch(JSON.stringify(status), /SENSITIVE/);
  const closed = await inspectEmail({
    request: async () => Response.json({ state: "idle" }),
    provider: true,
  });
  assert.equal(closed.provider, "unavailable");
  assert.equal(closed.portal, "unavailable");
});
