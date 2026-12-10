import test from "node:test";
import assert from "node:assert/strict";
import { verifyLogout } from "../scripts/isolated/revocation.mjs";

const ownerId = "fictional-owner";
const matter = () => Response.json({ ownerId, changes: [{}, {}] });
const denied = () =>
  Response.json({ code: "42501", message: "Unauthorized" }, { status: 403 });
const signedOut = async () => ({ state: "signed_out" });

test("the same isolated read succeeds before logout and fails at the session predicate after it", async () => {
  const events = [];
  await verifyLogout({
    ownerId,
    read: async () => {
      events.push("read");
      return events.length === 1 ? matter() : denied();
    },
    logout: async () => {
      events.push("logout");
      return signedOut();
    },
  });
  assert.deepEqual(events, ["read", "logout", "read"]);
});

test("no logout proof from an already rejected bearer or the wrong matter", async () => {
  let calls = 0;
  for (const before of [
    denied(),
    Response.json({ ownerId: "another", changes: [{}, {}] }),
    Response.json({ ownerId, changes: [] }),
  ]) {
    await assert.rejects(verifyLogout({
      ownerId,
      read: async () => before,
      logout: async () => { calls++; return signedOut(); },
    }));
  }
  assert.equal(calls, 0);
});

test("generic denials, expired JWTs, stale access and unconfirmed logout cannot pass", async () => {
  for (const after of [
    matter(),
    new Response("provider response", { status: 403 }),
    Response.json({ code: "PGRST303", message: "expired" }, { status: 401 }),
    Response.json({ code: "42501", message: "permission denied for function" }, { status: 403 }),
    Response.json({ code: "42501", message: "Unauthorized" }, { status: 401 }),
    Response.json({ code: "other", message: "Unauthorized" }, { status: 403 }),
  ]) {
    const reads = [matter(), after];
    await assert.rejects(
      verifyLogout({ ownerId, read: async () => reads.shift(), logout: signedOut }),
      { message: "Unable to verify isolated session revocation." },
    );
  }
  for (const logout of [
    async () => ({ state: "signed_out", remoteRevocation: "unconfirmed" }),
    async () => { throw Error("private provider failure"); },
  ]) {
    const reads = [matter(), denied()];
    await assert.rejects(
      verifyLogout({ ownerId, read: async () => reads.shift(), logout }),
      { message: "Unable to verify isolated session revocation." },
    );
    assert.equal(reads.length, 1);
  }
});
