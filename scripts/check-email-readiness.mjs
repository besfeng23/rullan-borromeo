// This is an operator-only, read-only diagnostic. It never asks Auth to send
// mail, changes settings, or returns provider fields, headers or errors.
import {
  domainReceipt,
  senderChecks,
  readDomainReceipt,
} from "./email-sender-profile.mjs";
const origin = "https://calibugan.vercel.app";
const management =
  "https://api.supabase.com/v1/projects/upvrrdllwmcrpugwwibi/config/auth";
const portal = origin + "/api/client-portal";
const present = (x) => typeof x === "string" && x.trim().length > 0;

export function classifyMailConfig(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  const callback = origin + "/portal.html";
  const allow =
    typeof c.uri_allow_list === "string"
      ? c.uri_allow_list.split(",").map((x) => x.trim())
      : [];
  const hasLink = (key) =>
    /\{\{\s*\.ConfirmationURL\s*\}\}/.test(
      c["mailer_templates_" + key + "_content"] || "",
    );
  const senderFields =
    present(c.smtp_host) &&
    present(c.smtp_user) &&
    /^\d{1,5}$/.test(c.smtp_port) &&
    +c.smtp_port >= 1 &&
    +c.smtp_port <= 65535 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.smtp_admin_email || "");
  const checks = {
    emailProviderEnabled: c.external_email_enabled === true,
    signupEnabled: c.disable_signup === false,
    emailMustBeConfirmed: c.mailer_autoconfirm === false,
    siteMatches: [origin, origin + "/"].includes(c.site_url),
    exactCallbackPresent: allow.includes(callback),
    confirmationLink: hasLink("confirmation"),
    magicLink: hasLink("magic_link"),
    recoveryLink: hasLink("recovery"),
    totpEnrollment: c.mfa_totp_enroll_enabled === true,
    totpVerification: c.mfa_totp_verify_enabled === true,
    customSmtpFieldsPresent: senderFields,
    smtpNotOverriddenByHook: c.hook_send_email_enabled === false,
    emailCapacityConfigured:
      Number.isSafeInteger(c.rate_limit_email_sent) &&
      c.rate_limit_email_sent > 0,
    portalSupportsChallenge: c.security_captcha_enabled === false,
    portalSupportsMagicLinks: c.external_email_magic_link_disabled === false,
  };
  return {
    checks,
    flagsForReview: {
      secureEmailChange: c.mailer_secure_email_change_enabled === true,
      currentPasswordRequired:
        c.security_update_password_require_current_password !== false,
      recentAuthenticationRequired:
        c.security_update_password_require_reauthentication !== false,
      sendEmailHook: c.hook_send_email_enabled === true,
    },
    configurationCandidate: Object.values(checks).every(Boolean),
  };
}

async function readJson(request, url, options) {
  const response = await request(url, {
    ...options,
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  });
  if (
    response.status !== 200 ||
    !/^application\/json\b/i.test(response.headers.get("content-type") || "")
  )
    throw Error();
  if (
    url === portal &&
    !/\bno-store\b/i.test(response.headers.get("cache-control") || "")
  )
    throw Error();
  return response.json();
}

export async function inspectEmail({
  provider = false,
  token,
  request = fetch,
  sender,
} = {}) {
  const output = {
    portal: "unavailable",
    provider: "not_checked",
    delivery: "unproven",
    journey: "unproven",
  };
  let dns;
  if (sender !== undefined) {
    output.sender = "unavailable";
    output.provider = "unavailable";
    if (!provider) return output;
    try {
      dns = domainReceipt(sender.receipt, sender.approved);
    } catch {
      return output;
    }
    output.sender = dns;
  }
  try {
    const health = await readJson(request, portal, { method: "GET" });
    const flow = await readJson(request, portal, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: '{"op":"auth.flow"}',
    });
    if (
      health.status === "ready" &&
      health.anonymousAccess === "denied" &&
      flow.state === "idle" &&
      flow.flow === null &&
      flow.email === "" &&
      typeof flow.emailReady === "boolean"
    )
      output.portal = flow.emailReady ? "enabled" : "disabled";
  } catch {
    /* Diagnostics are deliberately fixed strings, including on transport failures. */
  }
  if (provider) {
    output.provider = "unavailable";
    if (present(token) && !/\s/.test(token)) {
      try {
        const config = await readJson(request, management, {
          method: "GET",
          headers: { Authorization: "Bearer " + token },
        });
        const status = classifyMailConfig(config);
        if (dns) {
          Object.assign(
            status.checks,
            senderChecks(config, sender.approved, dns),
          );
          status.configurationCandidate = Object.values(status.checks).every(
            Boolean,
          );
        }
        output.provider = status;
      } catch {
        /* Never print an endpoint error, raw configuration or token. */
      }
    }
  }
  return output;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (
    args.length > 1 ||
    (args.length === 1 && !["--provider", "--sender"].includes(args[0]))
  ) {
    console.error(
      "Usage: node scripts/check-email-readiness.mjs [--provider | --sender]",
    );
    process.exitCode = 64;
  } else {
    const provider = args[0] === "--provider" || args[0] === "--sender";
    const sender =
      args[0] === "--sender"
        ? {
            approved: {
              from: process.env.CALIBUGAN_SMTP_FROM,
              name: process.env.CALIBUGAN_SMTP_SENDER_NAME,
              id: process.env.CALIBUGAN_SMTP_DOMAIN_ID,
            },
            receipt: await readDomainReceipt(process.stdin).catch(() => null),
          }
        : undefined;
    const result = await inspectEmail({
      provider,
      sender,
      token: provider ? process.env.SUPABASE_ACCESS_TOKEN : undefined,
    });
    console.log(JSON.stringify(result, null, 2));
    // Zero means only that the requested configuration checks could run and
    // agree. No result from this script is an activation or delivery receipt.
    process.exitCode =
      result.portal === "unavailable" || result.provider === "unavailable"
        ? 2
        : result.portal === "disabled" ||
            (provider && !result.provider.configurationCandidate)
          ? 1
          : 0;
  }
}
