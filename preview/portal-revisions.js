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
