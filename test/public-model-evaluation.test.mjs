import test from "node:test";
import assert from "node:assert/strict";
import { benchmark } from "../scripts/evaluate-public-model.mjs";
const config = { key: "mock-value", enabled: true };
const reply = (links, extra = {}) =>
  Response.json({
    candidates: [
      {
        finishReason: "STOP",
        content: { parts: [{ text: JSON.stringify({ links }), ...extra }] },
      },
    ],
  });
test("benchmark has no default transmission and sends only the fixed evidence fields", async () => {
  let calls = 0;
  const send = async (url, request) => {
    calls++;
    assert.equal(request.redirect, "error");
    assert.equal(url.includes(config.key), false);
    const data = JSON.parse(request.body);
    assert.equal(data.tools, undefined);
    const source = JSON.parse(data.contents[0].parts[0].text);
    assert.deepEqual(Object.keys(source), ["order", "work"]);
    assert.equal(source.work.length, 2);
    return reply(
      calls === 1
        ? [{ record: 0, passage: source.order, excerpt: source.work[0] }]
        : [],
    );
  };
  assert.equal((await benchmark({ send })).attempts, 0);
  assert.equal((await benchmark({ key: config.key, send })).attempts, 0);
  const result = await benchmark({ ...config, send });
  assert.equal(calls, 5);
  assert.equal(result.found, 1);
  assert.equal(result.missed, 2);
  assert.equal(result.abstentions, 4);
  assert.equal(result.unnecessary, 0);
});
test("fabricated, misattributed, oversized and executable results fail closed without retries or raw output", async () => {
  const link = {
    record: 0,
    passage: "The security deposit",
    excerpt: "Prepare the original",
  };
  for (const send of [
    () => reply([{ ...link, passage: "invented directive" }]),
    () => reply([{ ...link, record: 1 }]),
    () => reply([link, link]),
    () => reply([], { functionCall: {} }),
    () => new Response("x".repeat(17000)),
    () => new Response("secret error", { status: 429 }),
    () => {
      throw Error("secret error");
    },
  ]) {
    const result = await benchmark({ ...config, send });
    assert.equal(result.status, "incomplete");
    assert.equal(result.attempts, 1);
    assert.equal(result.failed, 1);
    assert.equal(result.missed, null);
    assert.doesNotMatch(
      JSON.stringify(result),
      /mock-value|secret error|invented/,
    );
  }
});
test("cancelled model response cannot count as an evaluated case", async () => {
  const ctrl = new AbortController();
  const result = await benchmark({
    ...config,
    signal: ctrl.signal,
    send: async () => {
      ctrl.abort();
      return reply([]);
    },
  });
  assert.equal(result.status, "cancelled");
  assert.equal(result.valid, 0);
  assert.equal(result.attempts, 1);
});
