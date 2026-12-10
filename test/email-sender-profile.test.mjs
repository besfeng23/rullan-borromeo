import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  domainReceipt,
  readDomainReceipt,
} from "../scripts/email-sender-profile.mjs";
import { inspectEmail } from "../scripts/check-email-readiness.mjs";

const approved = {
  id: "00000000-0000-4000-8000-000000000012",
  name: "Fictional firm",
  from: "access@auth.fictional.example",
};
const receipt = () => ({
  observedAt: new Date().toISOString(),
  domain: {
    object: "domain",
    name: "auth.fictional.example",
    id: approved.id,
    status: "verified",
    capabilities: { sending: "enabled" },
    open_tracking: false,
    click_tracking: false,
    records: [
      ["SPF", "TXT"],
      ["SPF", "MX"],
      ["DKIM", "TXT"],
    ].map(([record, type]) => ({
      record,
      type,
      status: "verified",
      value: "NEVER_PRINT",
    })),
  },
});
const origin = "https://calibugan.vercel.app";
const template =
  '<p><a href="{{ .ConfirmationURL }}">Verify this request</a></p>';
const configured = {
  external_email_enabled: true,
  disable_signup: false,
  mailer_autoconfirm: false,
  site_url: origin,
  uri_allow_list: origin + "/portal.html",
  mailer_templates_confirmation_content: template,
  mailer_templates_magic_link_content: template,
  mailer_templates_recovery_content: template,
  mfa_totp_enroll_enabled: true,
  mfa_totp_verify_enabled: true,
  smtp_host: "smtp.resend.com",
  smtp_port: "465",
  smtp_user: "resend",
  smtp_admin_email: approved.from,
  smtp_sender_name: approved.name,
  smtp_pass: "NEVER_PRINT",
  hook_send_email_enabled: false,
  rate_limit_email_sent: 20,
  security_captcha_enabled: false,
  external_email_magic_link_disabled: false,
};
async function exercise({
  observation = receipt(),
  settings = {},
  enabled = true,
} = {}) {
  const calls = [];
  const result = await inspectEmail({
    provider: true,
    token: "synthetic-operator-only",
    sender: { approved, receipt: observation },
    request: async (url, options) => {
      calls.push([url, options]);
      const payload =
        options.method === "POST"
          ? { state: "idle", flow: null, email: "", emailReady: enabled }
          : url.startsWith(origin + "/")
            ? { status: "ready", anonymousAccess: "denied" }
            : { ...configured, ...settings };
      return Response.json(payload, {
        headers: { "Cache-Control": "private, no-store" },
      });
    },
  });
  assert.equal(result.delivery, "unproven");
  assert.equal(result.journey, "unproven");
  assert.doesNotMatch(
    JSON.stringify(result),
    /fictional|example|NEVER_PRINT|synthetic-operator-only|smtp\.resend|00000000/i,
  );
  return { result, calls };
}
test("optional sender inspection checks the approved identity without sending, mutating or claiming delivery", async () => {
  const { result, calls } = await exercise({ enabled: false });
  assert.equal(result.provider.configurationCandidate, true);
  assert.equal(result.portal, "disabled");
  assert.equal(calls.length, 3);
  for (const [url, opts] of calls) {
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.redirect, "error");
    if (url.startsWith(origin + "/")) {
      assert.equal(opts.headers?.Authorization, undefined);
      if (opts.method === "POST") assert.equal(opts.body, '{"op":"auth.flow"}');
      else assert.equal(opts.method, "GET");
    } else {
      assert.equal(
        url,
        "https://api.supabase.com/v1/projects/upvrrdllwmcrpugwwibi/config/auth",
      );
      assert.equal(opts.method, "GET");
      assert.equal(
        opts.headers.Authorization,
        "Bearer synthetic-operator-only",
      );
    }
  }
});
test("mismatched sender, rewritten links, unverified records and tracking prevent a candidate result", async () => {
  for (const settings of [
    { smtp_host: "fake.example" },
    { smtp_port: "587" },
    { smtp_user: "other" },
    { smtp_sender_name: "Other" },
    { smtp_admin_email: "other@auth.fictional.example" },
    {
      mailer_templates_magic_link_content:
        '<a href="https://redirect.example/{{ .ConfirmationURL }}">Go</a>',
    },
    { mailer_templates_confirmation_content: "<!-- " + template + " -->" },
    {
      mailer_templates_recovery_content: template.replace("href", "data-href"),
    },
    {
      mailer_templates_recovery_content:
        template +
        '<img src="https://tracker.example/?ref={{ .ConfirmationURL }}">',
    },
    { mailer_autoconfirm: true },
    { mfa_totp_verify_enabled: false },
    { hook_send_email_enabled: true },
  ]) {
    const { result } = await exercise({ settings });
    assert.equal(result.provider.configurationCandidate, false);
  }
  for (const edit of [
    (d) => (d.name = "auth.fictional.example.other"),
    (d) => (d.status = "pending"),
    (d) => (d.capabilities.sending = "disabled"),
    (d) => (d.click_tracking = true),
    (d) => delete d.open_tracking,
    (d) => d.records.pop(),
    (d) => (d.records[1].status = "failed"),
    (d) => d.records.push({ ...d.records[0], status: "pending" }),
  ]) {
    const observation = receipt();
    edit(observation.domain);
    const { result } = await exercise({ observation });
    assert.equal(result.provider.configurationCandidate, false);
  }
});
test("wrong sender receipts are refused before using a management credential", async () => {
  for (const edit of [
    (r) => (r.domain.id = "11111111-1111-4111-8111-111111111111"),
    (r) => (r.observedAt = "2025-01-01T00:00:00Z"),
    (r) => (r.observedAt = new Date(Date.now() + 60000).toISOString()),
    (r) => (r.observedAt = "today"),
    (r) => (r.domain.records = null),
  ]) {
    const observation = receipt();
    edit(observation);
    const { result, calls } = await exercise({ observation });
    assert.equal(result.sender, "unavailable");
    assert.equal(calls.length, 0);
  }
  assert.throws(() =>
    domainReceipt(receipt(), {
      ...approved,
      from: "x@auth.fictional.example\nBcc:another@domain.example",
    }),
  );
  const sample = receipt();
  assert.deepEqual(
    await readDomainReceipt(Readable.from([JSON.stringify(sample)])),
    sample,
  );
  await assert.rejects(
    readDomainReceipt(Readable.from([" ".repeat(65537)])),
    /too large/,
  );
});
