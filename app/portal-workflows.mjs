import { choice, requireThat, uuid, value } from "./common.mjs";

export async function matterWorkflow(body, rpc) {
  const action = choice(body.action, ["read", "define", "pin"]);
  const input = body.payload;
  requireThat(input && typeof input === "object" && !Array.isArray(input), 400, "Choose a matter.");
  const target = uuid(input.caseId);
  let payload = {};
  if (action !== "read") {
    requireThat(input.confirmed === true, 400, "Confirm this workflow decision.");
    payload = { id: uuid(input.id), previous: input.previous ? uuid(input.previous) : null, confirmed: true };
    if (action === "pin") {
      requireThat(Object.hasOwn(input, "previous"), 400, "Refresh the current workflow.");
      payload.version = uuid(input.version);
      payload.reason = value(input.reason, 1000);
    } else {
      payload.title = value(input.title, 100);
      requireThat(Array.isArray(input.steps) && input.steps.length >= 1 && input.steps.length <= 30, 400, "Provide between one and thirty steps.");
      payload.steps = input.steps.map(label => value(label, 160));
    }
  }
  return rpc("workflow", { s: body.scope, target, action, payload });
}
