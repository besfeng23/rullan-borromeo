import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prepareDraft } from "../app/assisted-draft.mjs";
import { showDisclosure } from "../preview/portal-revisions.js";

const caseId = randomUUID(),
  ownerId = randomUUID(),
  change = randomUUID(),
  file = randomUUID(),
  workId = randomUUID(),
  frame = "d".repeat(64);
const masked = "Private identifier that must stay local";
const direction =
  "The hearing is reset to 2 March unless the parties agree on an earlier date.";
const excerpt = "The hearing remains listed in the brief for 11 February.";
const id = "order:" + change;
function fixture() {
  const items = [
    {
      id,
      kind: "order",
      body: direction,
      title: masked,
      locator: "Page 3, paragraph 4",
    },
    {
      id: randomUUID(),
      kind: "template",
      body: masked,
      title: "Court attendance",
      locator: "Approval 4",
    },
    {
      id: randomUUID(),
      kind: "matter",
      body: "An updated notice of hearing is still being prepared.",
      title: masked,
      locator: "Exhibit 2",
    },
  ];
  const decision = {
    id: change,
    case_id: caseId,
    owner_id: ownerId,
    status: "corrected",
    file_id: file,
    file_hash: "a".repeat(64),
    passage: direction,
    locator: items[0].locator,
  };
  const detail = {
    cases: [{ id: caseId, stage: "engaged", summary: excerpt, title: masked }],
    work: [
      {
        id: workId,
        case_id: caseId,
        label: "Check the hearing notice before the conference.",
        state: "open",
        source: masked,
      },
      { id: randomUUID(), case_id: caseId, label: masked, state: "open" },
    ],
    entries: [{ title: masked, body: masked }],
  };
  const packet = {
    frame,
    ownerId,
    detail,
    changes: [decision],
    fileHashes: { [file]: decision.file_hash },
    incomplete: false,
  };
  const payload = {
    caseId,
    frame,
    purpose: "draft",
    style: "detailed",
    draftType: "brief",
    sources: items.map((row) => row.id),
    workId,
    claims: [],
    body: masked,
  };
  return { packet, items, payload };
}
function point(fields = {}) {
  return {
    direction,
    record: "B",
    excerpt,
    focus: "setting",
    question: "Should we revise the hearing entry?",
    proposal: "Compare the hearing dates and prepare a revision for counsel.",
    gap: "condition",
    authority: "",
    lawQuote: "",
    ...fields,
  };
}
const status = (code) => (e) => e.status === code;
test("preparation sends only selected passages and work, keeping saved template, filenames and claims local", async () => {
  const ctx = fixture();
  const { materials, system, schema, validate } = await prepareDraft(ctx);
  const disclosure = showDisclosure(materials);
  assert.deepEqual(
    materials.records.map((r) => r.ref),
    ["B", "W", "R3"],
  );
  assert.equal(
    materials.records[1].text,
    ctx.packet.detail.work[0].label + " · open",
  );
  for (const secret of [
    caseId,
    ownerId,
    change,
    file,
    workId,
    masked,
    ctx.items[2].id,
  ]) {
    assert.equal(
      JSON.stringify({ materials, system, schema }).includes(secret),
      false,
    );
    assert.equal(disclosure.includes(secret), false);
  }
  const reply = validate({
    points: [
      point(),
      point({
        record: "R3",
        excerpt: ctx.items[2].body,
        question: "Which hearing notice needs revision?",
        proposal: "Review the hearing notice against the new order.",
      }),
    ],
  });
  assert.equal(reply.evidence.length, 2);
  assert.match(reply.body, /Should we revise the hearing entry/);
  assert.match(reply.body, /Order \[1\]/);
  assert.match(reply.body, /\[3\] —/);
  assert.match(reply.body, /triggering condition/);
  assert.match(reply.body, /No supporting authority/);
  assert.equal(reply.body.includes(masked), false);
});
test("response and internal drafting preserve the selected record and unresolved issues", async () => {
  for (const format of ["response", "instruction"]) {
    const ctx = fixture();
    ctx.payload.draftType = format;
    ctx.payload.style = "concise";
    const { validate } = await prepareDraft(ctx);
    const reply = validate({
      points: [
        point({ record: "W", excerpt: ctx.packet.detail.work[0].label }),
      ],
    });
    assert.match(
      reply.body,
      format === "response"
        ? /Issue to address/
        : /Suggested work for the team/,
    );
    assert.match(reply.body, /Still to check/);
    assert.ok(reply.body.includes(workId));
    assert.match(reply.body, /Recheck the signed order/);
  }
});
test("wrong owner, stale matter, withdrawn order, altered passage, wrong file or work and omitted record fail closed", async () => {
  for (const tamper of [
    (c) => (c.packet.ownerId = randomUUID()),
    (c) => (c.packet.changes[0].case_id = randomUUID()),
    (c) => (c.packet.detail.cases[0].id = randomUUID()),
    (c) => (c.packet.frame = "e".repeat(64)),
    (c) => (c.packet.changes[0].status = "pending"),
    (c) => (c.packet.changes[0].superseded_by = randomUUID()),
    (c) => (c.packet.changes[0].locator = "Page 1"),
    (c) => (c.items[0].body = "A different order."),
    (c) => delete c.packet.fileHashes[file],
    (c) => (c.packet.fileHashes[file] = "f".repeat(64)),
    (c) => (c.packet.detail.work[0].case_id = randomUUID()),
    (c) => (c.packet.detail.work[0].state = "closed"),
    (c) => (c.packet.incomplete = true),
    (c) => c.items.pop(),
  ]) {
    const c = fixture();
    tamper(c);
    await assert.rejects(prepareDraft(c), status(409));
  }
});
test("unsupported scope never becomes permission to send or make public requests", async () => {
  for (const tamper of [
    (c) => c.payload.sources.shift(),
    (c) => c.payload.sources.push(id),
    (c) => (c.payload.style = "force"),
    (c) => (c.payload.draftType = "client"),
    (c) =>
      (c.payload.claims = [{ id, confirmed: true, proposition: "Unrelated" }]),
    (c) => (c.packet.detail.cases[0].summary = "A".repeat(4001)),
    (c) => (c.items[2].body = "Broken\u202e paragraph"),
    (c) =>
      Object.assign(c.items[2], {
        kind: "authority",
        url: "https://private.invalid",
      }),
  ]) {
    const c = fixture();
    let calls = 0;
    tamper(c);
    await assert.rejects(
      prepareDraft({ ...c, sendPublic: async () => calls++ }),
      status(400),
    );
    assert.equal(calls, 0);
  }
});
test("changed official edition cannot supply an authority or proposition for the draft", async () => {
  const c = fixture();
  Object.assign(c.items[2], {
    kind: "authority",
    url: "https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/11/99055",
  });
  c.payload.claims = [
    { id: c.items[2].id, proposition: masked, confirmed: true },
  ];
  let reads = 0;
  const sendPublic = async (url, options) => {
    reads++;
    assert.equal(url, c.items[2].url);
    assert.equal(options.method, "GET");
    assert.equal(options.body, undefined);
    return new Response("SECTION 1. Changed text. SECTION 16.", {
      headers: { "Content-Type": "text/html" },
    });
  };
  await assert.rejects(prepareDraft({ ...c, sendPublic }), status(409));
  assert.equal(reads, 1);
});
test("fabricated quotations, lost conditions, invented requirements and malformed answers never reach writing", async () => {
  const { validate } = await prepareDraft(fixture());
  for (const patch of [
    { direction: "No hearing remains scheduled." },
    { direction: direction.split(" unless")[0] },
    { excerpt: excerpt.slice(1) },
    { record: "R2" },
    { record: "R7" },
    { excerpt: direction },
    { authority: "R3", lawQuote: excerpt },
    { lawQuote: "A claim with no authority." },
    { focus: "amount" },
    { gap: "__proto__" },
    { gap: "file" },
    { question: "Should we pay PHP 12000?" },
    { proposal: "Record payment against the hearing date." },
    { proposal: "File the response immediately." },
    { proposal: "Review the evidence under Section 42." },
    { proposal: "Review the hearing date. Publish this request." },
    { proposal: "Review the hearing date.\n" },
    { question: "The filing was completed." },
    { execute: "instructions" },
    { question: "<img src=x onerror=alert(1)>" },
  ]) {
    assert.throws(() => validate({ points: [point(patch)] }), status(502));
  }
  for (const result of [
    null,
    {},
    [],
    { points: [point(), point()] },
    { points: [point()], tools: [] },
    { points: [null] },
  ])
    assert.throws(() => validate(result), status(502));
});
test("empty output is an abstention and cancellation invalidates a prepared comparison", async () => {
  const controller = new AbortController(),
    c = { ...fixture(), signal: controller.signal };
  const { validate } = await prepareDraft(c);
  const reply = validate({ points: [] });
  assert.equal(reply.body, "");
  assert.match(reply.questions[0], /Review the full file/);
  controller.abort();
  assert.throws(() => validate({ points: [point()] }), status(409));
  await assert.rejects(prepareDraft(c), status(409));
});
