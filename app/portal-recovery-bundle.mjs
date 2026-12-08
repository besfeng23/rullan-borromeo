import { Problem, requireThat, uuid } from "./common.mjs";

export const RECOVERY_OPERATION = "office.export";
export function recoveryError(code) {
  if (code === "PRB01") return new Problem(413, "This matter is too large for a complete recovery copy. No partial copy was created.");
  if (code === "PRB02") return new Problem(413, "This matter has more than 100 MiB of original documents. No partial copy was created.");
  return null;
}

// The authenticated service supplies membership and the current user's RPC.
// Request-supplied roles, owner IDs, permissions and passphrases are not forwarded.
export async function recoveryExport(body, { membership, rpc }) {
  requireThat(["live", "review"].includes(body.scope) && membership?.scope === body.scope,
    403, "This account has no access to this practice.");
  requireThat((membership.scope === "live" && membership.role === "attorney") ||
    (membership.scope === "review" && membership.role === "review_operator"),
    403, "Only the matter's attorney can create a recovery copy.");
  const target = uuid(body.id);
  const result = await rpc("export_matter", { s: membership.scope, target });
  requireThat(result?.schemaVersion === 1 && result.kind === "calibugan-matter-recovery" &&
    result.scope === membership.scope && result.case?.id === target &&
    result.case.owner_id === result.ownerId,
    503, "The complete recovery copy could not be prepared. Please try again.");
  requireThat(Buffer.byteLength(JSON.stringify(result)) <= 2097152,
    413, "This matter is too large for a complete recovery copy. No partial copy was created.");
  return result;
}

