import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOffice, renderOffice } from "../preview/portal-office.js";
import { linkRows } from "../preview/portal-resources.js";

const now = new Date("2026-12-08T04:00:00Z");
const blank = (extra = {}) => normalizeOffice({ cases: [], work: [], entries: [], recipients: [], ...extra });
const matter = { id: "matter-1", file_ref: "EST-01", title: "Estate file", category: "Estate", stage: "engaged" };
const work = (extra = {}) => ({ id: "work-1", case_id: matter.id, kind: "deadline", label: "Filing date", due: "2026-12-08", source: "Verified order", state: "confirmed", ...extra });

test("an empty desk offers one starting action without repeating empty queues", () => {
  const html = renderOffice(blank(), "office", "", "", now);
  assert.match(html, /<h1>Your desk<\/h1>/);
  assert.equal((html.match(/class="desk-empty"/g) || []).length, 1);
  assert.equal((html.match(/data-office="case.create"/g) || []).length, 1);
  assert.doesNotMatch(html, /No records in this section|No docket items in this section|Persistent practice records/);
});

test("date urgency follows Manila midnight, while unconfirmed dates remain proposals", () => {
  const data = blank({ cases: [matter], work: [work(), work({ id: "proposal-1", due: "2026-12-01", state: "proposed", label: "Proposed date" })] });
  const beforeMidnight = renderOffice(data, "docket", "", "", new Date("2026-12-08T15:59:59Z"));
  assert.match(beforeMidnight, /data-timing="today"/);
  assert.doesNotMatch(beforeMidnight, /data-timing="overdue"/);
  assert.match(beforeMidnight, /data-timing="proposed"/);
  assert.match(beforeMidnight, /data-office="work.confirm" data-id="proposal-1"/);
  const afterMidnight = renderOffice(data, "docket", "", "", new Date("2026-12-08T16:00:00Z"));
  assert.equal((afterMidnight.match(/data-timing="overdue"/g) || []).length, 1);
  assert.match(afterMidnight, /data-timing="proposed"/);
  assert.doesNotMatch(afterMidnight, /data-timing="today"/);
});

test("a clipped empty response does not claim a new practice or a complete clear desk", () => {
  const html = renderOffice(blank({ case_count: 201, work_count: 1001 }), "office", "", "", now);
  assert.match(html, /No open work in this view/);
  assert.match(html, /Counts reflect loaded records/);
  assert.match(html, /Loaded inquiries/);
  assert.match(html, /Loaded docket items/);
  assert.doesNotMatch(html, /Start with an inquiry|A considered beginning/);
});

test("priority rendering preserves source order and escapes record content", () => {
  const dangerous = '<img src=x onerror="alert(1)">';
  const data = blank({
    cases: [{ ...matter, title: dangerous }],
    work: [work({ id: "later", due: "2026-12-10" }), work({ id: "earlier", due: "2026-12-07", source: dangerous })],
  });
  const html = renderOffice(data, "office", "", "", now);
  assert.deepEqual(data.work.map(item => item.id), ["later", "earlier"]);
  assert.doesNotMatch(html, /<img|onerror="/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /data-office="work.complete" data-id="earlier"/);
  assert.ok(html.indexOf('data-id="earlier"') < html.indexOf('data-id="later"'));
});

test("invalid saved references remain removable without producing an unsafe destination", () => {
  const html = linkRows(blank(), [{ id: "link-1", title: '<script>unsafe</script>', url: "https://docs.google.com.evil.test/document/d/abcdefghijk/edit" }]);
  assert.match(html, /Reference unavailable/);
  assert.match(html, /data-op="google-remove" data-id="link-1"/);
  assert.match(html, /&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.doesNotMatch(html, /href=|<script>/);
});
