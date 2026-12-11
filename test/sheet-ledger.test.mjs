import assert from "node:assert/strict";
import test from "node:test";
import { inspectSheetLedger } from "../app/sheet-ledger.mjs";

const approval = {artifactId:"fictional-spec", mappingVersion:"test-1", spreadsheetId:"fictional-sheet", sheetId:0};
const source = {spreadsheetId:approval.spreadsheetId, sheetId:0};
const row = (key, position, hash="a") => ({key, row:position, fingerprint:hash.repeat(64)});
const prior = (key, index) => Object.freeze({...row(key,index), ...source, mappingVersion:"test-1", tabTitle:"Example"});
const adapter = (rows, options={}) => ({
  approval,
  readSnapshot(binding) {
    assert.deepEqual(binding,source);
    return {...source, tabTitle:"Example", complete:true, rows, ...options};
  }
});

test("a real artifact binding is required before any tracker access", async () => {
  assert.deepEqual(await inspectSheetLedger({readSnapshot:assert.fail}), {state:"awaiting_firm_artifact"});
  assert.deepEqual(await inspectSheetLedger({...adapter([]), approval:{artifactId:"fixture"}}), {state:"awaiting_firm_artifact"});
});
test("reports source changes, drift, disappeared rows and duplicate keys without mutating matter links", async () => {
  const links=Object.freeze([prior("old",2),prior("moved",3),prior("edited",4),prior("same",5)]);
  const snapshot=Object.freeze([row("replacement",2),row("moved",8),row("edited",4,"b"),row("same",5),row("dup",6),row("dup",7),row("",9)]);
  const r=await inspectSheetLedger(adapter(snapshot),links);
  assert.equal(r.state,"reviewed");
  assert.deepEqual(r.review.map(i=>i.reason),["unmatched","row_moved","row_changed","ambiguous_key","ambiguous_key","missing_key","row_missing"]);
  assert.deepEqual(links.map(i=>i.key),["old","moved","edited","same"]);
  assert.equal((await inspectSheetLedger(adapter([row("same",5)],{tabTitle:"Renamed"}),[prior("same",5)])).review[0].reason,"tab_renamed");
  assert.deepEqual(await inspectSheetLedger(adapter([],{spreadsheetId:"wrong"}),links),{state:"source_changed",review:[]});
  assert.deepEqual(await inspectSheetLedger(adapter([],{complete:false}),links),{state:"incomplete_snapshot",review:[]});
  assert.deepEqual(await inspectSheetLedger(adapter([]),[{...prior("same",5),mappingVersion:"old"}]),{state:"mapping_review_required",review:[]});
});
