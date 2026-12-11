import { btn, empty, esc, heading, icon, link } from "./kit.js";
import { googleReference, workspaceKind } from "./google-links.js";

export async function workspaceRead() {
  try {
    const r = await fetch("/api/google-workspace?op=overview", {
      cache: "no-store",
      credentials: "same-origin",
    });
    const d = await r.json();
    return r.ok && typeof d?.state === "string" ? d : { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}
export async function workspaceSignOut() {
  const r = await fetch("/api/google-workspace?op=disconnect", {
    method: "POST",
    credentials: "same-origin",
  });
  if (!r.ok) throw Error("Could not end the Google Workspace session.");
}
export async function workspaceWriteRequest(kind, fields) {
  const r = await fetch("/api/google-workspace?op=write", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...fields, kind }),
  });
  const d = await r.json().catch(() => ({ state: "result_not_verified" }));
  if (!r.ok || !["created", "draft_saved"].includes(d.state)) {
    throw Error(
      {
        invalid_details: "Check the fields and dates.",
        permission_missing:
          "Google did not grant this permission to your account.",
        signed_out: "Reconnect your office Google account.",
        session_expired: "Your Google session expired. Reconnect before continuing.",
        result_not_verified:
          "Could not verify the result in Google. Check there before retrying.",
      }[d.state] || "This action is not available.",
    );
  }
  return d;
}
export function workspaceResultLink(kind, url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return "";
  }
  if (u.username || u.password) return "";
  if (kind === "document") return googleReference(url)?.url || "";
  if (
    kind === "event" &&
    u.origin === "https://calendar.google.com" &&
    u.pathname === "/calendar/"
  )
    return u.href;
  if (
    kind === "draft" &&
    u.origin === "https://mail.google.com" &&
    u.pathname === "/mail/u/0/" &&
    u.hash === "#drafts"
  )
    return u.href;
  return "";
}
const connectHref = (purpose = "identity") =>
  "/api/google-workspace?op=connect&amp;surface=reference&amp;purpose=" + encodeURIComponent(purpose);
const connectLink = (purpose, label) =>
  '<a class="link-btn" href="' + connectHref(purpose) + '">' + esc(label) + "</a>";
const native = {
  drive: ["Google Drive", "https://drive.google.com/", "folder"],
  calendar: ["Google Calendar", "https://calendar.google.com/", "calendar"],
  inbox: ["Gmail", "https://mail.google.com/", "mail"],
  contacts: ["Google Contacts", "https://contacts.google.com/", "users"],
  tasks: ["Google Tasks", "https://calendar.google.com/calendar/u/0/r/tasks", "tasks"],
};
const anchor = (label, href) =>
  '<a class="link-btn" href="' +
  esc(href) +
  '" target="_blank" rel="noopener noreferrer">' +
  esc(label) +
  icon("chevron") +
  "</a>";
const nativeLink = (key, value) => {
  if (key === "drive") return googleReference(value)?.url || native.drive[1];
  if (key === "contacts" || key === "tasks") return native[key][1];
  let u;
  try {
    u = new URL(value);
  } catch {
    return native[key][1];
  }
  if (u.username || u.password) return native[key][1];
  if (
    key === "calendar" &&
    u.origin === "https://calendar.google.com" &&
    /^\/calendar\//.test(u.pathname)
  )
    return u.href;
  if (
    key === "inbox" &&
    u.origin === "https://mail.google.com" &&
    /^\/mail\/[\w/]+$/.test(u.pathname) &&
    /^#inbox\/[A-Za-z0-9_-]+$/.test(u.hash)
  )
    return u.href;
  return native[key][1];
};
const eventTime = (v) => {
  const date = new Date(v);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "medium",
    ...(String(v).includes("T") ? { timeStyle: "short" } : {}),
  }).format(date);
};
function service(key, data, connected, compact = false) {
  const [label, origin, glyph] = native[key],
    items = Array.isArray(data?.items) ? data.items.slice(0, compact ? 2 : 12) : [];
  const desc = {
    drive:
      "Recent files and folders you can access, including shared drives. Open originals in Google Docs, Sheets or Slides.",
    calendar:
      "Upcoming events from your Google Calendar, shown in Manila time.",
    inbox:
      "Recent inbox senders and subjects. Open a conversation in Gmail to read or reply.",
    contacts:
      "A read-only view of recent contact names and email addresses, when approved by your organization.",
    tasks:
      "Up to 12 incomplete tasks from the first four accessible task lists, when approved by your organization.",
  }[key];
  const error = {
    not_enabled: "This optional service has not been authorized for this office.",
    permission_missing: "Access was not granted for this service.",
    access_restricted:
      "This service is restricted by Google or your organization.",
    session_expired: "Your session expired. Reconnect to refresh it.",
    unavailable: "Google did not return this service. Refresh to try again.",
  }[data?.status];
  const row = (item) => {
    const title =
      key === "drive" ? item.name : key === "inbox" ? item.subject : item.title;
    const meta =
      key === "drive"
        ? [workspaceKind[item.kind], item.sharedDrive ? "Shared drive" : ""]
            .filter(Boolean)
            .join(" · ")
        : key === "inbox"
          ? item.sender
          : key === "contacts"
            ? item.email
            : key === "tasks"
              ? [item.list, item.date ? eventTime(item.date) : "No due date"].filter(Boolean).join(" · ")
              : eventTime(item.date);
    return (
      "<li><div><strong>" +
      esc(title || "Untitled") +
      "</strong><small>" +
      esc(meta) +
      "</small></div>" +
      anchor("Open", nativeLink(key, item.url)) +
      "</li>"
    );
  };
  return (
    '<section class="office-google-service" aria-labelledby="office-google-' +
    key +
    '"><header><span class="office-google-icon">' +
    icon(glyph) +
    '</span><h2 id="office-google-' +
    key +
    '">' +
    label +
    "</h2>" +
    anchor("Open " + label, origin) +
    "</header>" +
    (compact ? "" : "<p>" + desc + "</p>") +
    (connected
      ? error
        ? '<p class="office-google-service-state" role="status">' +
          esc(error) +
          "</p>" + (data?.status === "permission_missing" || data?.status === "session_expired"
            ? connectLink(key, data.status === "session_expired" ? "Reconnect " + label : "Connect " + label)
            : "")
        : items.length
          ? "<ul>" + items.map(row).join("") + "</ul>"
          : empty("Nothing to show here yet.")
      : "") +
    "</section>"
  );
}
export function workspaceDeskFeed(state = { state: "loading" }) {
  if (state.state !== "connected") {
    const message = {
      loading: "Checking the office Google connection…",
      session_expired: "Google access expired. Open Workspace to reconnect.",
      signed_out: "Connect an approved office Google account in Workspace.",
      not_configured: "Office Google authorization is not configured.",
      unavailable: "Google Workspace is unavailable. Open Workspace to retry.",
    }[state.state] || "The office Google connection is unavailable.";
    return '<p class="workday-caption">' + esc(message) + "</p>";
  }
  return '<p class="workday-caption">Live Google records · separate from sample legal records.</p>' +
    '<div class="desk-google-grid">' +
    ["calendar", "inbox", "drive"].map((key) => service(key, state[key], true, true)).join("") +
    "</div>";
}

export function workspaceBoard(state = { state: "loading" }) {
  const condition = state.state,
    connected = condition === "connected";
  const failed = new URLSearchParams(location.search).get("google") === "not-connected";
  let title,
    description,
    actions = "";
  if (connected) {
    title = "Signed in to Google Workspace";
    description =
      "Connected as " +
      state.email +
      ". Your files, calendar, mail and authorized optional services stay in Google.";
    actions =
      btn("Refresh", "google-office-refresh", "", false, "refresh") +
      link("End session", "google-office-end");
    if (failed) description += " The last permission request was not completed.";
  } else if (condition === "session_expired") {
    title = "Your Google connection expired";
    description = "Reconnect your approved office account to resume.";
    actions = connectLink("identity", "Reconnect Google Workspace");
  } else if (condition === "signed_out") {
    title = "Connect your firm’s Google Workspace";
    description = failed
      ? "Google did not authorize an eligible firm account. Nothing was connected."
      : "Sign in with your approved firm account. You can connect individual services when you need them.";
    actions =
      '<a class="btn primary" href="/api/google-workspace?op=connect&amp;surface=reference">Continue with Google</a>';
  } else if (condition === "loading") {
    title = "Checking the connection";
    description = "Looking for your office Workspace session.";
  } else {
    title = "Firm Google Workspace isn’t connected";
    description =
      condition === "not_configured"
        ? "Google sign-in and the office feed are off until this firm authorizes its Workspace account. The links below open Google directly."
        : "The office couldn’t reach the Workspace connection. The links below open Google directly.";
    if (condition !== "not_configured")
      actions = link("Try again", "google-office-refresh");
  }
  const quickActions =
    connected && Array.isArray(state.actions)
      ? (state.availableActions || state.actions)
          .map((k) =>
            ({
              document: "Create Google file",
              event: "Add Calendar event",
              draft: "Save Gmail draft",
            })[k]
              ? !state.actions.includes(k)
                ? connectLink(k, {document: "Enable file creation", event: "Enable event creation", draft: "Enable Gmail drafts"}[k])
                : btn(
                  {
                    document: "Create Google file",
                    event: "Add Calendar event",
                    draft: "Save Gmail draft",
                  }[k],
                  "google-office-write",
                  k,
                  false,
                  "plus",
                )
              : "",
          )
          .join("")
      : "";
  return (
    '<div class="office-google-page">' +
    heading("Office tools", "Google Workspace") +
    '<section class="office-google-banner" aria-label="Google Workspace connection"><div><h2>' +
    esc(title) +
    "</h2><p>" +
    esc(description) +
    '</p></div><div class="office-google-banner-actions">' +
    actions +
    "</div></section>" +
    (quickActions
      ? '<div class="office-google-banner-actions office-google-quick" aria-label="Create in Google Workspace">' +
        quickActions +
        "</div>"
      : "") +
    '<div class="office-google-grid">' +
    Object.keys(native)
      .map((key) => service(key, state[key], connected))
      .join("") +
    "</div></div>"
  );
}
