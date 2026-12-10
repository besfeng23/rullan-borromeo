// Offline comparison only. The input is an authorised Resend GET /domains/:id
// observation, never a sending key. No provider object may appear in output.
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const address =
  /^[a-z0-9][a-z0-9._+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const record = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

export function domainReceipt(input, approved, now = Date.now()) {
  const observed =
    typeof input?.observedAt === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(
      input.observedAt,
    )
      ? Date.parse(input.observedAt)
      : NaN;
  const d = input?.domain;
  if (
    !record(d) ||
    !record(approved) ||
    !Number.isFinite(observed) ||
    !Number.isFinite(now) ||
    observed > now ||
    now - observed > 600000 ||
    d.object !== "domain" ||
    typeof d.id !== "string" ||
    !uuid.test(d.id) ||
    d.id !== approved.id ||
    typeof d.name !== "string" ||
    typeof approved.from !== "string" ||
    !address.test(approved.from) ||
    approved.from.includes("..") ||
    typeof approved.name !== "string" ||
    !approved.name.trim() ||
    approved.name.trim() !== approved.name ||
    approved.name.length > 100 ||
    /[\x00-\x1f\x7f]/.test(approved.name) ||
    !Array.isArray(d.records) ||
    !d.records.every(record)
  )
    throw Error("Invalid sender observation.");
  const rr = (kind, type) =>
    d.records.filter((r) => r.record === kind && r.type === type);
  const verified = (kind, type) => {
    const set = rr(kind, type);
    return set.length > 0 && set.every((r) => r.status === "verified");
  };
  const fromDomain = approved.from
    .slice(approved.from.indexOf("@") + 1)
    .toLowerCase();
  return {
    domainMatches: d.name.toLowerCase() === fromDomain,
    domainVerified: d.status === "verified",
    sendingEnabled: d.capabilities?.sending === "enabled",
    dkimVerified: verified("DKIM", "TXT"),
    spfVerified: verified("SPF", "TXT"),
    returnPathVerified: verified("SPF", "MX"),
    noMessageTracking: d.click_tracking === false && d.open_tracking === false,
  };
}

// Strict, provider-specific checks are additional to general Supabase checks.
// A visible placeholder inside a tracking or other outer URL is insufficient.
export function senderChecks(config, approved, dns) {
  const nativeLink = (key) => {
    const body = config["mailer_templates_" + key + "_content"];
    if (typeof body !== "string") return false;
    const token = /\{\{\s*\.ConfirmationURL\s*\}\}/g;
    const occurrences = body.match(token)?.length || 0;
    const unwrapped = body
      .replace(/<!--[^]*?-->/g, "")
      .replace(/<(?:script|style)\b[^>]*>[^]*?<\/(?:script|style)>/gi, "");
    const plain = unwrapped.trim().match(/^\{\{\s*\.ConfirmationURL\s*\}\}$/);
    const anchors = [
      ...unwrapped.matchAll(
        /<a\s+href\s*=\s*(["'])\{\{\s*\.ConfirmationURL\s*\}\}\1\s*>/gi,
      ),
    ];
    return (
      occurrences > 0 &&
      ((Boolean(plain) && occurrences === 1) || anchors.length === occurrences)
    );
  };
  return {
    ...dns,
    smtpProfileMatches:
      config.smtp_host === "smtp.resend.com" &&
      [465, "465"].includes(config.smtp_port) &&
      config.smtp_user === "resend",
    fromMatches:
      config.smtp_admin_email === approved.from &&
      config.smtp_sender_name === approved.name,
    nativeVerificationLinks: ["confirmation", "magic_link", "recovery"].every(
      nativeLink,
    ),
  };
}

// Small metadata envelope only. Never echo the text or any exception.
export async function readDomainReceipt(input) {
  if (input.isTTY) throw Error("Missing sender observation.");
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    const b = Buffer.from(chunk);
    if ((size += b.length) > 65536)
      throw Error("Sender observation is too large.");
    chunks.push(b);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
