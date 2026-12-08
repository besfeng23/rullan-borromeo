import assert from "node:assert/strict";
import test from "node:test";
import { workdayGroups, renderWorkday } from "../preview/ui/workday.js";
const item = (id, kind, status, due, extra = {}) => ({ id, kind, status, due, label: id, matter: "m", ...extra });
test("deadline watch separates confirmed dates and open work without upgrading proposals", () => {
  const input = [item("next", "deadline", "confirmed", "2026-12-15"), item("late", "hearing", "confirmed", "2026-12-07"),
    item("task", "task", "open", "2026-12-06"), item("proposal", "deadline", "unconfirmed", "2026-12-05"),
    item("open-date", "deadline", "open", "2026-12-05"), item("done", "callback", "done", "2026-12-05"),
    item("note", "note", "open", "2026-12-05"), item("today", "hearing", "confirmed", "2026-12-08"),
    item("beyond", "hearing", "confirmed", "2026-12-16"), item("undated", "task", "open", null)];
  const before = JSON.stringify(input);
  const groups = workdayGroups(input, "2026-12-08");
  assert.deepEqual(groups.overdue.map(w => w.id), ["task", "late"]);
  assert.deepEqual(groups.upcoming.map(w => w.id), ["next"]);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(workdayGroups(input, "2026-02-30"), { overdue: [], upcoming: [] });
});
test("deadline watch keeps an actionable row and escapes untrusted record strings", () => {
  const esc = (v) => String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const model = { work: [item('x" onclick="bad', "task", "open", "2026-12-07", { label: "<script>bad</script>" })] };
  const html = renderWorkday(model, "2026-12-08", { esc, dateText: String, kindName: String,
    matterTitle: () => "Private matter", icon: () => "", link: () => "" });
  assert.match(html, /data-act="work-details"/);
  assert.match(html, /&lt;script&gt;bad&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>|onclick="bad/);
});
