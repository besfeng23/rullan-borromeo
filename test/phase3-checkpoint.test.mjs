import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clientRelease,
  moneyCentavos,
  validateSettings,
  sampleEmail,
} from "../app/phase3-practice.mjs";
import { renderDraft as renderDocumentText } from "../preview/ui/editor.js";
test("practice settings default to private credential display and allowlist fields", () => {
  const x = validateSettings({
    mode: "solo",
    displayCredentials: "true",
    privateUnknown: "secret",
  });
  assert.equal(x.displayCredentials, false);
  assert.equal(x.firmName, "");
  assert.equal(x.privateUnknown, undefined);
  assert.equal(
    validateSettings({
      mode: "firm",
      displayCredentials: true,
      team: ["Partner", "Owner"],
    }).team.join(","),
    "Partner",
  );
});
test("PHP amounts use integer centavos without float rounding", () => {
  assert.equal(moneyCentavos("123.45"), 12345);
  assert.equal(moneyCentavos("0.01"), 1);
  for (const n of ["-1", "0", "1.001", "1e3", "NaN"])
    assert.throws(() => moneyCentavos(n));
});
test("synthetic addresses only", () => {
  assert.ok(sampleEmail("elena.santos@client.example"));
  assert.ok(sampleEmail("client@example.test"));
  assert.ok(!sampleEmail("client@gmail.com"));
});
test("client projection removes internal fields, drafts, source ids and document bytes", () => {
  const x = clientRelease({
    id: "x",
    matter: "y",
    body: "Approved",
    release_kind: "statement",
    snapshot: {
      sourceId: "secret",
      rows: [
        {
          kind: "fee",
          category: "Acceptance Fee",
          centavos: 100,
          state: "approved",
          proof_reference: "secret",
        },
        { kind: "expense", category: "Courier", centavos: 10, state: "draft" },
      ],
    },
    internalNotes: "secret",
  });
  assert.deepEqual(x.rows, [
    {
      kind: "fee",
      category: "Acceptance Fee",
      centavos: 100,
      state: "approved",
    },
  ]);
  assert.ok(!JSON.stringify(x).includes("secret"));
  const doc = clientRelease({
    release_kind: "document",
    snapshot: { name: "file.txt", mime: "text/plain", content: "private" },
  });
  assert.equal(doc.document.content, undefined);
});
test("working editor renders legacy formatting and escapes untrusted HTML", () => {
  assert.equal(
    renderDocumentText("# Heading\n\n**Bold** ==Review=="),
    "<h3>Heading</h3><p><strong>Bold</strong> <mark>Review</mark></p>",
  );
  assert.equal(
    renderDocumentText("• First\n• Second"),
    "<ul><li>First</li><li>Second</li></ul>",
  );
  assert.ok(
    renderDocumentText("<img src=x onerror=alert(1)>").includes("&lt;img"),
  );
});
