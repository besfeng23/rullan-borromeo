import assert from "node:assert/strict";
import test from "node:test";
import { extraReadScopes, extraReadViews } from "../app/google-workspace-extra.mjs";
const view = (scopes) => async (scope, key, read) => [key, scopes.includes(scope)
  ? { status: "ready", items: await read() } : { status: "permission_missing", items: [] }];
test("optional reads default off and denied scopes never fetch", async () => {
  const noFetch = () => { throw new Error("Unexpected provider call"); };
  assert.deepEqual(extraReadScopes({}), []);
  const off = Object.fromEntries(await Promise.all(extraReadViews({}, view([]), noFetch)));
  assert.equal(off.contacts.status, "not_enabled");
  assert.equal(off.tasks.status, "not_enabled");
  const on = { contacts: true, tasks: true };
  assert.deepEqual(extraReadScopes(on), ["https://www.googleapis.com/auth/contacts.readonly", "https://www.googleapis.com/auth/tasks.readonly"]);
  const denied = Object.fromEntries(await Promise.all(extraReadViews(on, view([]), noFetch)));
  assert.equal(denied.contacts.status, "permission_missing");
  assert.equal(denied.tasks.status, "permission_missing");
});
test("optional reads project limited fields, filter unsafe list IDs and completed tasks", async () => {
  const urls = [];
  const get = async (url, params) => {
    urls.push(url);
    if (url.includes("people.googleapis.com")) {
      assert.equal(params.get("personFields"), "names,emailAddresses");
      return { connections: [{ names: [{ displayName: "Fictional contact" }], emailAddresses: [{ value: "contact@example.test" }], phoneNumbers: [{ value: "private-phone" }], biographies: [{ value: "private-note" }] }] };
    }
    if (url.endsWith("users/@me/lists")) return { items: [{ id: "safe_list", title: "Practice tasks" }, { id: "../../other", title: "Bad" }] };
    assert.equal(url, "https://tasks.googleapis.com/tasks/v1/lists/safe_list/tasks");
    assert.equal(params.get("showCompleted"), "false");
    assert.doesNotMatch(params.get("fields"), /notes/);
    return { items: [{ title: "Open", due: "2026-12-09T00:00:00.000Z", status: "needsAction", notes: "private-note" },
      { title: "Completed", status: "completed" }, { title: "Hidden", hidden: true, status: "needsAction" }] };
  };
  const result = Object.fromEntries(await Promise.all(extraReadViews({ contacts: true, tasks: true }, view(["contacts.readonly", "tasks.readonly"]), get)));
  assert.equal(result.contacts.items[0].email, "contact@example.test");
  assert.deepEqual(result.tasks.items.map(t => [t.title, t.date]), [["Open", "2026-12-09"]]);
  assert.equal(urls.length, 3);
  assert.doesNotMatch(JSON.stringify(result), /private-note|private-phone|Completed|Hidden/);
});
