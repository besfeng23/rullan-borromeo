// An approved adapter supplies stable source keys from the firm's actual tracker.
// No row positions, case names or guessed columns may be used as matter IDs.
export const awaitingTracker = Object.freeze({ state: "awaiting_firm_artifact" });

function groupByKey(rows) {
  const byKey = new Map();
  for (const row of rows) {
    const group = byKey.get(row.key) || [];
    group.push(row);
    byKey.set(row.key, group);
  }
  return byKey;
}

// The adapter and its artifact binding are server-owned. The only adapter
// operation is a read. The result is a review queue, with no mutation commands.
export async function inspectSheetLedger(adapter, prior = []) {
  if (!adapter?.approval?.artifactId || !adapter.approval.mappingVersion)
    return awaitingTracker;
  const { spreadsheetId, sheetId } = adapter.approval;
  if (!spreadsheetId || !Number.isInteger(sheetId) || sheetId < 0)
    throw Error("Incomplete Sheet binding");
  const snapshot = await adapter.readSnapshot({ spreadsheetId, sheetId });
  if (snapshot?.spreadsheetId !== spreadsheetId || snapshot.sheetId !== sheetId)
    return { state: "source_changed", review: [] };
  if (!snapshot.complete || !Array.isArray(snapshot.rows))
    return { state: "incomplete_snapshot", review: [] };
  if (prior.some(record => record.spreadsheetId !== spreadsheetId || record.sheetId !== sheetId ||
        record.mappingVersion !== adapter.approval.mappingVersion))
    return { state: "mapping_review_required", review: [] };

  const rows = snapshot.rows;
  for (const row of rows) {
    if (typeof row.key !== "string" || !Number.isInteger(row.row) || row.row < 1 ||
        !/^[a-f0-9]{64}$/.test(row.fingerprint))
      return { state: "invalid_snapshot", review: [] };
  }
  const current = groupByKey(rows);
  const previous = groupByKey(prior);
  const review = [];
  for (const row of rows) {
    const linked = previous.get(row.key) || [];
    let reason;
    if (!row.key.trim()) reason = "missing_key";
    else if (current.get(row.key).length > 1 || linked.length > 1) reason = "ambiguous_key";
    else if (!linked.length) reason = "unmatched";
    else if (linked[0].tabTitle !== snapshot.tabTitle) reason = "tab_renamed";
    else if (linked[0].row !== row.row) reason = "row_moved";
    else if (linked[0].fingerprint !== row.fingerprint) reason = "row_changed";
    if (reason) review.push({ key: row.key, row: row.row, reason });
  }
  for (const row of prior) {
    if (!current.has(row.key)) review.push({ key: row.key, row: row.row, reason: "row_missing" });
  }
  return { state: "reviewed", review };
}
