// Immutable entries remain on the server. Revisions are new drafts with the
// previous entry ID, and no automatic restoration of old source permissions.
export function draftBody(body) {
  const old = body.replace(/\n\nRevision of draft [a-f0-9-]{36}$/, "");
  const split = old.lastIndexOf("\n\nSources and template\n\n[1] ");
  return split >= 0 && /\nRecord (?:order:)?[a-f0-9-]{36}$/.test(old)
    ? old.slice(0, split)
    : old;
}
export function changedPassages(before, after) {
  const paragraphs = (s) => s.split(/\r?\n/).filter((t) => t.trim());
  const a = paragraphs(before),
    b = paragraphs(after);
  if (a.length > 250 || b.length > 250)
    return [
      { kind: "Earlier text", text: before },
      { kind: "Working text", text: after },
    ];
  // Retain repeated and moved paragraphs in a bounded sequence comparison.
  const grid = Array.from(
    { length: a.length + 1 },
    () => new Uint16Array(b.length + 1),
  );
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      grid[i][j] =
        a[i] === b[j]
          ? grid[i + 1][j + 1] + 1
          : Math.max(grid[i + 1][j], grid[i][j + 1]);
  const result = [];
  let i = 0,
    j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (j >= b.length || (i < a.length && grid[i + 1][j] >= grid[i][j + 1]))
      result.push({ kind: "Removed", text: a[i++] });
    else result.push({ kind: "Added", text: b[j++] });
  }
  return result;
}
export function insertEvidence(current, rows, claims) {
  const parts = [
    "Preparation for counsel · " + current.file_ref,
    "Matter record · " +
      current.title +
      "\n" +
      current.summary +
      "\nCheck the recorded summary against the file.",
  ];
  for (const r of rows) {
    if (r.kind === "template") continue;
    const ref = r.title + " · " + r.locator + "\nRecord " + r.id;
    if (r.kind === "authority") {
      const claim = claims.find(
        (c) => c.id === r.id && c.confirmed,
      )?.proposition;
      parts.push(
        (claim
          ? "Counsel’s stated proposition\n" + claim
          : "Open legal question\nAssess relevance before relying on this authority.") +
          "\n" +
          ref +
          "\nCheck the full text, later treatment and applicability.",
      );
    } else
      parts.push(
        (r.kind === "order" ? "Reviewed order" : "Recorded matter passage") +
          "\n" +
          ref +
          "\n“" +
          r.body +
          "”",
      );
  }
  parts.push(
    "Still to verify\nIdentify any conflicting evidence, missing service information and later orders. Check the cited versions before deciding the next action.",
  );
  return parts.join("\n\n");
}

// Keep working text, template, client details and private labels in the editor.
// A preview comes from the server's current authorized projection. The server
// requires its own digest and approval before contacting the provider.
export function assistedMarkup(work, escape) {
  return `<details data-write class="rs-write">
    <summary>Prepare from a reviewed order</summary>
    <p class="rs-note">Attach one reviewed order from Sources. You can also attach matter excerpts, checked official passages and one firm template. The template stays in your editor.</p>
    <label>Prepare a<select data-format>
      <option value="brief">Preparation brief</option><option value="response">Response outline</option><option value="instruction">Internal instruction</option>
    </select></label>
    <label>Level of detail<select data-style><option value="concise">Concise</option><option value="detailed">Include authority passages and open points</option></select></label>
    <label>Compare with<select data-work>
      <option value="">Brief and attached passages</option>
      ${work.map((r) => '<option value="' + escape(r.id) + '">Also include · ' + escape(r.label) + "</option>").join("")}
    </select></label>
    <button type="button" class="secondary" data-inspect>Review what Gemini would receive</button>
    <output class="rs-note" role="status" data-write-status tabindex="-1"></output>
    <div data-disclosure hidden>
      <h3>Material for this request</h3>
      <pre data-material tabindex="0" aria-label="Selected material"></pre>
      <div data-eligible hidden>
        <label class="rs-check"><input type="checkbox" data-allow><span>I have permission to send this exact material to Google Gemini for this request. I understand processing may incur a charge.</span></label>
        <button type="button" class="secondary" data-generate>Prepare for my review</button>
      </div>
    </div>
    <div data-suggestion hidden>
      <h3>Proposed writing</h3>
      <p class="rs-note">Check both passages and their full context. A matching quotation does not establish legal support. Only the selected material was considered.</p>
      <pre data-prose tabindex="0" aria-label="Proposed writing"></pre>
      <div data-cited></div>
      <div class="rs-actions"><button type="button" class="secondary" data-insert>Append to working draft</button>
        <button type="button" class="rs-text" data-discard>Discard suggestion</button></div>
    </div>
  </details>`;
}
export function showDisclosure(materials) {
  return [
    "Format · " + materials.draftType + " · " + materials.style,
    "Reviewed order\n" + materials.order,
    ...materials.records.map((r) => r.ref + " · " + r.kind + "\n" + r.text),
    ...materials.authorities.map(
      (a) => a.ref + " · public authority\n" + a.text,
    ),
  ].join("\n\n");
}
