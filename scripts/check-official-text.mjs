// Optional, networked read of the fixed official HTTPS pages. Everything except the
// official text is fictional and stays in this process. No application keys.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { researchAction } from "../app/matter-research.mjs";
import { checkedRecord, recheckRecord } from "../app/official-authorities.mjs";
import { createReviewFixture } from "./review-fixture.mjs";

const f = await createReviewFixture();
try {
  const { owner, caseId, as } = f;
  const run = (action, fields = {}) =>
    researchAction(
      action,
      { caseId, ...fields },
      {
        scope: "live",
        rpc: (_, params) =>
          as(owner, "SELECT public.calibugan_portal_research('live',$1,$2)", [
            params.op,
            params.b,
          ]),
      },
    );
  const detail = () =>
    as(owner, "SELECT public.calibugan_portal_review('live','detail',$1)", [
      { caseId },
    ]);
  const direct = (op, b) =>
    as(owner, "SELECT public.calibugan_portal_research('live',$1,$2)", [
      op,
      { ...b, caseId },
    ]);
  const started = performance.now();
  const library = await run("library");
  assert.deepEqual(library.unavailable, []);
  assert.equal(library.editions.length, 7);
  assert.deepEqual(
    library.questions.map((q) =>
      q.results.map((r) => r.code + ":" + r.section),
    ),
    [
      ["amendment:1", "rule13a:1"],
      ["rule13a:11", "rule13a:13", "rule13a:15"],
      ["portal:1", "portal:2", "portal:7"],
      ["video:3", "video:5", "video:9"],
      ["video:18", "video:21", "video:12"],
      ["commerce:12", "authentication:1", "authentication:2"],
      ["affidavits:2", "affidavits:10"],
    ],
  );
  for (const question of library.questions) {
    assert.equal(question.missing.length, 0);
    for (const r of question.results) {
      const edition = library.editions.find((v) => v.code === r.code);
      assert.ok(
        edition.sections
          .find((s) => s.section === r.section)
          .body.includes(r.passage),
      );
    }
  }
  console.log(
    JSON.stringify({
      questions: library.questions.length,
      anchoredPassages: library.questions.flatMap((q) => q.results).length,
      elapsedMs: Math.round(performance.now() - started),
    }),
  );
  let authorizationChecks = 0;
  await assert.rejects(
    researchAction(
      "library",
      { caseId },
      {
        scope: "live",
        rpc: async () => {
          if (++authorizationChecks === 2)
            throw Error("Owner access withdrawn during retrieval");
          return direct("list", {});
        },
      },
    ),
    /Owner access withdrawn/,
  );
  assert.equal(authorizationChecks, 2);
  const sources = [];
  let verified = 0;
  for (const [code, section, count] of [
    ["rule13a", 15, 15],
    ["commerce", 12, 10],
    ["amendment", 1, 1],
    ["portal", 7, 8],
    ["video", 12, 24],
    ["authentication", 2, 2],
    ["affidavits", 10, 2],
  ]) {
    const book = await run("official", { code });
    assert.equal(book.sections.length, count);
    const item = book.sections.find((r) => r.section === section);
    const quote = item.body.slice(0, 96).trim();
    const fields = {
      id: randomUUID(),
      code,
      section,
      quote,
      version: book.version,
      confirmed: true,
    };
    await assert.rejects(
      run("capture", { ...fields, quote: quote + "###" }),
      (e) => e.status === 400,
    );
    await assert.rejects(
      run("capture", { ...fields, section: section - 1 }),
      (e) => e.status === 400,
    );
    await assert.rejects(
      run("capture", { ...fields, version: "0".repeat(64) }),
      (e) => e.status === 409,
    );
    const proof = checkedRecord(book, fields);
    for (const altered of [
      { title: "Different title" },
      { locator: proof.locator + "!" },
      { body: "Fabricated quotation from a different document." },
      { sectionText: proof.sectionText + "!" },
      { sectionText: null },
      { url: "https://elibrary.judiciary.gov.ph/thebookshelf/2" },
    ]) {
      await assert.rejects(
        direct("add", {
          ...proof,
          ...altered,
          id: randomUUID(),
          confirmed: true,
        }),
        (e) => e.code === "22023",
      );
    }
    for (const part of book.sections.filter((p) => p.section !== section)) {
      await run("capture", {
        ...fields,
        id: randomUUID(),
        section: part.section,
        quote: part.body.slice(0, 64).trim(),
      });
    }
    const { id } = await run("capture", fields);
    sources.push(id);
    verified += book.sections.length;
    const row = (await run("list")).items.find((r) => r.id === id);
    assert.equal(row.body, quote);
    assert.equal(Object.hasOwn(row, "sectionText"), false);
    assert.equal(row.url, book.url);
    assert.ok(row.locator.includes(book.version));
    assert.ok(row.locator.endsWith(" · read " + book.retrievedAt));
    assert.ok(row.locator.length <= 180);
    // Simulate a retry with a later verification read. The recorded time
    // belongs to the first capture and the new read must not create a duplicate.
    const fresh = {
      ...book,
      retrievedAt: new Date(Date.now() + 1000).toISOString(),
    };
    assert.equal(recheckRecord(fresh, row), item.body);
    const retried = await direct("add", {
      ...checkedRecord(fresh, fields),
      id,
      confirmed: true,
    });
    assert.equal(retried.id, id);
    assert.equal(
      (await run("list")).items.find((r) => r.id === id).locator,
      row.locator,
    );
    console.log(
      JSON.stringify({
        edition: book.edition,
        url: book.url,
        version: book.version,
        sections: count,
        retrievedAt: book.retrievedAt,
        checkedSection: section,
      }),
    );
  }
  const packet = await detail(),
    draft = {
      id: randomUUID(),
      title: "Synthetic comparison",
      body: "Inspect sources separately.",
      sources: sources.slice(0, 6),
      frame: packet.frame,
      confirmed: true,
    };
  await assert.rejects(direct("draft", draft), (e) => e.code === "22023");
  await run("draft", draft);
  const body = (await detail()).detail.entries.find(
    (r) => r.id === draft.id,
  )?.body;
  assert.ok(draft.sources.every((id) => body.includes(id)));
  const second = {
    ...draft,
    id: randomUUID(),
    frame: (await detail()).frame,
    sources: sources.slice(6),
    parent: draft.id,
  };
  await run("draft", second);
  assert.ok(
    (await detail()).detail.entries
      .find((r) => r.id === second.id)
      .body.includes(sources.at(-1)),
  );
  assert.ok(body.includes("Topic only."));
  assert.equal((await detail()).releases.length, packet.releases.length);
  console.log(
    "All " +
      verified +
      " section digests, direct RPC forgery rejection, changed edition, unsupported text and private draft readback passed in a local test database.",
  );
} finally {
  await f.pg.close();
}
