import { BRAND } from "../brand.js";
import { googleReference, workspaceKind } from "./google-links.js";
import { renderWorkday } from "./workday.js";
import { workspaceDeskFeed } from "./workspace.js";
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
    workspace: "Google Workspace",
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
    '<a class="rail-item" href="/portal.html#manage">' + icon("lock") + '<span>Manage client releases</span></a>' +
    '</nav><div class="rail-bottom">' +
    sampleNav() +
    '<div class="identity"><span class="initials">' + esc(BRAND.monogram) + '</span><span><strong>' + esc(BRAND.firmName) + '</strong><small>Legal practice</small></span></div></div></aside><div class="office-body"><header class="shell-bar"><div class="trail"><span class="tiny-monogram" aria-hidden="true">' + esc(BRAND.monogram) + '.</span><span class="trail-prefix">Legal practice</span><span class="slash">/</span><strong class="desktop-crumb">' +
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
    '<a class="switch-row secondary" href="/portal.html#manage">' + icon("lock") + '<span>Manage client releases</span></a>' +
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
export function intakeOwnerLabel(owner) {
  if (!owner) return "Unassigned";
  if (owner.email === "lawyer@example.test") return "Attorney";
  if (owner.email === "coordinator@example.test") return "Office coordinator";
  return owner.email;
}
function followupLabel(i, m) {
  if (!i.followup_state) return "No follow-up assigned";
  const person = intakeOwnerLabel(
    (m.intakeOwners || []).find((o) => o.actor === i.followup_owner),
  );
  if (i.followup_state === "replied") return "Reply recorded · " + person;
  const due = pdate(i.followup_due);
  return (
    person +
    " · " +
    (due < today()
      ? "Overdue"
      : due === today()
        ? "Due today"
        : "Due " + dateText(due))
  );
}
export function desk(m, googleState = { state: "loading" }) {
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
  const followups = (m.inquiries || [])
    .filter((i) => !i.converted && i.followup_state === "scheduled")
    .sort((a, b) => pdate(a.followup_due).localeCompare(pdate(b.followup_due)));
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
  const due = sortWork(
    work.filter(
      (w) =>
        w.status !== "unconfirmed" &&
        w.status !== "done" &&
        pdate(w.due) === t &&
        !["note", "contact"].includes(w.kind),
    ),
  );
  // Keep the first inquiry and the first proposed date in sight together, even
  // when several more inquiries are waiting. Every row uses the existing review.
  const firstDate = decisions.findIndex(
    (decision) => decision.a === "update-work",
  );
  if (firstDate > 1) decisions.splice(1, 0, decisions.splice(firstDate, 1)[0]);
  const decisionRow = (d, first) =>
    "<li" +
    (first ? ' data-testid="first-decision"' : "") +
    '><button type="button" class="decision-row" data-act="' +
    d.a +
    '" data-id="' +
    esc(d.id) +
    '"><span class="work-glyph" aria-hidden="true">' +
    icon(d.ic) +
    '</span><span class="work-row-copy"><span class="work-kind">' +
    esc(d.why) +
    "</span><strong>" +
    esc(d.t) +
    "</strong><small>" +
    esc(d.sub || "Review the available record.") +
    '</small></span><span class="work-row-action">' +
    esc(d.cta) +
    icon("chevron") +
    "</span></button></li>";
  const queue =
    '<section class="decision-queue" aria-labelledby="decision-queue-title"><div class="work-section-head"><h2 id="decision-queue-title">Needs a decision</h2>' +
    (decisions.length
      ? '<span class="work-count" aria-label="' +
        decisions.length +
        ' pending">' +
        decisions.length +
        "</span>"
      : "") +
    "</div>" +
    (decisions.length
      ? '<ul class="decision-list">' +
        decisions
          .slice(0, 3)
          .map((d, index) => decisionRow(d, index === 0))
          .join("") +
        "</ul>"
      : '<div class="work-clear" data-testid="first-decision">' +
        icon("check") +
        " <p>No decisions waiting for review.</p></div>") +
    (decisions.length > 3
      ? '<details class="decision-overflow"><summary>Show ' +
        (decisions.length - 3) +
        ' more decisions</summary><ul class="decision-list">' +
        decisions
          .slice(3)
          .map((d) => decisionRow(d, false))
          .join("") +
        "</ul></details>"
      : "") +
    "</section>";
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
  return (
    '<div class="desk-page">' +
    heading(dateText(t, true), "Desk", link("Google Workspace", "nav", "workspace", "chevron"), "") +
    '<div class="desk-workgrid">' +
    queue +
    '<section class="desk-docket" aria-labelledby="desk-docket-title"><div class="work-section-head"><h2 id="desk-docket-title">Today’s docket</h2>' +
    link("View docket", "nav", "docket") +
    "</div>" +
    schedule +
    "</section></div>" +
    renderWorkday(m, t, { esc, dateText, kindName, matterTitle, icon, link }) +
    '<section class="desk-google" aria-labelledby="desk-google-title"><div class="work-section-head"><h2 id="desk-google-title">Google office</h2>' +
    link("Open Workspace", "nav", "workspace") +
    '</div><div id="desk-google-feed" aria-live="polite">' +
    workspaceDeskFeed(googleState) +
    "</div></section>" +
    (followups.length
      ? '<section class="desk-followups" aria-labelledby="desk-followups-title"><div class="work-section-head"><h2 id="desk-followups-title">Replies to make</h2>' +
        link("View intake", "nav", "clients") +
        "</div>" +
        followups
          .slice(0, 3)
          .map((i) =>
            row(
              i.name,
              followupLabel(i, m),
              link("Open follow-up", "intake-followup", i.id),
              icon("mail"),
            ),
          )
          .join("") +
        "</section>"
      : "") +
    '<div class="desk-matters">' +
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
function googleWorkspace(m, x, expanded) {
  if (!(m.roles || []).some((r) => ["lawyer", "associate"].includes(r)))
    return "";
  const files = (m.googleLinks || [])
    .filter((d) => d.matter === x.id)
    .map((d) => ({ ...d, ref: googleReference(d.url) }))
    .filter((d) => d.ref);
  if (!expanded)
    return (
      '<section class="workspace-google-shortcut" aria-label="Google Workspace">' +
      "<div><strong>Google Workspace</strong><p>" +
      (files.length
        ? esc(
            files.length +
              (files.length === 1
                ? " linked file or folder"
                : " linked files and folders"),
          )
        : "Link the files you already work in.") +
      "</p></div>" +
      link("Google Workspace files", "matter-tab", "files") +
      "</section>"
    );
  return (
    '<section class="workspace-google" aria-labelledby="workspace-google-title">' +
    '<div class="work-section-head"><h2 id="workspace-google-title">Google Workspace</h2>' +
    btn("Link Google file or folder", "google-link-add", x.id, false, "plus") +
    '</div><p class="workspace-google-copy">Keep documents in Google Drive. Open and edit them in Google with their existing access permissions.</p>' +
    (files.length
      ? '<ul class="workspace-google-list">' +
        files
          .map(
            (d) =>
              '<li class="workspace-google-row"><div class="workspace-google-file"><strong>' +
              esc(d.title) +
              "</strong><small>" +
              esc(workspaceKind[d.ref.kind]) +
              '</small></div><div class="workspace-google-actions">' +
              '<a class="link-btn" href="' +
              esc(d.ref.url) +
              '" target="_blank" rel="noopener noreferrer" aria-label="Open ' +
              esc(d.title) +
              ' in Google (new tab)">Open in Google' +
              icon("chevron") +
              "</a>" +
              ibtn(
                "Remove Google link for " + d.title,
                "google-link-remove",
                "x",
                d.id,
              ) +
              "</div></li>",
          )
          .join("") +
        "</ul>"
      : '<p class="workspace-google-empty">No links yet. Add an existing Docs, Sheets, Slides, Drive file, or shared folder.</p>') +
    "</section>"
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
  const nextAction = open.find(
    (j) =>
      j.status !== "unconfirmed" &&
      !["deadline", "hearing", "appointment", "milestone"].includes(j.kind),
  );
  const nextDate = open.find(
    (j) =>
      pdate(j.due) &&
      (j.status === "unconfirmed" ||
        ["deadline", "hearing", "appointment", "milestone"].includes(j.kind)),
  );
  const topWorkRow = (j, label, action, cta, meta) =>
    '<button type="button" class="matter-work-row" data-act="' +
    action +
    '" data-id="' +
    esc(j.id) +
    '"><span class="work-row-copy"><span class="work-kind">' +
    esc(label) +
    "</span><strong>" +
    esc(j.label) +
    "</strong>" +
    (meta ? "<small>" + esc(meta) + "</small>" : "") +
    '</span><span class="work-row-action">' +
    esc(cta) +
    icon("chevron") +
    "</span></button>";
  let body = "";
  if (tab === "brief") {
    const remaining = open.filter(
      (j) => j.id !== nextAction?.id && j.id !== nextDate?.id,
    );
    body =
      '<section class="matter-work" data-testid="matter-next" aria-labelledby="matter-next-title"><div class="work-section-head"><h2 id="matter-next-title">Up next</h2>' +
      link("Add work", "add-work", x.id) +
      "</div>" +
      (nextDate
        ? topWorkRow(
            nextDate,
            nextDate.status === "unconfirmed"
              ? "Date to confirm"
              : "Next date · " + kindName(nextDate.kind),
            nextDate.status === "unconfirmed" ? "update-work" : "work-details",
            nextDate.status === "unconfirmed" ? "Review date" : "View date",
            [dateText(nextDate.due), workState(nextDate)]
              .filter(Boolean)
              .join(" · "),
          )
        : "") +
      (nextAction
        ? topWorkRow(
            nextAction,
            "Next action",
            "work-details",
            "Open task",
            [nextAction.due && dateText(nextAction.due), workState(nextAction)]
              .filter(Boolean)
              .join(" · "),
          )
        : "") +
      (!nextDate && !nextAction
        ? '<div class="work-clear"><p>No upcoming dates or tasks.</p></div>'
        : "") +
      "</section>" +
      googleWorkspace(m, x, false) +
      (remaining.length
        ? group(
            "Other open work",
            remaining.map((j) => nextWork(m, j)).join(""),
          )
        : "") +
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
      googleWorkspace(m, x, true) +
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
      btn("Attach a file", "attach", x.id, false, "scan") +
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
              if (i.converted)
                return row(
                  i.name,
                  i.email,
                  mat
                    ? link("Open matter", "matter", mat.id)
                    : link("Review inquiry", "review", i.id),
                  icon("users"),
                  tag(intakeState(i), "green"),
                );
              return (
                '<article class="intake-case" data-inquiry="' +
                esc(i.id) +
                '"><div class="intake-case-text"><h3>' +
                esc(i.name) +
                "</h3><p>" +
                esc(i.other_party ? "Other party: " + i.other_party : i.email) +
                '</p><p class="intake-followup-state">' +
                esc(followupLabel(i, m)) +
                '</p></div><div class="intake-case-actions">' +
                tag(intakeState(i), "warm") +
                link("Review inquiry", "review", i.id) +
                link(
                  i.followup_state ? "Edit follow-up" : "Set follow-up",
                  "intake-followup",
                  i.id,
                ) +
                "</div></article>"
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
// Navigation must remain a real link even before application event handlers load.
const surfaceLink = (label, route) =>
  '<a href="/#' + esc(route) + '" class="link-btn" data-act="surface" data-id="' +
  esc(route) + '">' + esc(label) + icon("chevron") + "</a>";

export function publicPage(profile = {}, {reference = false} = {}) {
  const accessLink = (label, route) => !reference
    ? '<a class="link-btn" href="/portal.html#' + (route==="client"?"client":"office") + '">' + esc(label) + icon("chevron") + "</a>"
    : surfaceLink(label, route);
  const pub = profile || {};
  const credentials = pub.credentialsOptIn && Array.isArray(pub.credentials)
    ? pub.credentials.filter(x => x?.label && x?.value) : [];
  const approvedFirm = pub.mode === "firm" && pub.displayName && pub.displayName !== fullName ? pub.displayName : "";
  const jump = (name, id) => reference ? link(name, "public-jump", id) : '<a class="link-btn" href="#'+esc(id)+'">'+esc(name)+icon("chevron")+'</a>';
  const steps = [
    ["01", "Tell us what brings you here.", "Identify the parties, the circumstances and any important dates."],
    ["02", "Allow time for review.", "Counsel reviews the information for potential conflicts before any engagement."],
    ["03", "Establish the next step.", "A consultation and the terms of representation are arranged separately."],
  ];
  const questions = [
    ["Can I book an appointment here?", reference ? "This page is not accepting live inquiries or bookings. The form saves only in your browser and does not contact the attorney." : "You can send a consultation request for counsel to review. An appointment is confirmed separately after the initial review."],
    ["Should I upload my documents?", "No. Prepare a list of your documents and keep them confidential until an agreed channel is established."],
    ["How do I access case updates?", "Sign in with an approved account. Only records expressly released to that recipient can be opened."],
  ];
  const configurableCredentials = [
    ...(BRAND.rollNumber ? [{ label: "Roll of Attorneys No.", value: BRAND.rollNumber }] : []),
    ...(BRAND.ibpNumber ? [{ label: "IBP Number", value: BRAND.ibpNumber }] : []),
    ...(BRAND.streetAddress ? [{ label: "Office address", value: BRAND.streetAddress }] : []),
    ...credentials,
  ];
  return `
    <div id="site" data-surface="public" class="public-site counsel-home">
      <header class="counsel-header"><div class="counsel-wrap counsel-nav">
        <a class="counsel-wordmark" href="/#site" aria-label="${esc(BRAND.firmName)} home"><strong>${esc(BRAND.wordmark)}<span>${esc(BRAND.wordmarkPeriod)}</span></strong><small>${esc(BRAND.subhead)}</small></a>
        <nav class="counsel-nav-main" aria-label="Public navigation">
          ${jump("Practice", "practice-overview")}
          ${jump("Consultations", "intake-process")}
          ${jump("Preparation", "intake-preparation")}
        </nav>
        <div class="counsel-nav-access">
          ${accessLink("Client portal", "client")}
          ${accessLink("Attorney workspace", "today")}
        </div>
      </div></header>
      <main id="content" tabindex="-1">
        <section class="counsel-hero counsel-wrap" aria-labelledby="landing-title">
          <div class="counsel-intro">
            <p class="counsel-eyebrow"><span></span> INDEPENDENT COUNSEL · QUEZON CITY · EST. ${esc(BRAND.established)}</p>
            <h1 id="landing-title">Rullan-Borromeo <span>Law</span></h1>
            <p class="counsel-profession">Managing Partner: ${esc(BRAND.managingPartner)} · Member of the Philippine Bar${approvedFirm ? " · " + esc(approvedFirm) : ""}</p>
            <div class="counsel-intro-rule"></div>
            <p class="counsel-lede">Every legal matter begins with understanding the circumstances, the people involved, and the next steps available.</p>
            <div class="counsel-actions">${reference ? btn("Open inquiry form", "inquiry", "", true, "arrow") : '<a class="btn primary" href="/consultation.html">Request a consultation'+icon("arrow")+'</a>'} ${jump("How inquiries are reviewed", "intake-process")}</div>
            <p class="counsel-disclaimer">${icon("lock")} <span>${reference ? "Not accepting live inquiries. Please do not enter confidential information." : "Send only a brief outline. An appointment or engagement requires separate confirmation."}</span></p>
          </div>
          <aside class="counsel-entry" aria-label="Legal practice access">
            <p class="counsel-entry-kicker">${esc(BRAND.deskKicker)} <span>01</span></p>
            <h2>A clear point<br>of contact.</h2>
            <div class="counsel-entry-links">
              ${reference ? '<button type="button" data-act="public-jump" data-id="intake-preparation">' : '<a href="/consultation.html">'}<span class="counsel-entry-number">01</span><span><strong>New to the practice</strong><small>Request a first consultation</small></span>${icon("chevron")}${reference?"</button>":"</a>"}
              <a ${reference ? 'href="/#client" data-act="surface" data-id="client"' : 'href="/portal.html#client"'}><span class="counsel-entry-number">02</span><span><strong>Existing client</strong><small>Review released case updates</small></span>${icon("chevron")}</a>
              <a ${reference ? 'href="/#today" data-act="surface" data-id="today"' : 'href="/portal.html#office"'}><span class="counsel-entry-number">03</span><span><strong>Attorney workspace</strong><small>Matters, docket and office records</small></span>${icon("chevron")}</a>
            </div>
            <p class="counsel-entry-foot">QUEZON CITY <span></span> PHILIPPINES</p>
          </aside>
        </section>
        <section class="counsel-trust counsel-wrap" id="practice-overview" tabindex="-1" aria-labelledby="landing-practice-title">
          <div class="counsel-trust-grid">
            <div>
              <p class="counsel-eyebrow"><span></span> THE PRACTICE</p>
              <h2 id="landing-practice-title">Established ${esc(BRAND.established)}.<br>Grounded in Quezon City.</h2>
              <dl class="counsel-facts">
                <div><dt>Managing Partner</dt><dd>${esc(BRAND.managingPartner)}</dd></div>
                <div><dt>Established</dt><dd>${esc(BRAND.established)}</dd></div>
                <div><dt>Email</dt><dd><a href="mailto:${esc(BRAND.email)}">${esc(BRAND.email)}</a></dd></div>
                <div><dt>Telephone</dt><dd><a href="tel:${esc(BRAND.phone.replace(/\s+/g, ""))}">${esc(BRAND.phone)}</a></dd></div>
                <div><dt>Location</dt><dd>${esc(BRAND.location)}</dd></div>
              </dl>
            </div>
            <div>
              <p class="counsel-eyebrow"><span></span> PRACTICE AREAS</p>
              <p class="counsel-section-lede">Select a practice area when submitting a consultation request so counsel can complete an initial conflict review.</p>
              <ul class="counsel-areas">${BRAND.practiceAreas.map((area) => `<li>${esc(area)}</li>`).join("")}</ul>
            </div>
          </div>
        </section>
        <section class="counsel-process" id="intake-process" tabindex="-1" aria-labelledby="landing-process-title">
          <div class="counsel-wrap counsel-process-grid">
            <div><p class="counsel-eyebrow"><span></span> THE FIRST CONVERSATION</p><h2 id="landing-process-title">An informed<br>beginning.</h2><p class="counsel-section-lede">Before representation, counsel must understand the matter and check for conflicts.</p></div>
            <ol class="counsel-steps">${steps.map(([n,title,copy]) => `<li><span class="counsel-index">${n}</span><div><h3>${title}</h3><p>${copy}</p></div></li>`).join("")}</ol>
          </div>
        </section>
        <section class="counsel-wrap counsel-prep" id="intake-preparation" tabindex="-1" aria-labelledby="landing-prep-title">
          <div><p class="counsel-eyebrow"><span></span> PREPARATION</p><h2 id="landing-prep-title">Bring the facts.<br>Keep the details private.</h2><ul class="counsel-checklist"><li>Names of the people and organizations involved</li><li>A brief timeline and relevant dates</li><li>A list of supporting records, without attachments</li></ul></div>
          <div class="counsel-faq"><p class="counsel-eyebrow">FREQUENTLY ASKED</p>${questions.map(([title,copy])=>`<details><summary>${title}${icon("plus")}</summary><p>${copy}</p></details>`).join("")}</div>
        </section>
        ${configurableCredentials.length ? `<div class="counsel-wrap counsel-credentials">${group("Attorney credentials", '<dl class="facts">' + configurableCredentials.map(x => "<div><dt>"+esc(x.label)+"</dt><dd>"+esc(x.value)+"</dd></div>").join("") + "</dl>")}</div>` : ""}
      </main>
      <footer class="counsel-footer"><div class="counsel-wrap"><div><strong>${esc(BRAND.wordmark)}${esc(BRAND.wordmarkPeriod)}</strong><p>${esc(BRAND.location)} · <a href="mailto:${esc(BRAND.email)}">${esc(BRAND.email)}</a> · ${esc(BRAND.phone)}</p></div><div class="counsel-footer-access"><a class="link-btn" href="/privacy.html">Privacy notice (RA 10173)${icon("chevron")}</a> ${accessLink("Client portal", "client")} ${accessLink("Attorney workspace", "today")}</div></div></footer>
    </div>`;
}

export function clientPage(shared = [], { state = "ready", example = [] } = {}) {
  const ready = state === "ready";
  const items = (ready ? [...shared] : []).sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || "")),
  );
  const matters = [...new Set(items.map((x) => x.matterLabel).filter(Boolean))];
  const next = items
    .filter((x) => x.kind === "milestone" && pdate(x.date) >= today())
    .sort((a, b) => pdate(a.date).localeCompare(pdate(b.date)))[0];
  const updates = next ? items.filter((x) => x !== next) : items;
  const label = (x) =>
    x.kind === "fee"
      ? "Fee statement"
      : x.kind === "milestone"
        ? "Date"
        : x.kind === "document"
          ? "Document"
          : "Update";
  const itemIcon = (x) =>
    x.kind === "fee"
      ? "coins"
      : x.kind === "milestone"
        ? "calendar"
        : x.kind === "document"
          ? "files"
          : "mail";
  const update = (x) => `
    <article class="client-entry">
      <div class="client-entry-icon" aria-hidden="true">${icon(itemIcon(x))}</div>
      <div class="client-entry-content">
        <p class="client-entry-meta">${esc(label(x))}${matters.length !== 1 && x.matterLabel ? " · " + esc(x.matterLabel) : ""}</p>
        <h3>${esc(x.title || "Update from your attorney")}</h3>
        ${x.date ? `<p class="client-entry-date"><strong>Confirmed date:</strong> ${esc(dateText(x.date))}</p>` : ""}
        ${x.body ? '<p class="release-copy">' + esc(x.body) + "</p>" : ""}
        ${
          x.kind === "fee" && Array.isArray(x.rows) && x.rows.length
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
            : ""
        }
        <div class="client-entry-foot">
          ${x.created_at ? "<small>Shared " + esc(dateText(x.created_at)) + "</small>" : ""}
          ${x.kind === "document" ? btn("Download document", "download", x.id, false, "export") : ""}
        </div>
      </div>
    </article>`;
  return `
    <div data-surface="client" class="portal calm-client">
      <header class="client-top">
        <div class="client-frame">${brand("CLIENT PORTAL")}${surfaceLink("Attorney profile", "site")}</div>
      </header>
      <main id="content" tabindex="-1" class="client-frame client-main">
        <div class="client-intro">
          ${matters.length === 1 ? '<p class="client-matter-name">' + esc(matters[0]) + "</p>" : ""}
          <h1>Your matter updates</h1>
          <p>Dates, messages and documents your attorney has shared with you.</p>
          <p class="client-notice">${icon("lock")} Live client accounts are not active on this site.</p>
        </div>
        ${!ready ? `
        <section class="client-connection" role="status" aria-label="Client records status">
          <h2>${state === "offline" ? "Saved updates are unavailable" : "Connecting to your shared updates"}</h2>
          <p>${state === "offline" ? "Your saved records were not loaded. They have not been cleared or replaced." : "The portal is open. We are checking which records are released to this recipient."}</p>
          <div class="client-connection-actions">${state === "offline" ? btn("Reconnect", "retry") : ""}${btn("Use temporary workspace", "temporary-workspace", "", true)}</div>
          <p class="client-connection-note">A temporary workspace uses a separate fictional sample and does not change your saved records.</p>
        </section>` : ""}
        ${!ready && example.length ? `
          <section class="client-example" aria-labelledby="client-example-title">
            <p class="eyebrow">FICTIONAL EXAMPLE · NOT YOUR CASE</p>
            <h2 id="client-example-title">How an attorney update appears</h2>
            ${example.slice(0,2).map(x => `<article><h3>${esc(x.title || "Example update")}</h3><p>${esc(x.body || "Example of a message released by counsel.")}</p></article>`).join("")}
            <p class="client-connection-note">This example is read-only and is not a record released to you.</p>
          </section>` : ""}
        ${ready ? `${
          next
            ? `
          <section class="client-next" aria-labelledby="client-next-title">
            <div class="client-next-symbol" aria-hidden="true">${icon("calendar")}</div>
            <div>
              <h2 id="client-next-title">Next confirmed date</h2>
              <strong>${esc(dateText(next.date))}</strong>
              <p>${esc(next.title || "Shared date")}${matters.length !== 1 && next.matterLabel ? " · " + esc(next.matterLabel) : ""}</p>
              ${next.body ? '<p class="release-copy">' + esc(next.body) + "</p>" : ""}
            </div>
          </section>`
            : ""
        }
        <section class="client-history" aria-labelledby="client-history-title">
          <h2 id="client-history-title">${next ? "Other updates" : "Shared with you"}</h2>
          ${
            updates.length
              ? updates.map(update).join("")
              : `
            <div class="client-empty">${icon("mail")}<div><h3>${next ? "No other updates yet." : "No items have been shared with you."}</h3><p>${next ? "New documents and messages will appear below your confirmed date." : "Updates, dates and documents appear here only after your attorney shares them."}</p></div></div>`
          }
        </section>` : ""}
      </main>
      <footer class="client-footer"><div class="client-frame"><span>${icon("lock")} ${ready ? "Only items approved for the selected recipient are shown." : "No saved client records are displayed until verified."}</span>${sampleNav()}</div></footer>
    </div>`;
}
