// Optional, networked read of exactly two HTTPS pages. Everything except the
// statutory text is fictional and stays in this process. No application keys.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { researchAction } from "../app/matter-research.mjs";
import { checkedRecord } from "../app/official-authorities.mjs";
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
  const sources = [];
  for (const [code, section, count] of [
    ["rule13a", 15, 15],
    ["commerce", 12, 10],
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
    const row = (await run("list")).items.find((r) => r.id === id);
    assert.equal(row.body, quote);
    assert.equal(Object.hasOwn(row, "sectionText"), false);
    assert.equal(row.url, book.url);
    assert.ok(row.locator.includes(book.version));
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
      sources,
      frame: packet.frame,
      confirmed: true,
    };
  await assert.rejects(direct("draft", draft), (e) => e.code === "22023");
  await run("draft", draft);
  const body = (await detail()).detail.entries.find(
    (r) => r.id === draft.id,
  )?.body;
  assert.ok(sources.every((id) => body.includes(id)));
  assert.ok(body.includes("Topic only."));
  assert.equal((await detail()).releases.length, packet.releases.length);
  console.log(
    "All 25 section digests, direct RPC forgery rejection, changed edition, unsupported text and private draft readback passed in a local test database.",
  );
} finally {
  await f.pg.close();
}
