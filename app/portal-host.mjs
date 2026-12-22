// The Rullan-Borromeo production hostname is the sole static fallback.
// Vercel deployment metadata supplies exact preview and branch hostnames.
const currentProductionHosts = ["rullan-borromeo.vercel.app"];

function hostname(value) {
  if (typeof value !== "string" || value.length > 253)
    throw new Error("Invalid portal hostname configuration.");
  const host = value.toLowerCase();
  if (
    !host.includes(".") ||
    !host.split(".").every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    )
  )
    throw new Error("Invalid portal hostname configuration.");
  return host;
}

export function portalHosts(env = process.env) {
  const optional = (...names) => names
    .filter((name) => env[name] !== undefined && env[name] !== "")
    .map((name) => hostname(env[name]));

  if (env.VERCEL_ENV === "preview") {
    // VERCEL_PROJECT_PRODUCTION_URL also exists in previews; it must not
    // authorize a production host to serve a different preview deployment.
    if (!env.VERCEL_URL) throw new Error("An exact preview hostname is required.");
    return [...new Set(optional("VERCEL_URL", "VERCEL_BRANCH_URL"))];
  }

  const primary = env.RULLAN_BORROMEO_PORTAL_HOST || env.VERCEL_PROJECT_PRODUCTION_URL;
  return [...new Set([
    ...(primary ? [hostname(primary)] : currentProductionHosts),
    ...optional("VERCEL_URL", "VERCEL_BRANCH_URL"),
  ])];
}
