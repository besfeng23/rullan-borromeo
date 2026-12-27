/** Safe UI primitives shared by the three local surfaces. */
export const el = (id) => document.getElementById(id);
import { BRAND } from "../brand.js";
export const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const paths = {
  menu: "M4 6h16 M4 12h16 M4 18h16",
  tasks: "M19 8v12H4V4h12 M7 11l4 4L21 5",
  spark:
    "M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z M19 2v5 M16.5 4.5h5",
  coins:
    "M3 7a9 4 0 1 0 18 0 9 4 0 1 0-18 0 M3 7v5a9 4 0 0 0 18 0V7 M3 12v5a9 4 0 0 0 18 0v-5",
  bolt: "M13 2 3 14h8l-1 8L21 10h-8z",
  video: "M3 5h12v14H3z M15 9l6-3v12l-6-3",
  flag: "M5 22V3h14l-3 5 3 5H5",
  paper: "M6 2h9l5 5v15H6z M14 2v6h6 M9 12h8 M9 16h8",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2",
  scan: "M8 4H4v4 M16 4h4v4 M4 16v4h4 M20 16v4h-4 M7 12h10",
  bell: "M6 10a6 6 0 1 1 12 0v5l2 3H4l2-3z M10 21h4",
  panel: "M3 4h18v16H3z M15 4v16",
  left: "m15 6-6 6 6 6",
  minus: "M5 12h14",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3",
  home: "M3 10.5 12 3l9 7.5V21H3z M9 21v-7h6v7",
  inbox: "M4 4h16l2 12v4H2v-4z M2 16h6l2 3h4l2-3h6",
  brief: "M3 7h18v14H3z M8 7V3h8v4 M3 12l9 3 9-3",
  calendar: "M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18",
  files: "M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h8",
  users:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8",
  search: "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14 M15 15l6 6",
  plus: "M12 5v14 M5 12h14",
  chevron: "m9 6 6 6-6 6",
  check: "m4 12 5 5L20 6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M12 7v5l3 2",
  globe:
    "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M3 12h18 M12 3c-5 5-5 13 0 18 5-5 5-13 0-18",
  shield: "M12 2 3 6v6c0 5 4 8 9 10 5-2 9-5 9-10V6z M8 12l3 3 5-6",
  arrow: "M4 12h15 M13 6l6 6-6 6",
  back: "M20 12H5 M11 6l-6 6 6 6",
  more: "M4 12h1 M11 12h1 M18 12h1",
  folder: "M3 6h7l2 2h9v13H3z",
  note: "M4 3h16v18H4z M8 8h8 M8 12h8 M8 16h5",
  export: "M12 3v12 M7 10l5 5 5-5 M3 16v5h18v-5",
  refresh: "M20 8a8 8 0 1 0 1 7 M20 3v5h-5",
  mail: "M3 5h18v14H3z M3 6l9 7 9-7",
  settings: "M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6",
};
export function icon(n) {
  return (
    '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="' +
    (paths[n] || paths.note) +
    '"/></svg>'
  );
}
export const btn = (label, act, id = "", primary = false, ic = "") =>
  '<button type="button" class="btn' +
  (primary ? " primary" : "") +
  '" data-act="' +
  esc(act) +
  '" data-id="' +
  esc(id) +
  '">' +
  (ic ? icon(ic) : "") +
  "<span>" +
  esc(label) +
  "</span></button>";
export const ibtn = (label, act, ic, id = "") =>
  '<button type="button" class="icon-btn" data-act="' +
  esc(act) +
  '" data-id="' +
  esc(id) +
  '" aria-label="' +
  esc(label) +
  '" title="' +
  esc(label) +
  '">' +
  icon(ic) +
  "</button>";
export const link = (label, act, id = "", ic = "chevron") =>
  '<button type="button" class="link-btn" data-act="' +
  esc(act) +
  '" data-id="' +
  esc(id) +
  '">' +
  esc(label) +
  (ic ? icon(ic) : "") +
  "</button>";
export const tag = (text, tone = "") =>
  '<span class="tag ' + esc(tone) + '">' + esc(text) + "</span>";
export const empty = (s, secondary = "") =>
  '<div class="empty"><strong>' +
  esc(s) +
  "</strong>" +
  (secondary ? "<p>" + esc(secondary) + "</p>" : "") +
  "</div>";
export const heading = (eyebrow, title, actions = "", sub = "") =>
  '<header class="page-head"><div><p class="eyebrow">' +
  esc(eyebrow) +
  "</p><h1>" +
  esc(title) +
  "</h1>" +
  (sub ? '<p class="subtitle">' + esc(sub) + "</p>" : "") +
  "</div>" +
  (actions ? '<div class="actions">' + actions + "</div>" : "") +
  "</header>";
export const group = (title, body, action = "", meta = "") =>
  '<section class="group"><header class="group-head"><div>' +
  (meta ? '<p class="eyebrow">' + esc(meta) + "</p>" : "") +
  "<h2>" +
  esc(title) +
  "</h2></div>" +
  action +
  "</header>" +
  body +
  "</section>";
export const row = (title, detail, action = "", leading = "", end = "") =>
  '<div class="row-record">' +
  (leading ? '<div class="row-leading">' + leading + "</div>" : "") +
  '<div class="row-copy"><strong>' +
  esc(title) +
  "</strong>" +
  (detail ? "<small>" + esc(detail) + "</small>" : "") +
  "</div>" +
  (end ? '<div class="row-end">' + end + "</div>" : "") +
  action +
  "</div>";
export const choice = (label, name, options, val = "", required = true) =>
  '<label class="field">' +
  esc(label) +
  '<select name="' +
  esc(name) +
  '" ' +
  (required ? "required" : "") +
  ">" +
  options
    .map((x) => (Array.isArray(x) ? x : [x, x]))
    .map(
      ([v, l]) =>
        '<option value="' +
        esc(v) +
        '"' +
        (v === val ? " selected" : "") +
        ">" +
        esc(l) +
        "</option>",
    )
    .join("") +
  "</select></label>";
export const field = (
  label,
  name,
  {
    type = "text",
    val = "",
    required = true,
    max = 180,
    hint = "",
    placeholder = "",
    min,
    step,
  } = {},
) =>
  '<label class="field">' +
  esc(label) +
  (type === "textarea"
    ? '<textarea name="' +
      esc(name) +
      '" maxlength="' +
      Number(max) +
      '" ' +
      (required ? "required" : "") +
      ' placeholder="' +
      esc(placeholder) +
      '">' +
      esc(val) +
      "</textarea>"
    : '<input name="' +
      esc(name) +
      '" type="' +
      esc(type) +
      '" maxlength="' +
      Number(max) +
      '" value="' +
      esc(val) +
      '" ' +
      (required ? "required" : "") +
      ' placeholder="' +
      esc(placeholder) +
      '"' +
      (min != null ? ' min="' + esc(min) + '"' : "") +
      (step != null ? ' step="' + esc(step) + '"' : "") +
      ">") +
  (hint ? "<small>" + esc(hint) + "</small>" : "") +
  "</label>";
export const check = (label, name, required = false, checked = false) =>
  '<label class="check"><input type="checkbox" name="' +
  esc(name) +
  '" ' +
  (required ? "required " : "") +
  (checked ? "checked" : "") +
  "><span>" +
  esc(label) +
  "</span></label>";
export const note = (s) =>
  '<div class="notice">' + icon("shield") + "<p>" + esc(s) + "</p></div>";
export const tabs = (items, selected, act, label) =>
  '<div class="tabs" role="group" aria-label="' +
  esc(label) +
  '">' +
  items
    .map(
      ([id, name]) =>
        '<button type="button" data-act="' +
        esc(act) +
        '" data-id="' +
        esc(id) +
        '" aria-pressed="' +
        (id === selected) +
        '">' +
        esc(name) +
        "</button>",
    )
    .join("") +
  "</div>";
export const pdate = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isFinite(+d) ? d.toISOString().slice(0, 10) : "";
};
export const today = () => {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  return ["year", "month", "day"]
    .map((k) => p.find((x) => x.type === k).value)
    .join("-");
};
export const addDays = (key, n) => {
  const v = new Date(key + "T12:00:00Z");
  if (!Number.isFinite(+v)) return "";
  v.setUTCDate(v.getUTCDate() + Number(n));
  return v.toISOString().slice(0, 10);
};
export const dateText = (v, full = false) => {
  const k = pdate(v);
  return k
    ? new Intl.DateTimeFormat(
        "en-PH",
        full
          ? {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
              timeZone: "UTC",
            }
          : {
              month: "short",
              day: "numeric",
              year: "numeric",
              timeZone: "UTC",
            },
      ).format(new Date(k + "T12:00:00Z"))
    : "No date";
};
export const shortDate = (v) => {
  const k = pdate(v);
  return k
    ? new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }).format(new Date(k + "T12:00:00Z"))
    : "No date";
};
export const timeText = (s) => {
  if (!s) return "";
  const [h, m] = s.split(":").map(Number);
  return (
    (h % 12 || 12) + ":" + String(m).padStart(2, "0") + (h < 12 ? " am" : " pm")
  );
};
export const peso = (n) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(
    Number(n || 0) / 100,
  );
export const fullName = BRAND.firmName;
export const primaryNav = [
  ["today", "Desk", "panel"],
  ["matters", "Matters", "folder"],
  ["docket", "Docket", "calendar"],
  ["clients", "Clients", "users"],
];
export const secondaryNav = [
  ["workspace", "Google Workspace", "folder"],
  ["billing", "Billing", "coins"],
  ["research", "Research", "files"],
  ["settings", "Settings", "settings"],
];
export const sampleNav = () =>
  '<button class="sample-control" type="button" data-act="sample"><i aria-hidden="true"></i>' +
  (globalThis.document?.documentElement?.dataset.workspaceStorage === "temporary" ? "Temporary workspace" : "Workspace status") +
  icon("chevron") +
  "</button>";
export const brand = (sub = BRAND.subhead) =>
  '<div class="brand"><span class="monogram" aria-hidden="true">' +
  esc(BRAND.monogram) +
  "<span>" +
  esc(BRAND.wordmarkPeriod) +
  "</span></span><span><strong>" +
  esc(BRAND.firmName) +
  "</strong><small>" +
  esc(sub) +
  "</small></span></div>";
export const sortWork = (arr) =>
  [...arr].sort(
    (a, b) =>
      (pdate(a.due) || "9999").localeCompare(pdate(b.due) || "9999") ||
      String(a.scheduled_start || "99").localeCompare(
        String(b.scheduled_start || "99"),
      ) ||
      a.label.localeCompare(b.label),
  );
export const matterLabel = (m) =>
  m?.file_ref ||
  String(m?.id || "")
    .slice(0, 8)
    .toUpperCase();
export const workState = (w) =>
  w.status === "unconfirmed"
    ? "Proposed"
    : w.status === "confirmed"
      ? "Confirmed"
      : w.status === "done"
        ? "Completed"
        : w.status === "open"
          ? "Open"
          : w.status;
export const kindName = (k) =>
  ({
    task: "Task",
    callback: "Callback",
    hearing: "Hearing",
    appointment: "Appointment",
    deadline: "Deadline",
    note: "Internal note",
    contact: "Contact",
    folder: "Physical file",
    document: "Document",
    milestone: "Milestone",
    fee: "Fee statement",
    update: "Update",
  })[k] ||
  k ||
  "Update";
export function intakeState(i) {
  return i.converted
    ? "Matter opened"
    : i.conflict === "decline" || i.engagement === "declined"
      ? "Declined"
      : i.conflict === "hold"
        ? "On hold"
        : i.conflict === "clear"
          ? i.engagement === "approved"
            ? "Ready to open"
            : "Engagement review"
          : "Conflict review";
}
export function download(name, mime, data) {
  const u = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement("a");
  a.href = u;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1200);
}
paths.x = "M6 6l12 12 M18 6 6 18";
