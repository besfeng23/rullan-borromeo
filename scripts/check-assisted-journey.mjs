// Two fixed fictional requests through the actual application. No input paths,
// interactive prompts, production identities or customer databases are accepted.
import { randomUUID as uid, createHash } from "node:crypto";
import { runtime } from "./assistance-runtime.mjs";
import { sampleOrder } from "./review-fixture.mjs";
import { analyzeOrder } from "../preview/matter-impact.js";
const cmd = process.argv.slice(2);
const live = cmd.length === 1 && cmd[0] === "--approved-synthetic";
if (!live && cmd.length) throw Error("Unsupported arguments.");
const key = live && process.env.CALIBUGAN_GEMINI_API_KEY;
if (
  live &&
  (!key || process.env.CALIBUGAN_SYNTHETIC_EVALUATION !== "approved")
) {
  console.log(
    JSON.stringify({
      status: "blocked",
      reason: "Approved synthetic transport and Vault binding required",
      requests: 0,
    }),
  );
  process.exit(2);
}
const f = await runtime(
  live
    ? (...args) => {
        result.requests++;
        return globalThis.fetch(...args);
      }
    : async () => {
        throw Error("Preview cannot disclose material");
      },
  { CALIBUGAN_GEMINI_API_KEY: key || "" },
);
const result = {
  mode: live ? "synthetic with live provider" : "local preview only",
  requests: 0,
  validated: 0,
  inputs: [],
};
async function inspect(payload) {
  const view = await f.preview(payload);
  result.inputs.push({
    purpose: payload.purpose,
    digest: view.digest,
    model: view.model,
  });
  if (!live) return;
  // Only the digests of these hard-coded synthetic examples are eligible in
  // this process. The application service validates its own receipt and budget.
  f.env.CALIBUGAN_ASSISTANCE_DIGESTS = view.digest;
  const checked = await f.preview(payload);
  const response = await f.call("assist", f.authorize(payload, checked));
  result.validated++;
  result.inputs.at(-1).usage = response.usage;
  return response;
}
try {
  const { caseId, scope, owner } = f,
    fileId = uid(),
    entry = uid();
  const passage =
    "The photocopy of the deed is insufficient. Counsel shall lodge the original signed instrument for inspection.";
  const bytes = sampleOrder(passage);
  await f.as(
    owner,
    "SELECT public.calibugan_portal_office_action($1,'entry.add',$2)",
    [
      scope,
      {
        caseId,
        id: entry,
        kind: "draft",
        title: "Exhibit inventory",
        body: "Tender the reproduction of the conveyance in lieu of bringing the executed deed.",
      },
    ],
  );
  await f.as(
    owner,
    "SELECT public.calibugan_portal_resource_action($1,'file.add',$2)",
    [
      scope,
      {
        caseId,
        id: fileId,
        name: "Direction.pdf",
        mime: "application/pdf",
        base64: bytes.toString("base64"),
      },
    ],
  );
  const packet = await f.scan(fileId, bytes);
  const p = {
    purpose: "analysis",
    frame: packet.frame,
    fileId,
    fileHash: createHash("sha256").update(bytes).digest("hex"),
    caseId,
    passage,
    locator: "Page 1, first direction",
  };
  const expected = [entry, f.taskId];
  const score = (rows) => ({
    expected: expected.length,
    missed: expected.filter((id) => !rows.some((r) => r.id === id)).length,
    unnecessary: new Set(
      rows.filter((r) => !expected.includes(r.id)).map((r) => r.id),
    ).size,
  });
  const baseline = analyzeOrder({ ...packet, text: passage }).impacts;
  result.baseline = score(baseline);
  const generated = await inspect(p);
  if (generated) {
    result.model = score(generated.result.effects);
    result.combined = score([...baseline, ...generated.result.effects]);
    result.abstained = !generated.result.effects.length;
  }
  // Pre-written fictional counsel decision. Never automatically adopt an answer.
  const changeId = uid();
  const summary = "The original signed instrument is requested for inspection.";
  await f.call("propose", {
    ...p,
    requestId: changeId,
    confirmed: true,
    summary,
  });
  await f.call("decide", {
    caseId,
    changeId,
    version: 1,
    decision: "approve",
    summary,
    reason: "Synthetic expected decision.",
    task: "Locate the original for inspection.",
    assignee: owner,
    confirmed: true,
    requestId: uid(),
  });
  const draft = await inspect({
    caseId,
    frame: (await f.detail()).frame,
    sources: ["order:" + changeId],
    claims: [],
    workId: f.taskId,
    style: "detailed",
    draftType: "instruction",
    purpose: "draft",
  });
  if (draft) result.draftPoints = draft.result.evidence.length;
  result.status = live
    ? "provider validation complete"
    : "no provider attempted";
} catch (e) {
  result.status = "incomplete";
  result.failureStatus = Number.isInteger(e?.status) ? e.status : 503;
  process.exitCode = 1;
} finally {
  await f.pg.close();
  console.log(JSON.stringify(result));
}
