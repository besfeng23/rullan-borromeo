// Only the disposable two-order exercise uses this check. A generic proxy
// denial, an invalid bearer or an expired session is inconclusive.
export async function verifyLogout({ read, logout, ownerId }) {
  try {
    const before = await read();
    const matter = await before.json();
    if (
      before.status !== 200 ||
      !ownerId ||
      matter.ownerId !== ownerId ||
      !Array.isArray(matter.changes) ||
      matter.changes.length !== 2
    )
      throw Error();

    const result = await logout();
    if (result.state !== "signed_out" || result.remoteRevocation !== undefined)
      throw Error();

    const after = await read();
    const denial = await after.json();
    if (
      after.status !== 403 ||
      denial.code !== "42501" ||
      denial.message !== "Unauthorized"
    )
      throw Error();
  } catch {
    // Never echo a token, response body or provider error.
    throw Error("Unable to verify isolated session revocation.");
  }
}
