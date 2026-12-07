import {
  esc,
  btn,
  ibtn,
  link,
  icon,
  tag,
  empty,
  heading,
  group,
  row,
  tabs,
  brand,
  sampleNav,
  primaryNav,
  secondaryNav,
  shortDate,
  dateText,
  pdate,
  today,
  timeText,
  addDays,
  sortWork,
  matterLabel,
  workState,
  kindName,
  intakeState,
  fullName,
  peso,
} from "./kit.js";
import { renderDraft } from "./editor.js";
export const titleFor = (r) =>
  ({
    today: "Desk",
    matters: "Matters",
    matter: "Matter file",
    docket: "Docket",
    clients: "Clients",
    documents: "Documents",
    notes: "Internal notes",
    releases: "Client updates",
    research: "Research",
    settings: "Settings",
    billing: "Billing",
    site: "Attorney profile",
    client: "Client portal",
  })[r] || "Desk";
const normalize = (r) =>
  ({
    matter: "matters",
    documents: "matters",
    notes: "matters",
    releases: "matters",
  })[r] || r;
const navigation = (n, current, cls) =>
  '<button type="button" data-act="nav" data-id="' +
  n[0] +
  '" class="' +
  cls +
  '"' +
  (current === n[0] ? ' aria-current="page"' : "") +
  ">" +
  icon(n[2]) +
  "<span>" +
  n[1] +
  "</span></button>";
const matter = (m, id) => (m.matters || []).find((x) => x.id === id);
const matterTitle = (m, id) => matter(m, id)?.title || "Assigned matter";
const allFiles = (m, s, id) =>
  (m.workingDocuments || [])
    .filter((d) => d.matter === id)
    .map((d) => ({ ...d, type: "Working document" }))
    .concat(
      (m.files || [])
        .filter((d) => d.matter === id)
        .map((d) => ({ ...d, type: "Linked file" })),
      (s.files.get(id) || []).map((d) => ({
        ...d,
        type: "Temporary attachment",
      })),
    );
export const findDoc = (m, s, id) =>
  (m.matters || [])
    .flatMap((x) => allFiles(m, s, x.id))
    .find((x) => x.id === id);
export function officeShell(body, s) {
  const active = normalize(s.route),
    routeTitle = titleFor(s.route);
  return (
    '<div data-surface="office" class="office"><aside class="rail">' +
    brand() +
    '<div class="rail-divider"></div><p class="rail-label">Workspace</p><nav aria-label="Office sections">' +
    primaryNav.map((n) => navigation(n, active, "rail-item")).join("") +
    '</nav><p class="rail-label later">Practice</p><nav aria-label="Practice operations">' +
    secondaryNav.map((n) => navigation(n, active, "rail-item")).join("") +
    '</nav><div class="rail-bottom">' +
    sampleNav() +
    '<div class="identity"><span class="initials">RC</span><span><strong>Atty. Calibugan</strong><small>Individual counsel</small></span></div></div></aside><div class="office-body"><header class="shell-bar"><div class="trail"><span class="tiny-monogram" aria-hidden="true">C.</span><span class="trail-prefix">Legal practice</span><span class="slash">/</span><strong class="desktop-crumb">' +
    esc(routeTitle) +
    '</strong><div class="phone-switch"><button type="button" id="phone-nav-trigger" data-testid="phone-nav-trigger" data-act="phone-nav" aria-haspopup="dialog" aria-controls="phone-nav" aria-expanded="false">' +
    icon("menu") +
    '<span>Menu</span></button><dialog id="phone-nav" data-testid="phone-nav" aria-label="Workspace menu" hidden><div class="phone-panel-head">' +
    brand() +
    ibtn("Close menu", "phone-nav-close", "x") +
    '</div><div class="phone-panel-scroll"><p class="rail-label">Workspace</p><nav aria-label="Workspace navigation">' +
    primaryNav.map((n) => navigation(n, active, "switch-row")).join("") +
    '</nav><div class="switch-sep"></div><p class="rail-label">Practice</p><nav aria-label="Practice operations">' +
    secondaryNav
      .map((n) => navigation(n, active, "switch-row secondary"))
      .join("") +
    '</nav></div><footer class="phone-panel-foot">' +
    sampleNav() +
    '</footer></dialog></div></div><div class="bar-actions"><button class="search-trigger" type="button" data-act="search" aria-label="Command palette">' +
    icon("search") +
    "<span>Search workspace</span><kbd>⌘ K</kbd></button>" +
    btn("New", "new-item", "", true, "plus") +
    '</div></header><main id="content" tabindex="-1" class="workspace-main ' +
    (active === "matters" && ["matters", "matter"].includes(s.route)
      ? "split-view"
      : "") +
    '">' +
    body +
    "</main></div></div>"
  );
}
export function desk(m) {
  const t = today(),
    mat = m.matters || [],
    work = m.work || [],
    inq = (m.inquiries || []).filter(
      (i) =>
        !i.converted &&
        !["decline"].includes(i.conflict) &&
        i.engagement !== "declined",
    ),
    proposals = sortWork(work.filter((w) => w.status === "unconfirmed"));
  const decisions = [
    ...inq.map((i) => ({
      t: i.name,
      sub: i.other_party ? "Other party: " + i.other_party : i.summary,
      why: intakeState(i),
      a: "review",
      id: i.id,
      cta: i.engagement === "approved" ? "Open inquiry" : "Review inquiry",
      ic: "inbox",
    })),
    ...proposals.map((w) => ({
      t: w.label,
      sub: matterTitle(m, w.matter) + " · " + dateText(w.due),
      why: "Date to confirm",
      a: "update-work",
      id: w.id,
      cta: "Review date",
      ic: "calendar",
    })),
  ];
  const first = decisions[0];
  const due = sortWork(
    work.filter(
      (w) =>
        w.status !== "unconfirmed" &&
        w.status !== "done" &&
        pdate(w.due) === t &&
        !["note", "contact"].includes(w.kind),
    ),
  );
  const firstBlock = first
    ? '<article class="decision-card" data-testid="first-decision"><div class="decision-top"><span class="decision-label"><i></i>Next decision</span>' +
      tag(first.why, "warm") +
      "</div><h2>" +
      esc(first.t) +
      "</h2><p>" +
      esc(first.sub || "Review the available record.") +
      '</p><div class="decision-action">' +
      btn(first.cta, first.a, first.id, true, "arrow") +
      "</div></article>"
    : '<article class="decision-card clear" data-testid="first-decision"><span class="decision-label">' +
      icon("check") +
      "Review queue clear</span><h2>No attorney decisions are waiting.</h2>" +
      link("Open docket", "nav", "docket") +
      "</article>";
  const schedule = due.length
    ? due
        .map(
          (w) =>
            '<button class="agenda-row" data-act="work-details" data-id="' +
            esc(w.id) +
            '"><time>' +
            esc(timeText(w.scheduled_start) || "All day") +
            '</time><span class="schedule-rule"></span><span class="row-copy"><strong>' +
            esc(w.label) +
            "</strong><small>" +
            esc(matterTitle(m, w.matter)) +
            "</small></span>" +
            icon("chevron") +
            "</button>",
        )
        .join("")
    : empty("No scheduled items today.", "Open the docket to see other dates.");
  const remaining =
    decisions.length > 1
      ? '<details class="review-rest"><summary>' +
        esc(decisions.length - 1 + " more in review") +
        "</summary>" +
        decisions
          .slice(1)
          .map((d) => row(d.t, d.why, link("Review", d.a, d.id)))
          .join("") +
        "</details>"
      : "";
  return (
    '<div class="desk-page">' +
    heading(dateText(t, true), "Desk", "", "") +
    firstBlock +
    remaining +
    '<div class="desk-columns">' +
    group(
      "Today’s docket",
      schedule,
      link("View docket", "nav", "docket"),
      "Schedule",
    ) +
    group(
      "Priority matters",
      mat.length
        ? mat
            .slice(0, 5)
            .map((x) => {
              const next = sortWork(
                work.filter(
                  (w) =>
                    w.matter === x.id &&
                    w.status !== "done" &&
                    !["note", "contact"].includes(w.kind),
                ),
              )[0];
              return (
                '<button class="priority-row" data-act="matter" data-id="' +
                esc(x.id) +
                '"><span class="file-glyph">' +
                icon("folder") +
                '</span><span class="row-copy"><small>' +
                esc(matterLabel(x)) +
                "</small><strong>" +
                esc(x.title) +
                "</strong><small>" +
                esc(next ? next.label : "No open actions") +
                "</small></span>" +
                icon("chevron") +
                "</button>"
              );
            })
            .join("")
        : empty("No assigned matters."),
      link("View all", "nav", "matters"),
      "Working files",
    ) +
    "</div></div>"
  );
}
export function matterList(m, s) {
  const f = (m.matters || []).filter((x) =>
    [x.title, x.file_ref, x.category]
      .join(" ")
      .toLowerCase()
      .includes(s.filter.toLowerCase()),
  );
  return f.length
    ? f
        .map(
          (x) =>
            '<button class="matter-list-item" data-act="matter" data-id="' +
            esc(x.id) +
            '"' +
            (x.id === (s.selected || m.matters?.[0]?.id)
              ? ' aria-current="true"'
              : "") +
            '><span class="row-copy"><small>' +
            esc(matterLabel(x)) +
            "</small><strong>" +
            esc(x.title) +
            "</strong><span>" +
            esc(x.category || "Practice matter") +
            "</span></span>" +
            icon("chevron") +
            "</button>",
        )
        .join("")
    : empty(
        "No matching matters.",
        "Clear the filter or review a new inquiry.",
      );
}
function nextWork(m, w) {
  return row(
    w.label,
    [kindName(w.kind), w.due ? shortDate(w.due) : "", workState(w)]
      .filter(Boolean)
      .join(" · "),
    link(
      w.status === "unconfirmed" ? "Review date" : "Details",
      w.status === "unconfirmed" ? "update-work" : "work-details",
      w.id,
    ),
    icon(w.kind === "note" ? "note" : "calendar"),
  );
}
export function releaseRows(m, id) {
  const items = (m.grants || []).filter((g) => !id || g.matter === id);
  return items.length
    ? items
        .map((g) =>
          row(
            g.title || kindName(g.kind) || "Client update",
            g.recipient + (id ? "" : " · " + matterTitle(m, g.matter)),
            g.revoked ? "" : link("Revoke", "revoke", g.id),
            icon("mail"),
            tag(g.revoked ? "Revoked" : "Released", g.revoked ? "" : "green"),
          ),
        )
        .join("")
    : empty(
        "Nothing has been released.",
        "Clients see only the items you explicitly release to them.",
      );
}
export function matterDetail(m, s, x) {
  if (!x)
    return (
      '<section class="matter-detail" data-testid="matter-detail">' +
      empty(
        "Matter unavailable.",
        "This record is not assigned to this workspace.",
      ) +
      btn("Back to matters", "nav", "matters") +
      "</section>"
    );
  const w = (m.work || []).filter((y) => y.matter === x.id),
    i = (m.inquiries || []).find((y) => y.id === x.inquiry),
    files = allFiles(m, s, x.id),
    tab = s.matterTab,
    open = sortWork(
      w.filter(
        (z) => z.status !== "done" && !["note", "contact"].includes(z.kind),
      ),
    ),
    confirmed = sortWork(
      w.filter((z) => z.status === "confirmed" && pdate(z.due)),
    );
  let body = "";
  if (tab === "brief") {
    body =
      group(
        "Matter brief",
        (i?.summary
          ? '<p class="brief-summary">' + esc(i.summary) + "</p>"
          : "") +
          '<dl class="facts"><div><dt>Client</dt><dd>' +
          esc(i?.name || "Not recorded") +
          "</dd></div><div><dt>Practice area</dt><dd>" +
          esc(x.category || "Not recorded") +
          "</dd></div><div><dt>Opened</dt><dd>" +
          esc(dateText(x.created_at)) +
          "</dd></div></dl>",
      ) +
      group(
        "Next actions",
        open.length
          ? open.map((j) => nextWork(m, j)).join("")
          : empty("No outstanding actions."),
        link("Add work", "add-work", x.id),
      ) +
      group(
        "Confirmed milestones",
        confirmed.length
          ? confirmed
              .map((j) =>
                row(
                  j.label,
                  dateText(j.due),
                  "",
                  icon("calendar"),
                  tag("Confirmed", "green"),
                ),
              )
              .join("")
          : empty(
              "No confirmed milestones.",
              "Proposed dates stay in the review queue.",
            ),
      );
  }
  if (tab === "files") {
    let f = files.find((j) => j.id === s.document);
    body =
      group(
        "Matter files",
        files.length
          ? files
              .map(
                (d) =>
                  '<button class="file-row" data-act="view-document" data-id="' +
                  esc(d.id) +
                  '"><span class="file-glyph">' +
                  icon("files") +
                  '</span><span class="row-copy"><strong>' +
                  esc(d.name) +
                  "</strong><small>" +
                  esc(d.type) +
                  "</small></span>" +
                  icon("chevron") +
                  "</button>",
              )
              .join("")
          : empty("No files in this matter."),
        link("New document", "document", x.id),
      ) +
      '<div class="inline-tools">' +
      btn("Attach sample file", "attach", x.id, false, "scan") +
      "</div>";
    if (f)
      body += group(
        f.name,
        f.body
          ? '<article class="draft-paper">' + renderDraft(f.body) + "</article>"
          : empty("Use the file controls to review this record."),
      );
  }
  if (tab === "activity") {
    const list = [...w].sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at),
    );
    body = group(
      "Activity",
      list
        .map((j) =>
          row(
            j.label,
            [kindName(j.kind), dateText(j.created_at)].join(" · "),
            link(
              j.status === "unconfirmed" ? "Review date" : "Details",
              j.status === "unconfirmed" ? "update-work" : "work-details",
              j.id,
            ),
            icon(j.kind === "note" ? "note" : "clock"),
          ),
        )
        .join("") +
        row("Matter opened", dateText(x.created_at), "", icon("folder")),
      link("Record a note", "add-note", x.id),
    );
  }
  if (tab === "updates") {
    body =
      group(
        "Client updates",
        releaseRows(m, x.id),
        link("Release update", "release", x.id),
      ) +
      '<p class="footnote">' +
      icon("lock") +
      "Nothing from the working file appears in the portal automatically.</p>";
  }
  return (
    '<section class="matter-detail" data-testid="matter-detail"><div class="detail-top">' +
    link("Back to matters", "matter-back", "", "left") +
    ibtn("Matter actions", "matter-options", "more", x.id) +
    '</div><p class="eyebrow">' +
    esc(matterLabel(x)) +
    ' <span class="subtle">/ Matter file</span></p><h1>' +
    esc(x.title) +
    '</h1><p class="subtitle">' +
    esc(x.category || "Assigned matter") +
    "</p>" +
    tabs(
      [
        ["brief", "Brief"],
        ["files", "Files"],
        ["activity", "Activity"],
        ["updates", "Client updates"],
      ],
      tab,
      "matter-tab",
      "Matter sections",
    ) +
    body +
    "</section>"
  );
}
export function matterPage(m, s) {
  const x = s.route === "matter" ? matter(m, s.selected) : m.matters?.[0];
  return (
    '<div class="matter-split ' +
    (s.route === "matter" ? "show-detail" : "show-list") +
    '"><aside class="matter-index" data-testid="matter-list"><div class="matter-index-head"><p class="eyebrow">Working files</p><h' +
    (s.route === "matters" ? "1" : "2") +
    ">Matters</h" +
    (s.route === "matters" ? "1" : "2") +
    '><label class="search-field">' +
    icon("search") +
    '<input type="search" id="matter-filter" value="' +
    esc(s.filter) +
    '" placeholder="Find a matter" aria-label="Filter matters"></label></div><div id="matter-results">' +
    matterList(m, s) +
    "</div></aside>" +
    matterDetail(m, s, x) +
    "</div>"
  );
}
export function docket(m, s) {
  const d = s.day || today(),
    t = today(),
    mode = s.calendar,
    theDate = new Date(d + "T12:00:00Z"),
    weekStart = addDays(d, -((theDate.getUTCDay() + 6) % 7)),
    monthStart = d.slice(0, 8) + "01";
  const selectedWork = (m.work || []).filter(
    (w) =>
      !["note", "contact", "folder"].includes(w.kind) &&
      (!s.kind || w.kind === s.kind),
  );
  let from = d,
    to = d;
  if (mode === "week") {
    from = weekStart;
    to = addDays(from, 6);
  } else if (mode === "month") {
    from = monthStart;
    to = new Date(
      Date.UTC(theDate.getUTCFullYear(), theDate.getUTCMonth() + 1, 0, 12),
    )
      .toISOString()
      .slice(0, 10);
  }
  const dateswitch =
    '<div class="docket-controls"><div class="date-pager">' +
    ibtn("Previous period", "shift", "left", "-1") +
    "<strong>" +
    esc(
      mode === "month"
        ? new Intl.DateTimeFormat("en-PH", {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          }).format(theDate)
        : mode === "week"
          ? shortDate(from) + " – " + shortDate(to)
          : dateText(d),
    ) +
    "</strong>" +
    ibtn("Next period", "shift", "chevron", "1") +
    "</div>" +
    btn("Today", "calendar-today") +
    "</div>";
  let strip = "";
  if (mode === "week" || mode === "month") {
    const n = mode === "week" ? 7 : Number(to.slice(-2)),
      lead =
        mode === "month"
          ? (new Date(from + "T12:00:00Z").getUTCDay() + 6) % 7
          : 0;
    strip =
      '<div class="date-grid ' +
      mode +
      '">' +
      (mode === "month"
        ? ["M", "T", "W", "T", "F", "S", "S"]
            .map((n) => "<small>" + n + "</small>")
            .join("") + "<i></i>".repeat(lead)
        : "") +
      Array.from({ length: n }, (_, i) => {
        const k = addDays(from, i),
          date = new Date(k + "T12:00:00Z"),
          count = selectedWork.filter(
            (w) =>
              pdate(w.due) === k &&
              w.status !== "unconfirmed" &&
              w.status !== "done",
          ).length;
        return (
          '<button type="button" data-act="calendar-day" data-id="' +
          k +
          '" aria-label="' +
          esc(dateText(k) + ", " + count + " scheduled") +
          '" ' +
          (k === t ? 'class="is-today"' : "") +
          ">" +
          (mode === "week"
            ? "<small>" +
              date.toLocaleDateString("en", {
                weekday: "short",
                timeZone: "UTC",
              }) +
              "</small>"
            : "") +
          "<b>" +
          date.getUTCDate() +
          "</b><span>" +
          (count ? "•" : "&nbsp;") +
          "</span></button>"
        );
      }).join("") +
      "</div>";
  }
  const status = s.docketStatus || "all";
  const hasState = (w) =>
    status === "completed"
      ? w.status === "done"
      : status === "today"
        ? pdate(w.due) === t && w.status !== "done"
        : status === "overdue"
          ? !!w.due && pdate(w.due) < t && w.status !== "done"
          : true;
  const props = sortWork(
    selectedWork.filter((w) => w.status === "unconfirmed" && hasState(w)),
  );
  const scheduled = sortWork(
    selectedWork.filter(
      (w) =>
        w.status !== "unconfirmed" &&
        hasState(w) &&
        (mode === "tasks"
          ? ["task", "callback"].includes(w.kind)
          : mode === "deadlines"
            ? ["deadline", "hearing", "appointment"].includes(w.kind)
            : status !== "all" || (pdate(w.due) >= from && pdate(w.due) <= to)),
    ),
  );
  const statusControl =
    '<label>Status <select id="docket-status">' +
    [
      ["all", "All"],
      ["today", "Today"],
      ["overdue", "Overdue"],
      ["completed", "Completed"],
    ]
      .map(
        ([v, l]) =>
          '<option value="' +
          v +
          '" ' +
          (status === v ? "selected" : "") +
          ">" +
          l +
          "</option>",
      )
      .join("") +
    "</select></label>";
  return (
    heading(
      "Practice calendar",
      "Docket",
      btn("Add Deadline", "add-deadline", "", true, "plus"),
    ) +
    tabs(
      [
        ["day", "Agenda"],
        ["week", "Week"],
        ["month", "Month"],
        ["deadlines", "Deadlines"],
        ["tasks", "Tasks"],
      ],
      mode,
      "calendar-mode",
      "Docket view",
    ) +
    (!["tasks", "deadlines"].includes(mode) ? dateswitch + strip : "") +
    '<div class="docket-filter"><label>Event type <select id="event-filter">' +
    [
      ["", "All types"],
      ["hearing", "Hearings"],
      ["appointment", "Appointments"],
      ["deadline", "Deadlines"],
      ["task", "Tasks"],
      ["callback", "Callbacks"],
    ]
      .map(
        ([v, n]) =>
          '<option value="' +
          v +
          '" ' +
          (v === s.kind ? "selected" : "") +
          ">" +
          n +
          "</option>",
      )
      .join("") +
    "</select></label>" +
    statusControl +
    link("Add event", "add-work") +
    "</div>" +
    group(
      "Dates awaiting confirmation",
      props.length
        ? props
            .map((w) =>
              row(
                w.label,
                [matterTitle(m, w.matter), dateText(w.due), w.source]
                  .filter(Boolean)
                  .join(" · "),
                link("Review date", "update-work", w.id),
                icon("calendar"),
                tag("Proposed", "warm"),
              ),
            )
            .join("")
        : empty("No dates awaiting review."),
    ) +
    group(
      status === "completed"
        ? "Completed work"
        : mode === "tasks"
          ? "Tasks"
          : mode === "deadlines"
            ? "Reviewed dates"
            : "Scheduled work",
      scheduled.length
        ? scheduled
            .map((w) =>
              row(
                w.label,
                [
                  dateText(w.due),
                  timeText(w.scheduled_start),
                  matterTitle(m, w.matter),
                ]
                  .filter(Boolean)
                  .join(" · "),
                link("Details", "work-details", w.id),
                icon("calendar"),
                tag(workState(w), w.status === "confirmed" ? "green" : ""),
              ),
            )
            .join("")
        : empty("Nothing scheduled in this view."),
    )
  );
}
export function clients(m, s) {
  const id = s.clientsTab,
    items = (m.inquiries || []).filter(
      (i) => id === "all" || (id === "inquiries" ? !i.converted : i.converted),
    );
  return (
    heading(
      "People & intake",
      "Clients",
      btn("New inquiry", "inquiry", "", true, "plus"),
    ) +
    tabs(
      [
        ["inquiries", "Inquiries & conflicts"],
        ["engaged", "Engaged clients"],
        ["all", "All"],
      ],
      id,
      "clients-tab",
      "Client register",
    ) +
    group(
      id === "inquiries"
        ? "Inquiries & conflicts"
        : id === "engaged"
          ? "Engaged clients"
          : "Client register",
      items.length
        ? items
            .map((i) => {
              const mat = (m.matters || []).find((x) => x.inquiry === i.id);
              return row(
                i.name,
                [i.other_party ? "Other party: " + i.other_party : "", i.email]
                  .filter(Boolean)
                  .join(" · "),
                mat
                  ? link("Open matter", "matter", mat.id)
                  : link("Review inquiry", "review", i.id),
                icon("users"),
                tag(intakeState(i), i.converted ? "green" : "warm"),
              );
            })
            .join("")
        : empty("No records in this group."),
    )
  );
}
export function collections(m, s) {
  const r = s.route;
  if (r === "releases")
    return (
      heading("Client communication", "Client updates") +
      group("Released items", releaseRows(m)) +
      group(
        "Prepare a release",
        (m.matters || [])
          .map((x) =>
            row(
              x.title,
              matterLabel(x),
              link("Release update", "release", x.id),
            ),
          )
          .join("") || empty("No assigned matters."),
      )
    );
  if (r === "notes") {
    const notes = (m.work || []).filter((w) =>
      ["note", "contact"].includes(w.kind),
    );
    return (
      heading(
        "Office collection",
        "Internal notes",
        btn("Record a note", "add-note", "", true, "plus"),
      ) +
      group(
        "Notes by matter",
        notes
          .map((w) =>
            row(
              w.label,
              matterTitle(m, w.matter),
              link("Details", "work-details", w.id),
            ),
          )
          .join("") || empty("No notes recorded."),
      )
    );
  }
  const files = (m.matters || []).flatMap((x) => allFiles(m, s, x.id));
  return (
    heading(
      "Office collection",
      "Documents",
      btn("New working document", "document", "", true, "plus"),
    ) +
    group(
      "Working files",
      files
        .map((f) =>
          row(
            f.name,
            matterTitle(m, f.matter) + " · " + f.type,
            link("Open file", "view-document", f.id),
            icon("files"),
          ),
        )
        .join("") || empty("No assigned files."),
    )
  );
}
export function publicPage(profile = {}) {
  const pub = profile || {},
    cred =
      pub.credentialsOptIn && Array.isArray(pub.credentials)
        ? pub.credentials.filter((x) => x?.label && x?.value)
        : [];
  const firm =
    pub.mode === "firm"
      ? pub.displayName && pub.displayName !== fullName
        ? pub.displayName
        : "Local partnership preview"
      : "";
  return (
    '<div data-surface="public" class="public-site"><div class="preview-band">' +
    icon("lock") +
    'Private preview · Fictional submissions only</div><header class="surface-header">' +
    brand("ATTORNEY AT LAW") +
    link("Client portal", "surface", "client") +
    '</header><main id="content" tabindex="-1" class="public-main"><p class="eyebrow">Tagbilaran City · Bohol</p>' +
    (firm ? '<p class="firm-name">' + esc(firm) + "</p>" : "") +
    "<h1>" +
    esc(fullName) +
    '</h1><p class="public-line">Member of the Philippine Bar</p><div class="public-consult"><div><h2>Request a consultation</h2><p>Tell the office who is involved and what you would like to discuss. Use fictional details in this preview.</p></div>' +
    btn("Request a consultation", "inquiry", "", true, "arrow") +
    "</div>" +
    group(
      "What you can bring",
      "<p>A short timeline, the names of the parties, and a list of the documents you have. Please do not upload anything confidential.</p>",
    ) +
    group(
      "Practice focus",
      '<p class="small-note">Sample topics for attorney review, not a statement of services.</p><ul class="topic-list"><li>Property and land records</li><li>Estate and succession</li><li>Civil matters</li><li>Agreements and business concerns</li></ul>',
    ) +
    (cred.length
      ? group(
          "Attorney credentials",
          '<dl class="facts">' +
            cred
              .map(
                (x) =>
                  "<div><dt>" +
                  esc(x.label) +
                  "</dt><dd>" +
                  esc(x.value) +
                  "</dd></div>",
              )
              .join("") +
            "</dl>",
        )
      : "") +
    '</main><footer class="surface-footer"><span>Calibugan Legal Practice · Tagbilaran City, Bohol</span>' +
    sampleNav() +
    "</footer></div>"
  );
}
export function clientPage(shared = []) {
  const subjects = new Map();
  for (const x of shared) {
    if (!x.matterLabel && !x.stage) continue;
    const key = x.matter;
    const a = subjects.get(key) || {};
    if (!a.label && x.matterLabel) a.label = x.matterLabel;
    if (!a.stage && x.stage) a.stage = x.stage;
    subjects.set(key, a);
  }
  const summary = subjects.size
    ? '<section class="portal-summary"><p class="eyebrow">Released matter summary</p>' +
      [...subjects.entries()]
        .map(([id, a]) => {
          const ms = shared.find(
              (x) => x.matter === id && x.kind === "milestone" && x.date,
            ),
            fee = shared.find((x) => x.matter === id && x.kind === "fee");
          return (
            "<article><h2>" +
            esc(a.label || "Your matter") +
            "</h2>" +
            (a.stage ? "<p>Stage: " + esc(a.stage) + "</p>" : "") +
            (ms
              ? "<p>Confirmed milestone: " +
                esc(ms.title || "Shared date") +
                " · " +
                esc(dateText(ms.date)) +
                "</p>"
              : "") +
            (fee
              ? "<p>Released fee statement: " +
                esc(fee.title || "Fee statement") +
                "</p>"
              : "") +
            "</article>"
          );
        })
        .join("") +
      "</section>"
    : "";
  return (
    '<div data-surface="client" class="portal"><div class="preview-band">' +
    icon("lock") +
    'Private preview · Sample client</div><header class="surface-header">' +
    brand("CLIENT PORTAL") +
    '</header><main id="content" tabindex="-1" class="portal-main">' +
    heading(
      "Client portal",
      "Your matter updates",
      "",
      "Items your attorney has released to you.",
    ) +
    summary +
    '<div class="portal-stream">' +
    (shared.length
      ? shared
          .map(
            (x) =>
              '<article class="portal-release"><p class="eyebrow">' +
              icon(
                x.kind === "document"
                  ? "files"
                  : x.kind === "milestone"
                    ? "calendar"
                    : x.kind === "fee"
                      ? "coins"
                      : "mail",
              ) +
              esc(kindName(x.kind)) +
              "</p><h2>" +
              esc(x.title || "Update from your attorney") +
              '</h2><p class="release-copy">' +
              esc(x.body) +
              "</p>" +
              (x.kind === "fee" && Array.isArray(x.rows) && x.rows.length
                ? '<dl class="facts">' +
                  x.rows
                    .map(
                      (r) =>
                        "<div><dt>" +
                        esc(r.category || kindName(r.kind)) +
                        "</dt><dd>" +
                        esc(peso(r.centavos)) +
                        " · " +
                        esc(r.state) +
                        "</dd></div>",
                    )
                    .join("") +
                  "</dl>"
                : "") +
              (x.date
                ? "<p><strong>Confirmed date:</strong> " +
                  esc(dateText(x.date)) +
                  "</p>"
                : "") +
              "<footer><small>Released " +
              esc(dateText(x.created_at)) +
              "</small>" +
              (x.kind === "document"
                ? btn("Download document", "download", x.id, false, "export")
                : "") +
              "</footer></article>",
          )
          .join("")
      : empty(
          "No items have been shared with you.",
          "New releases from your attorney will appear here.",
        )) +
    '</div></main><footer class="surface-footer"><span>' +
    icon("lock") +
    "Shared with this sample recipient only</span>" +
    sampleNav() +
    "</footer></div>"
  );
}
