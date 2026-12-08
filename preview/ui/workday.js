// Read-only prioritization of already-recorded office work. This does not
// calculate court deadlines or turn a proposed date into a confirmed one.
const legalKinds = new Set(["deadline", "hearing", "appointment", "milestone"]);
const actionKinds = new Set(["task", "callback"]);
const dateKey = (value) => {
  if (!value) return "";
  const d = new Date(value);
  return Number.isFinite(+d) ? d.toISOString().slice(0, 10) : "";
};
const afterDays = (date, days) => {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export function workdayGroups(work = [], today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || dateKey(today) !== today)
    return { overdue: [], upcoming: [] };
  const end = afterDays(today, 7);
  const rows = (Array.isArray(work) ? work : [])
    .filter((w) => w && typeof w.id === "string" && (
      (legalKinds.has(w.kind) && w.status === "confirmed") ||
      (actionKinds.has(w.kind) && ["open", "confirmed"].includes(w.status))
    ))
    .map((w) => ({ ...w, day: dateKey(w.due) }))
    .filter((w) => w.day && w.day !== today && w.day <= end)
    .sort((a, b) => a.day.localeCompare(b.day) ||
      String(a.scheduled_start || "99").localeCompare(String(b.scheduled_start || "99")) ||
      String(a.label || "").localeCompare(String(b.label || "")));
  return {
    overdue: rows.filter((w) => w.day < today),
    upcoming: rows.filter((w) => w.day > today),
  };
}

export function renderWorkday(model, today, { esc, dateText, kindName, matterTitle, icon, link }) {
  const { overdue, upcoming } = workdayGroups(model.work || [], today);
  const entry = (w) => '<li><button type="button" class="workday-row" data-act="work-details" data-id="' +
    esc(w.id) + '"><span class="workday-date"><small>' + esc(kindName(w.kind)) +
    '</small><strong>' + esc(dateText(w.day)) + '</strong></span><span class="row-copy"><strong>' +
    esc(w.label || "Work item") + '</strong><small>' + esc(matterTitle(model, w.matter)) +
    '</small></span>' + icon("chevron") + '</button></li>';
  const list = (title, rows, late) => '<div class="workday-column' + (late ? ' workday-late' : '') +
    '"><h3>' + title + ' <span>' + rows.length + '</span></h3>' +
    (rows.length ? '<ul>' + rows.slice(0, 4).map(entry).join("") + '</ul>' :
      '<p class="workday-empty">' + (late ? 'No overdue work recorded.' : 'No confirmed dates or open work in this window.') + '</p>') +
    (rows.length > 4 ? '<details><summary>Show ' + (rows.length - 4) + ' more</summary><ul>' +
      rows.slice(4).map(entry).join("") + '</ul></details>' : '') + '</div>';
  return '<section class="desk-workday" aria-labelledby="workday-title"><div class="work-section-head"><h2 id="workday-title">Deadline watch</h2>' +
    link("Open docket", "nav", "docket") + '</div><p class="workday-caption">Recorded confirmed dates and open tasks. Proposed dates remain in the decision queue.</p>' +
    '<div class="workday-grid">' + list("Overdue", overdue, true) + list("Next 7 days", upcoming, false) + '</div></section>';
}
