import { demoCall, useTemporaryWorkspace, workspaceStorageMode } from "/assets/demo-transport.js?v=practice-17";
import startupModel from "/assets/demo/startup-model.js?v=practice-17";
import startupClient from "/assets/demo/startup-client.js?v=practice-17";
import {
  el,
  esc,
  icon,
  btn,
  link,
  empty,
  row,
  tag,
  choice,
  field,
  check,
  note,
  primaryNav,
  secondaryNav,
  dateText,
  today,
  pdate,
  shortDate,
  timeText,
  addDays,
  matterLabel,
  kindName,
  workState,
  intakeState,
  download,
} from "./ui/kit.js";
import { close, sheet, palette } from "./ui/overlays.js";
import {
  renderDraft,
  editorTools,
  editField,
  bindEditor,
} from "./ui/editor.js";
import {
  officeShell,
  desk,
  matterPage,
  matterList,
  docket,
  clients,
  collections,
  publicPage,
  clientPage,
  titleFor,
  findDoc,
  intakeOwnerLabel,
} from "./ui/pages.js";
import { practicePage, practiceAction } from "./ui/practice.js";
import {
  workspaceBoard,
  workspaceDeskFeed,
  workspaceRead,
  workspaceSignOut,
  workspaceWriteRequest,
  workspaceResultLink,
} from "./ui/workspace.js";
let googleOffice = { state: "loading" };
let googleExpiryTimer;
let bootstrapActive = false, bootstrapError = false, pendingContext = null, officeLoading = false;
const readOnlyActions = new Set([
  "nav", "surface", "phone-nav", "phone-nav-close", "matter", "matter-back",
  "matter-tab", "clients-tab", "calendar-mode", "calendar-day", "calendar-today",
  "shift", "search", "close", "public-jump", "retry", "temporary-workspace"
]);
function initialContext() {
  if (!pendingContext) {
    const promise = session("context");
    pendingContext = promise;
    promise.then(() => { if (pendingContext === promise) pendingContext = null; },
      () => { if (pendingContext === promise) pendingContext = null; });
  }
  return pendingContext;
}
const s = {
  route: "today",
  selected: "",
  matterTab: "brief",
  clientsTab: "inquiries",
  calendar: "day",
  day: today(),
  kind: "",
  docketStatus: "all",
  filter: "",
  researchFilter: "",
  document: "",
  files: new Map(),
  listScroll: 0,
};
let model = {},
  ctx = null,
  profile = {},
  clientShared = [],
  clientConnection = "idle",
  surface = "loading",
  routeToken = 0,
  recording = false,
  timer;
const activeRoutes = [
  "today",
  "matters",
  "matter",
  "docket",
  "clients",
  "documents",
  "notes",
  "releases",
  "billing",
  "workspace",
  "research",
  "settings",
  "site",
  "client",
];
const referencePortal = () => ["localhost","127.0.0.1","[::1]"].includes(location.hostname) ||
  new URLSearchParams(location.search).get("workspace") === "reference";
function readRoute() {
  const [original, raw = ""] = location.hash.slice(1).split("/");
  let r = original || "site",
    id = raw;
  if (r === "calendar") {
    r = "docket";
    s.calendar = "week";
  } else if (r === "tasks") {
    r = "docket";
    s.calendar = "tasks";
  } else if (r === "intake") {
    r = "clients";
    s.clientsTab = "inquiries";
  }
  if (!activeRoutes.includes(r)) r = "today";
  if (r === "matter" && s.selected !== id) {
    s.matterTab = "brief";
    s.document = "";
  }
  s.route = r;
  s.selected = r === "matter" ? id : "";
}
function move(r, id = "", replace = false) {
  if (r === "client" && !referencePortal()) { location.assign("/portal.html#client"); return; }
  if (![...activeRoutes, "calendar", "tasks", "intake"].includes(r)) return;
  close();
  if (s.route === "matters") s.listScroll = window.scrollY;
  const dest = "#" + r + (r === "matter" ? "/" + encodeURIComponent(id) : "");
  if (location.hash !== dest)
    history[replace ? "replaceState" : "pushState"](
      { localPractice: true },
      "",
      dest,
    );
  readRoute();
  window.scrollTo(0, 0);
  const pending = load();
  // Navigation through the static sample must not wait for a stalled worker.
  return bootstrapActive || (surface === "client" && clientConnection === "connecting") ? undefined : pending;
}
function flash(text, error = false) {
  const t = el("toast");
  t.textContent = text;
  t.className = error ? "show error" : "show";
  clearTimeout(timer);
  timer = setTimeout(() => {
    t.className = "";
  }, 5000);
}
const action = (op, data) => demoCall("action", { ...data, op });
const protectedPreviewHost = "";
const localHost = () =>
  ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ||
  (location.protocol === "https:" &&
    location.hostname === protectedPreviewHost);
const clearFiles = () => {
  for (const list of s.files.values())
    for (const f of list) URL.revokeObjectURL(f.url);
  s.files.clear();
};
async function session(path) {
  try {
    return await demoCall(path);
  } catch (e) {
    if (e.status !== 401) throw e;
    clearFiles();
    try {
      await demoCall("start");
    } catch (startError) {
      // A fresh session has no user-created records. Never replay writes or replace an existing session.
      if (startError.code !== "storage_unavailable" || workspaceStorageMode() === "temporary") throw startError;
      useTemporaryWorkspace();
      await demoCall("start");
    }
    return await demoCall(path);
  }
}
function render() {
  document.documentElement.dataset.workspaceStorage = workspaceStorageMode();
  document.documentElement.dataset.workspaceConnection = bootstrapError ? "offline" : (bootstrapActive || officeLoading) ? "connecting" : "ready";
  if (surface === "public") el("app").innerHTML = publicPage(profile, { reference:referencePortal() });
  else if (surface === "client") {
    document.documentElement.dataset.clientConnection = clientConnection;
    el("app").innerHTML = clientPage(clientShared, { state: clientConnection, example: startupClient });
  }
  else if (surface === "office") {
    const view =
      s.route === "workspace"
        ? workspaceBoard(googleOffice)
        : s.route === "today"
          ? desk(model, googleOffice)
          : ["matters", "matter"].includes(s.route)
            ? matterPage(model, s)
            : s.route === "docket"
              ? docket(model, s)
              : s.route === "clients"
                ? clients(model, s)
                : ["documents", "notes", "releases"].includes(s.route)
                  ? collections(model, s)
                  : practicePage(model, s);
    const markup=officeShell(view,s),existing=el("app").querySelector('[data-surface="office"]');
    // A data refresh must not detach an open mobile navigation panel.
    if(existing?.dataset.route===s.route && el("phone-nav")?.open){
      const t=document.createElement("template");t.innerHTML=markup;
      el("content").replaceWith(t.content.querySelector("#content"));
    }else{
      closePhoneNavigation(false);el("app").innerHTML=markup;
      el("app").querySelector('[data-surface="office"]').dataset.route=s.route;
    }
    if (bootstrapActive) {
      const status = document.createElement("section");
      status.className = "startup-record-status";
      status.setAttribute("role", "status");
      status.innerHTML = '<div><strong>' + (bootstrapError ? "Sample records · offline" : "Sample records · connecting") +
        '</strong><p>' + (bootstrapError ? "Saved records could not be loaded. They remain untouched. You can browse the sample; changes are disabled." :
          "The workspace is open. Your saved records are loading; editing will be available after they connect.") +
        '</p></div><div class="startup-record-actions">' +
        (bootstrapError ? btn("Reconnect", "retry") : "") +
        btn("Use temporary workspace", "temporary-workspace") + '</div>';
      el("content")?.prepend(status);
      for (const node of el("app").querySelectorAll("[data-act]")) {
        if (!readOnlyActions.has(node.dataset.act)) {
          node.setAttribute("aria-disabled", "true");
          if (node.tagName === "BUTTON") node.disabled = true;
        }
      }
    }
    if (model.practice?.mode === "firm") {
      const label = document.querySelector(".identity small");
      if (label)
        label.textContent = model.practice.firmName || "Partnership preview";
    }
  }
  document.title = surface === "public" && !referencePortal() ? "Rullan-Borromeo Law · Considered counsel" : titleFor(s.route) + " · Practice workspace";
}
async function load({ retry = false } = {}) {
  clearTimeout(googleExpiryTimer);
  const token = ++routeToken,
    route = s.route;
  if (route === "client" && !referencePortal()) { location.replace("/portal.html#client"); return; }
  officeLoading = !["site","client"].includes(route);
  if(officeLoading)document.documentElement.dataset.workspaceConnection="connecting";
  googleOffice = { state: "loading" };
  if (retry) bootstrapError = false;
  try {
    if (!localHost()) {
      surface = "blocked";
      el("app").innerHTML =
        '<main id="content" class="loading" tabindex="-1"><strong>Private preview only</strong><p>Open the protected practice review link.</p></main>';
      return;
    }
    if (route === "site") {
      bootstrapActive = false;
      bootstrapError = false;
      surface = "public";
      model = {};
      ctx = null;
      clientShared = [];
      profile = {};
      clearFiles();
      render();
      if (!referencePortal()) return;
      // The fictional reference remains usable even if the local sample engine fails.
      // Preserve explicitly published credential settings when available.
      void (async () => {
        try {
          await initialContext();
          if (token !== routeToken) return;
          const p = await demoCall("public-profile");
          if (token !== routeToken || surface !== "public") return;
          profile = p;
          if (p.credentialsOptIn || (p.mode === "firm" && p.displayName && p.displayName !== "Atty. Rudeza Sheena A. Calibugan")) render();
        } catch { /* public identity is already rendered; no private fallback data */ }
      })();
      return;
    }
    // Get context, switch to the desired boundary, then load the projected model. Never fetch an office model for a public or client route.
    const role = route === "client" ? "client" : "lawyer";
    if (role === "lawyer" && (!ctx || bootstrapActive || surface !== "office")) {
      // Only fictional build-time records are displayed before the session loads.
      // Never present an office model on the public or client surface.
      bootstrapActive = true;
      surface = "office";
      model = startupModel;
      clientShared = [];
      googleOffice = { state: "unavailable" };
      render();
      if (bootstrapError) return;
    } else if (role === "client") {
      // Render the client-specific shell immediately. Never reuse an office model,
      // a previously selected recipient, or a cached live release during startup.
      bootstrapActive = false;
      bootstrapError = false;
      model = {};
      ctx = null;
      clientShared = [];
      clearFiles();
      clientConnection = "connecting";
      surface = "client";
      render();
    }
    const before = await initialContext();
    if (token !== routeToken) return;
    if (before.role !== role) {
      clearFiles();
      await demoCall("switch", { role, firm: before.firm });
    }
    if (token !== routeToken) return;
    const context = await demoCall("context");
    if (context.role !== role)
      throw Error("The requested workspace could not be opened.");
    const data = await demoCall("model");
    if (role === "client" && (data?.roles?.length !== 1 || data.roles[0] !== "client" || !Array.isArray(data.shared)))
      throw Error("The recipient's records could not be verified.");
    if (token !== routeToken) return;
    if (bootstrapActive && route === "matter" && !(data.matters || []).some(m => m.id === s.selected)) {
      const fixture = startupModel.matters?.find(m => m.id === s.selected);
      const real = fixture && data.matters?.find(m => m.file_ref === fixture.file_ref);
      s.selected = real?.id || "";
      if (!real) s.route = "matters";
      history.replaceState({ localPractice: true }, "", real ? "#matter/" + encodeURIComponent(real.id) : "#matters");
    }
    bootstrapActive = false;
    bootstrapError = false;
    officeLoading=false;
    ctx = context;
    if (role === "client") {
      model = {};
      clientShared = data.shared;
      clientConnection = "ready";
      surface = "client";
    } else {
      clientShared = [];
      model = data;
      surface = "office";
      googleOffice = { state: "loading" };
    }
    render();
    if (route === "workspace" || route === "today") {
      const updateGoogle = async () => {
        const nextGoogle = await workspaceRead();
        if (token !== routeToken || s.route !== route || surface !== "office") return;
        const display = value => {
          if (token !== routeToken || s.route !== route || surface !== "office") return;
          googleOffice = value;
          if (route === "workspace") render();
          else {
            const feed = el("desk-google-feed");
            if (feed) feed.innerHTML = workspaceDeskFeed(googleOffice);
          }
        };
        display(nextGoogle);
        if (nextGoogle.state === "connected" && Number.isFinite(nextGoogle.expiresAt)) {
          const delay = Math.max(0, nextGoogle.expiresAt * 1000 - Date.now());
          googleExpiryTimer = setTimeout(() => display({state:"session_expired"}), delay);
        }
        const query = new URL(location.href), purpose = query.searchParams.get("googleService");
        if (route === "workspace" && purpose) {
          const target = ["drive","calendar","inbox","contacts","tasks"].includes(purpose)
            ? el("office-google-" + purpose)
            : [...document.querySelectorAll('[data-act="google-office-write"]')].find(button => button.dataset.id === purpose);
          if (target) { target.tabIndex = -1; target.focus(); }
          query.searchParams.delete("googleService");
          history.replaceState(history.state, "", query);
        }
      };
      if (route === "workspace") await updateGoogle();
      else void updateGoogle();
    }
    if (
      route === "matters" &&
      s.listScroll &&
      !matchMedia("(min-width:1024px)").matches
    )
      requestAnimationFrame(() => window.scrollTo(0, s.listScroll));
  } catch (e) {
    if (token !== routeToken) return;
    officeLoading=false;
    if (route === "client") {
      model = {};
      ctx = null;
      clientShared = [];
      clientConnection = "offline";
      surface = "client";
      render();
      return;
    }
    if (bootstrapActive && route !== "site" && route !== "client") {
      bootstrapError = true;
      render();
      return;
    }
    surface = "error";
    model = {};
    clientShared = [];
    el("app").innerHTML =
      '<main class="loading" id="content" tabindex="-1"><strong>This view could not be opened.</strong><p>' +
      esc(e.message) +
      "</p>" +
      btn("Try again", "retry") +
      btn("Open temporary workspace", "temporary-workspace", "", true) +
      '<p>Temporary records are not saved after closing or reloading. Existing saved records are untouched.</p></main>';
  }
}
async function changed(msg) {
  await load();
  if (msg) flash(msg);
}
const mats = () => model.matters || [],
  matOptions = () => mats().map((x) => [x.id, x.title]),
  needMatter = () => {
    if (!mats().length)
      throw Error("Open a matter through reviewed intake first.");
  };
function pickMatter(id) {
  needMatter();
  return choice(
    "Matter",
    "matter",
    matOptions(),
    matOptions().some(([k]) => k === id) ? id : mats()[0].id,
  );
}
const forms = (title, body, submit, handler, extra = {}) =>
  sheet(title, body, { form: true, submit, handler, ...extra });
function requestInfo() {
  const pub = surface === "public",
    request = crypto.randomUUID();
  const explanation =
    "Use fictional details only. The inquiry stays in this browser. Nothing is sent to the attorney, and no appointment or representation is arranged.";
  forms(
    pub ? "Consultation inquiry" : "New inquiry",
    note(explanation) +
      field("Contact name", "name", {
        max: 120,
        placeholder: "Fictional full name",
      }) +
      field("Email address", "email", {
        type: "email",
        max: 160,
        placeholder: "carlos@client.example",
        hint: "Use a reserved .example or .test address.",
      }) +
      field("Other party", "otherParty", {
        required: false,
        max: 180,
        placeholder: "Person or organization, if known",
      }) +
      field("Additional parties", "parties", {
        required: false,
        type: "textarea",
        max: 800,
        hint: "One fictional name per line, up to eight.",
      }) +
      choice("Matter category", "category", [
        "Civil matter",
        "Family matter",
        "Property / land",
        "Estate / succession",
        "Contract / commercial",
        "Other",
      ]) +
      choice("Preferred consultation mode", "mode", [
        "In person",
        "Video",
        "Phone",
        "No preference",
      ]) +
      choice("Preferred contact channel", "contactChannel", [
        "Email",
        "Phone",
        "Video",
      ]) +
      field("Reason for consultation", "summary", {
        type: "textarea",
        max: 600,
        placeholder: "What would you like to discuss?",
      }) +
      check(
        "I’m entering fictional details only, with no confidential information.",
        "consent",
        true,
      ),
    pub ? "Save in this browser" : "Save inquiry",
    async (b) => {
      if (!/^[^@\s]+@[^@\s]+\.(example|test)$/i.test(b.email))
        throw Error("Use a fictional email ending in .example or .test.");
      if (pub) await initialContext();
      const r = await demoCall("inquiry", {
        ...b,
        parties: b.parties
          .split(/\r?\n/)
          .map((v) => v.trim())
          .filter(Boolean),
        consent: !!b.consent,
        notice: "demo-v1",
        request,
      });
      if (pub) {
        sheet(
          "Inquiry saved in this browser",
          '<p class="receipt-marker">' +
            icon("check") +
            'This inquiry has not been sent.</p><p>Local reference:</p><code class="receipt" data-testid="consultation-receipt">' +
            esc(r.receipt) +
            "</code><p>No message was sent to the attorney. No appointment or representation has been arranged.</p>",
          { eyebrow: "Consultation receipt" },
        );
        return false;
      }
      await changed("Inquiry saved to the local review queue.");
      return true;
    },
    { eyebrow: pub ? "Consultation intake" : "Inquiries & conflicts" },
  );
}
function googleOfficeAction(kind) {
  if (!googleOffice.actions?.includes(kind))
    throw Error("This Google action is not available.");
  const ops = {
    document: {
      title: "Create Google file",
      action: "Create in Google Drive",
      body: () =>
        field("File name", "title", { max: 120 }) +
        choice(
          "File type",
          "format",
          [
            ["document", "Google Docs"],
            ["sheets", "Google Sheets"],
            ["slides", "Google Slides"],
          ],
          "document",
        ) +
        note(
          "Creates the file in the firm’s configured Drive folder. It keeps that folder’s existing permissions.",
        ),
      success: "Google file created",
      link: "Open in Google",
    },
    event: {
      title: "Add Calendar event",
      action: "Save to office calendar",
      body: () =>
        field("Event title", "title", { max: 120 }) +
        field("Starts (Manila time)", "start", { type: "datetime-local" }) +
        field("Ends (Manila time)", "end", { type: "datetime-local" }) +
        note(
          "Creates a private event on the configured office calendar. No guests or invitations are added.",
        ),
      success: "Calendar event saved",
      link: "Open Google Calendar",
    },
    draft: {
      title: "Save Gmail draft",
      action: "Save draft in Gmail",
      body: () =>
        field("Recipient", "to", { type: "email", max: 254 }) +
        field("Subject", "subject", { max: 160 }) +
        field("Message", "body", { type: "textarea", max: 6000 }) +
        note("Saves an unsent draft. Nothing is sent."),
      success: "Draft saved; not sent",
      link: "Open Gmail drafts",
    },
  };
  const op = ops[kind];
  const request = crypto.randomUUID().replaceAll("-", "");
  forms(
    op.title,
    op.body(),
    op.action,
    async (b) => {
      const result = await workspaceWriteRequest(kind, { ...b, request });
      const url = workspaceResultLink(kind, result.url);
      sheet(
        op.success,
        url
          ? '<a class="btn primary" href="' +
              esc(url) +
              '" target="_blank" rel="noopener noreferrer">' +
              esc(op.link) +
              "</a>"
          : note("Open Google Workspace to view it."),
        { eyebrow: "Google Workspace" },
      );
      return false;
    },
    { eyebrow: "Google Workspace" },
  );
}
function addGoogleLink(id) {
  const x = mats().find((j) => j.id === id);
  if (!x) throw Error("Matter unavailable.");
  forms(
    "Link a Google file or folder",
    note(
      "Paste a link to an existing Google file or folder. Nothing is copied or shared. Use a non-confidential link while live office accounts are inactive.",
    ) +
      field("File or folder name", "title", { max: 120 }) +
      field("Google link", "url", {
        type: "url",
        max: 1600,
        placeholder: "https://drive.google.com/…",
      }),
    "Save Google link",
    async (b) => {
      await action("google.link.add", {
        matter: x.id,
        title: b.title,
        url: b.url,
      });
      await changed("Google link saved to this matter.");
    },
    { eyebrow: "Google Workspace" },
  );
}
function removeGoogleLink(id) {
  const selected = s.selected || mats()[0]?.id;
  const ref = (model.googleLinks || []).find(
    (d) => d.id === id && d.matter === selected,
  );
  if (!ref) throw Error("This link is no longer available.");
  forms(
    "Remove Google link",
    "<p>Remove <strong>" +
      esc(ref.title) +
      "</strong> from this matter? The original file, folder and its Google permissions will stay unchanged.</p>",
    "Remove link",
    async () => {
      await action("google.link.remove", { matter: ref.matter, id: ref.id });
      await changed("Link removed from the matter.");
    },
    { eyebrow: "Google Workspace" },
  );
}
function intakeFollowup(id) {
  const inquiry = (model.inquiries || []).find(
    (i) => i.id === id && !i.converted,
  );
  if (!inquiry) throw Error("Inquiry unavailable.");
  const owners = model.intakeOwners || [];
  if (!owners.length)
    throw Error("There is no active attorney or coordinator to assign.");
  const initialOwner = owners.some((o) => o.actor === inquiry.followup_owner)
    ? inquiry.followup_owner
    : owners[0].actor;
  forms(
    "Inquiry follow-up",
    '<div class="review-identity"><h3>' +
      esc(inquiry.name) +
      "</h3><p>" +
      esc(intakeState(inquiry)) +
      "</p></div>" +
      choice(
        "Reply owner",
        "owner",
        owners.map((o) => [o.actor, intakeOwnerLabel(o)]),
        initialOwner,
      ) +
      field("Follow-up date", "due", {
        type: "date",
        val: pdate(inquiry.followup_due) || today(),
        required: false,
      }) +
      choice(
        "Reply status",
        "state",
        [
          ["scheduled", "Needs a reply"],
          ["replied", "Reply already sent"],
        ],
        inquiry.followup_state || "scheduled",
      ) +
      note(
        "This saves the office’s next step. It does not send a message, clear a conflict, or approve engagement.",
      ),
    "Save follow-up",
    async (b) => {
      await action("intake.followup", {
        inquiry: id,
        owner: b.owner,
        due: b.due,
        state: b.state,
      });
      await changed(
        b.state === "replied"
          ? "Reply recorded. No message was sent."
          : "Follow-up assigned.",
      );
    },
    { eyebrow: "Client intake" },
  );
}
function review(id) {
  const i = (model.inquiries || []).find((x) => x.id === id);
  if (!i) throw Error("Inquiry unavailable.");
  const m = mats().find((x) => x.inquiry === id);
  if (i.converted) {
    sheet(
      "Reviewed inquiry",
      row(i.name, "Matter opened") +
        note("Conflict rationale remains internal."),
      {
        footer: m
          ? btn("Open matter", "matter", m.id, true)
          : btn("Done", "close"),
      },
    );
    return;
  }
  const approved = i.conflict === "clear" && i.engagement === "approved";
  forms(
    "Review inquiry",
    '<div class="review-identity"><p class="eyebrow">Attorney review</p><h3>' +
      esc(i.name) +
      "</h3>" +
      tag(intakeState(i), "warm") +
      "<p>" +
      esc(i.summary) +
      "</p><small>" +
      esc([i.email, i.category, i.mode].filter(Boolean).join(" · ")) +
      '</small></div><section class="party-search"><h3>Check both sides</h3><p>' +
      esc(
        [i.name, i.other_party, ...(Array.isArray(i.parties) ? i.parties : [])]
          .filter(Boolean)
          .join(" · "),
      ) +
      "</p>" +
      field("Party or name", "term", {
        required: false,
        val: i.other_party || i.name,
      }) +
      btn("Search parties", "conflict-search", id, false, "search") +
      '<div id="conflict-results" role="status"></div></section>' +
      choice(
        "Conflict decision",
        "outcome",
        [
          ["hold", "Hold for review"],
          ["clear", "Clear after review"],
          ["decline", "Decline"],
        ],
        i.conflict || "hold",
      ) +
      field("Attorney rationale", "rationale", {
        type: "textarea",
        max: 1200,
        hint: "For the office record only. A search is not a clearance.",
      }) +
      check("Approve engagement after this clearance", "approve") +
      field("Engagement rationale", "engagementRationale", {
        type: "textarea",
        required: false,
        max: 1200,
        hint: "Required when approving engagement.",
      }),
    "Save review",
    async (b) => {
      if (b.approve && (b.outcome !== "clear" || !b.engagementRationale.trim()))
        throw Error(
          "Record clearance and a separate engagement rationale before approving.",
        );
      await action("conflict.record", {
        inquiry: id,
        outcome: b.outcome,
        rationale: b.rationale,
      });
      if (b.approve)
        await action("engagement.record", {
          inquiry: id,
          outcome: "approved",
          rationale: b.engagementRationale,
        });
      await changed("Attorney review saved.");
      if (b.approve) {
        review(id);
        return false;
      }
    },
    {
      id: "review-form",
      eyebrow: "Inquiries & conflicts",
      footer:
        (approved ? btn("Open matter", "convert", id, true, "folder") : "") +
        btn("Cancel", "close") +
        '<button class="btn ' +
        (approved ? "" : "primary") +
        '" type="submit">Save review</button>',
    },
  );
}
async function conflictSearch(id) {
  const f = el("review-form");
  if (!f) return;
  const input = f.querySelector('[name="term"]'),
    out = el("conflict-results");
  const term = input.value.trim();
  if (term.length < 2) {
    out.textContent = "Enter at least two characters.";
    input.focus();
    return;
  }
  try {
    const r = await action("conflict.search", { inquiry: id, term });
    const values = r.candidates || [];
    out.innerHTML = values.length
      ? "<strong>Potential matches · " +
        values.length +
        "</strong>" +
        values
          .map(
            (r) =>
              "<p>" +
              esc(r.name) +
              (r.other_party ? " · " + esc(r.other_party) : "") +
              "</p>",
          )
          .join("")
      : "<p>No matching records. Attorney review is still required.</p>";
  } catch (e) {
    out.textContent = e.message;
  }
}
function convert(id) {
  forms(
    "Open a matter",
    field("Matter title", "title", { max: 160 }) +
      note("Requires the latest attorney clearance and engagement approval."),
    "Create matter",
    async (b) => {
      const x = await action("matter.convert", { inquiry: id, title: b.title });
      await move("matter", x.matter);
      flash("Matter opened.");
    },
  );
}
const dateKinds = ["deadline", "hearing", "appointment"];
function deadline(id, existing) {
  const revise = !!existing;
  const title = revise ? "Revise proposed date" : "Add Deadline";
  const dates = (model.work || []).filter(
    (w) =>
      w.due &&
      ["hearing", "deadline", "appointment"].includes(w.kind) &&
      (!existing || w.matter === existing.matter),
  );
  const anchors = [["", "Enter an anchor manually"]];
  forms(
    title,
    (revise
      ? '<p class="matter-context">' + esc(existing.label) + "</p>"
      : pickMatter(id) + field("Description", "label", { max: 400 })) +
      field("Source or reference", "source", {
        val: existing?.source || "",
        max: 300,
      }) +
      '<details class="helper"><summary>Date helper</summary><p>Count calendar days from a specific order, hearing or pre-trial. This does not calculate a legal deadline.</p>' +
      choice("Recorded anchor", "anchorRecord", anchors, "", false) +
      choice("Anchor type", "anchorType", ["Order", "Hearing", "Pre-trial"]) +
      field("Anchor date", "anchor", { type: "date", required: false }) +
      field("Calendar-day offset", "offset", {
        type: "number",
        val: "0",
        required: false,
        step: "1",
      }) +
      btn("Use calculated date", "compute-date") +
      "</details>" +
      field("Proposed due date", "due", {
        type: "date",
        val: pdate(existing?.due),
      }) +
      (!revise
        ? field("Working checklist (one item per line)", "checklist", {
            type: "textarea",
            required: false,
            max: 1200,
          }) +
          field("Next step", "next_step", {
            type: "textarea",
            required: false,
            max: 1000,
          })
        : "") +
      note(
        "Verify the date against the source and local holidays. A proposed date is not a confirmed milestone.",
      ),
    revise ? "Save revised proposal" : "Save proposed deadline",
    async (b) => {
      if (revise) {
        await action("work.revise", {
          matter: existing.matter,
          id: existing.id,
          expected: existing.status,
          expectedDue: pdate(existing.due),
          source: b.source,
          due: b.due,
          scheduled_start: existing.scheduled_start?.slice(0, 5),
          scheduled_end: existing.scheduled_end?.slice(0, 5),
        });
      } else {
        await action("work.add", {
          kind: "deadline",
          matter: b.matter,
          label: b.label,
          source: b.source,
          due: b.due,
          checklist: b.checklist,
          next_step: b.next_step,
        });
      }
      await changed("Proposed date saved for confirmation.");
    },
    {
      onMount: (d) => {
        const record = d.querySelector('[name="anchorRecord"]'),
          selected = d.querySelector('[name="matter"]'),
          anchor = d.querySelector('[name="anchor"]');
        const eligible = () =>
          dates.filter(
            (w) => w.matter === (existing?.matter || selected?.value),
          );
        const update = () => {
          anchor.value = "";
          record.replaceChildren(
            new Option("Enter an anchor manually", ""),
            ...eligible().map(
              (w) =>
                new Option(
                  w.label +
                    " · " +
                    shortDate(w.due) +
                    (w.status === "unconfirmed" ? " · proposed" : ""),
                  w.id,
                ),
            ),
          );
        };
        update();
        if (selected) selected.onchange = update;
        record.onchange = () => {
          const a = eligible().find((w) => w.id === record.value);
          anchor.value = a ? pdate(a.due) : "";
        };
      },
    },
  );
}
function workForm(id, k = "task") {
  forms(
    k === "note" ? "Record a matter note" : "Add work item",
    pickMatter(id) +
      choice(
        "Type",
        "kind",
        [
          "task",
          "hearing",
          "appointment",
          "callback",
          "note",
          "contact",
          "folder",
        ].map((x) => [x, kindName(x)]),
        k,
      ) +
      field("Description", "label", { max: 400 }) +
      field("Source or reference", "source", {
        required: false,
        max: 300,
        hint: "Required for hearings, appointments, deadlines and physical folders.",
      }) +
      field("Date", "due", { type: "date", required: false }) +
      '<div class="field-pair">' +
      field("Start time", "scheduled_start", {
        type: "time",
        required: false,
      }) +
      field("End time", "scheduled_end", { type: "time", required: false }) +
      "</div>" +
      field("Working checklist (one item per line)", "checklist", {
        type: "textarea",
        required: false,
        max: 1200,
      }) +
      field("Next step", "next_step", {
        type: "textarea",
        required: false,
        max: 1000,
      }),
    "Save work item",
    async (b) => {
      await action("work.add", b);
      await changed("Work item saved.");
    },
  );
}
function workDetail(id, confirm = false) {
  const w = (model.work || []).find((x) => x.id === id);
  if (!w) throw Error("Work item unavailable.");
  const info =
    '<div class="review-identity"><p class="eyebrow">' +
    esc(kindName(w.kind)) +
    "</p><h3>" +
    esc(w.label) +
    "</h3>" +
    tag(workState(w), w.status === "unconfirmed" ? "warm" : "") +
    '</div><dl class="facts"><div><dt>Source</dt><dd>' +
    esc(w.source || "Not recorded") +
    "</dd></div><div><dt>Date</dt><dd>" +
    esc(w.due ? dateText(w.due) : "Not dated") +
    "</dd></div>" +
    (w.scheduled_start
      ? "<div><dt>Time</dt><dd>" +
        esc(timeText(w.scheduled_start) + " – " + timeText(w.scheduled_end)) +
        "</dd></div>"
      : "") +
    "</dl>";
  if (w.status === "unconfirmed") {
    forms(
      "Confirm proposed date",
      info +
        btn("Revise proposal", "revise-date", id) +
        check(
          "I have reviewed the source and due date, including applicable local holidays.",
          "confirmed",
          true,
        ),
      "Confirm date",
      async () => {
        await action("work.update", {
          matter: w.matter,
          id,
          expected: w.status,
          expectedDue: pdate(w.due),
          expectedSource: w.source,
        });
        await changed("Date confirmed by the attorney.");
      },
      { eyebrow: "Attorney review" },
    );
    return;
  }
  const checks = Array.isArray(w.checklist) ? w.checklist : [];
  sheet(
    "Work item details",
    info +
      (w.next_step ? "<p>" + esc(w.next_step) + "</p>" : "") +
      (checks.length
        ? "<h3>Working checklist</h3>" +
          checks
            .map(
              (c, i) =>
                '<button class="checkline" data-act="work-check" data-id="' +
                esc(id + ":" + i) +
                '" aria-pressed="' +
                !!c.checked +
                '" ' +
                (w.status === "done" ? "disabled" : "") +
                "><span>" +
                (c.checked ? icon("check") : "") +
                "</span>" +
                esc(c.label) +
                "</button>",
            )
            .join("")
        : "") +
      (dateKinds.includes(w.kind) && w.status === "confirmed"
        ? btn("Revise proposal", "revise-date", id)
        : "") +
      (["task", "callback"].includes(w.kind) && w.status !== "done"
        ? btn("Edit schedule", "reschedule", id)
        : ""),
    {
      footer:
        btn("Open matter", "matter", w.matter) +
        (w.status !== "done" && !["note", "contact"].includes(w.kind)
          ? btn(
              w.kind === "folder"
                ? w.status === "checked out"
                  ? "Return folder"
                  : "Check out folder"
                : "Mark complete",
              "complete-work",
              id,
              true,
              "check",
            )
          : ""),
    },
  );
}
function release(id) {
  needMatter();
  const x = mats().find((v) => v.id === id) || mats()[0];
  const staged = (s.files.get(x.id) || []).filter((d) => d.file);
  const f = (model.workingDocuments || []).filter((d) => d.matter === x.id),
    w = (model.work || []).filter(
      (d) =>
        d.matter === x.id &&
        d.status === "confirmed" &&
        pdate(d.due) &&
        dateKinds.includes(d.kind),
    );
  forms(
    "Release client update",
    '<p class="matter-context">' +
      esc(x.title) +
      "</p>" +
      field("Recipient email", "email", {
        type: "email",
        val: "client@example.test",
        hint: "Use a synthetic .example or .test address.",
      }) +
      choice("Release type", "kind", [
        ["update", "Update"],
        ["document", "Document"],
        ["milestone", "Confirmed milestone"],
        ["fee", "Fee statement"],
      ]) +
      choice(
        "Approved source",
        "sourceId",
        [["", "No source required"]],
        "",
        false,
      ) +
      field("Client-visible title", "title", { required: false, max: 160 }) +
      field("Client-visible matter name", "matterLabel", {
        required: false,
        max: 120,
        hint: "Optional. This is not taken from the private matter file.",
      }) +
      field("Client-visible stage", "stage", { required: false, max: 100 }) +
      field("Client-visible text", "body", {
        type: "textarea",
        max: 1200,
        hint: "Write only what this specific recipient may see. Internal records and payment proofs are not copied.",
      }) +
      "<div data-fee-options hidden>" +
      check(
        "Include a snapshot of approved and paid rows: category, amount and status only.",
        "includeApprovedRows",
      ) +
      "</div>" +
      check(
        "I approve this text and any selected file or fee rows for this recipient.",
        "approved",
        true,
      ),
    "Release update",
    async (b) => {
      let attachment;
      if (b.kind === "document" && b.sourceId?.startsWith("staged:")) {
        const f = staged.find((d) => d.id === b.sourceId.slice(7));
        if (!f?.file)
          throw Error("Reattach this synthetic source and review it first.");
        const data = await new Promise((ok, fail) => {
          const reader = new FileReader();
          reader.onload = () => ok(reader.result);
          reader.onerror = () =>
            fail(Error("Could not read the selected attachment."));
          reader.readAsDataURL(f.file);
        });
        attachment = {
          name: f.name,
          mime: f.mime,
          content: String(data).split(",").pop(),
        };
      }
      await action("release.add", {
        ...b,
        attachment,
        includeApprovedRows: b.kind === "fee" && !!b.includeApprovedRows,
        matter: x.id,
        audience: "client",
        approved: !!b.approved,
        sourceId: attachment ? undefined : b.sourceId || undefined,
      });
      await changed("Update released to the selected recipient.");
    },
    {
      eyebrow: "Client visibility",
      onMount: (d) => {
        const k = d.querySelector('[name="kind"]'),
          p = d.querySelector('[name="sourceId"]');
        const change = () => {
          const list =
            k.value === "document"
              ? [
                  ...f.map((z) => [z.id, z.name + " · approved text"]),
                  ...staged.map((z) => [
                    "staged:" + z.id,
                    z.name + " · entire sample file",
                  ]),
                ]
              : k.value === "milestone"
                ? w.map((z) => [z.id, z.label + " · " + shortDate(z.due)])
                : [];
          const req = ["document", "milestone"].includes(k.value);
          const fee = d.querySelector("[data-fee-options]");
          fee.hidden = k.value !== "fee";
          fee.querySelector("input").disabled = fee.hidden;
          p.required = req;
          p.disabled = !req;
          p.replaceChildren(
            new Option(
              req
                ? list.length
                  ? "Choose a reviewed source"
                  : "No eligible source"
                : "No source required",
              "",
            ),
            ...list.map(([a, b]) => new Option(b, a)),
          );
        };
        k.onchange = change;
        change();
      },
    },
  );
}
function docForm(id, existing) {
  const target = existing?.matter || id;
  forms(
    existing ? "Edit working document" : "New working document",
    (existing ? "" : pickMatter(target)) +
      field("Document title", "name", { val: existing?.name, max: 180 }) +
      editorTools() +
      editField(existing?.body || "") +
      field("Private review notes", "review_note", {
        type: "textarea",
        max: 2400,
        required: false,
        val: existing?.review_note,
      }),
    "Save document",
    async (b) => {
      if (!b.body?.trim() || b.body.length > 16000)
        throw Error("Enter between 1 and 16,000 characters of working text.");
      if (existing) {
        await action("document.edit", {
          ...b,
          matter: target,
          id: existing.id,
          expected: new Date(existing.updated_at).toISOString(),
        });
      } else {
        await action("document.add", b);
      }
      await move("matter", existing ? target : b.matter);
      s.matterTab = "files";
      render();
      flash("Working document saved.");
    },
    { onMount: (d) => bindEditor(d.querySelector("form")) },
  );
}
function docView(id) {
  const f = findDoc(model, s, id);
  if (!f) throw Error("File unavailable.");
  const loc = f.type === "Temporary attachment";
  const body =
    f.type === "Working document"
      ? '<article class="draft-paper">' +
        renderDraft(f.body) +
        "</article>" +
        (f.review_note ? note("Internal review: " + f.review_note) : "")
      : loc
        ? (f.mime.startsWith("image/")
            ? '<img alt="Selected attachment" class="attachment-image" src="' +
              esc(f.url) +
              '">'
            : "<p>Local PDF attachment. Open it in the browser’s PDF viewer.</p>") +
          '<a class="btn" href="' +
          esc(f.url) +
          '" target="_blank" rel="noopener noreferrer">Open local file</a>'
        : note(
            "Only the linked-file record is available. Google Workspace is not connected.",
          );
  sheet(f.name, body, {
    eyebrow: "Private working file",
    footer:
      btn("Close", "close") +
      (f.type === "Working document"
        ? btn("Edit working document", "edit-document", id, true, "note")
        : loc
          ? btn("Remove attachment", "remove-file", id)
          : ""),
  });
}
function attach(id) {
  needMatter();
  forms(
    "Attach a file",
    pickMatter(id) +
      note(
        "Use a file with fictional information only. It stays in this tab and is not shared when attached. The attorney chooses whether to release it to a specific recipient.",
      ) +
      '<label class="field">Choose a file<input type="file" name="file" accept="application/pdf,image/png,image/jpeg,image/webp"></label><label class="field">Or scan a photo<input type="file" name="camera" capture="environment" accept="image/*"></label>' +
      check(
        "This file contains no personal or confidential information.",
        "sample",
        true,
      ),
    "Attach to matter",
    async (b, f) => {
      const picked = f.elements.file.files[0] || f.elements.camera.files[0];
      if (
        !picked ||
        !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(
          picked.type,
        ) ||
        picked.size > 10 * 1024 * 1024 ||
        !picked.size
      )
        throw Error("Choose a supported file under 10 MB.");
      const valid = await demoCall("context");
      if (valid.role !== "lawyer" || !mats().some((x) => x.id === b.matter))
        throw Error("Assigned matter unavailable.");
      const list = s.files.get(b.matter) || [];
      if (list.length >= 12)
        throw Error("Maximum twelve temporary attachments per matter.");
      list.push({
        id: crypto.randomUUID(),
        matter: b.matter,
        name: picked.name,
        mime: picked.type,
        file: picked,
        url: URL.createObjectURL(picked),
      });
      s.files.set(b.matter, list);
      await move("matter", b.matter);
      s.matterTab = "files";
      render();
      flash("File attached in this tab.");
    },
  );
}
function sampleInfo() {
  sheet(
    "Workspace status",
    note(
      "Records stay in this browser. Live accounts and external delivery are not active. Anyone using this browser session can switch views. Do not enter real client information.",
    ) +
      '<dl class="facts"><div><dt>Storage</dt><dd>' +
      (workspaceStorageMode() === "temporary" ? "Temporary memory only · lost on reload" : "This browser session") +
      '</dd></div><div><dt>Expiry</dt><dd>30 minutes from start</dd></div><div><dt>External delivery</dt><dd>Off</dd></div></dl><h3>Switch view</h3><div class="menu-list">' +
      [
        ["today", "Attorney desk", "brief"],
        ["site", "Attorney profile", "globe"],
        ["client", "Client portal", "mail"],
      ]
        .map(([k, n, i]) => btn(n, "surface", k, false, i))
        .join("") +
      "</div>",
    { eyebrow: "Workspace access" },
  );
}
function closePhoneNavigation(restoreFocus = false) {
  const nav = el("phone-nav"),
    trigger = el("phone-nav-trigger");
  if (!nav || !nav.open) return;
  nav.close();
  nav.hidden = true;
  document.documentElement.classList.remove("phone-menu-open");
  trigger?.setAttribute("aria-expanded", "false");
  if (restoreFocus) trigger?.focus({ preventScroll: true });
}
function phoneNavigation() {
  const nav = el("phone-nav"),
    trigger = el("phone-nav-trigger");
  if (!nav || !trigger) return;
  if (nav.open) {
    closePhoneNavigation(true);
    return;
  }
  nav.hidden = false;
  nav.showModal();
  document.documentElement.classList.add("phone-menu-open");
  trigger.setAttribute("aria-expanded", "true");
  nav.oncancel = (e) => {
    e.preventDefault();
    closePhoneNavigation(true);
  };
  nav.onclick = (e) => {
    if (e.target !== nav) return;
    const box = nav.getBoundingClientRect();
    if (
      e.clientX < box.left ||
      e.clientX >= box.right ||
      e.clientY < box.top ||
      e.clientY >= box.bottom
    )
      closePhoneNavigation(true);
  };
  (
    nav.querySelector('[aria-current="page"]') || nav.querySelector("button")
  )?.focus({ preventScroll: true });
}
document.addEventListener("keydown", (e) => {
  const nav = el("phone-nav");
  if (!nav?.open) return;
  if (e.key === "Escape") {
    e.preventDefault();
    closePhoneNavigation(true);
    return;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const buttons = [...nav.querySelectorAll("button")];
    const i = buttons.indexOf(document.activeElement);
    buttons[
      (i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length
    ]?.focus();
  }
});
matchMedia("(min-width:1024px)").addEventListener("change", (e) => {
  if (e.matches) closePhoneNavigation(false);
});
function newItem(id) {
  sheet(
    "New item",
    '<div class="menu-list">' +
      [
        ["New inquiry", "inquiry", "inbox"],
        ["Add Deadline", "add-deadline", "calendar"],
        ["Add work item", "add-work", "tasks"],
        ["Record a note", "add-note", "note"],
        ["New working document", "document", "files"],
        ["Attach a file", "attach", "scan"],
      ]
        .map(([n, a, i]) => btn(n, a, id, false, i))
        .join("") +
      "</div>",
  );
}
function search() {
  palette(
    [...primaryNav, ...secondaryNav]
      .map(([k, n]) => [n, "Go to", "nav", k])
      .concat(
        [
          ["New inquiry", "Action", "inquiry"],
          ["Add Deadline", "Action", "add-deadline"],
          ["New working document", "Action", "document"],
          ["Documents", "Collection", "nav", "documents"],
          ["Client updates", "Collection", "nav", "releases"],
          ["Internal notes", "Collection", "nav", "notes"],
        ],
        mats().map((m) => [
          m.title,
          "Matter · " + matterLabel(m),
          "matter",
          m.id,
        ]),
        (model.inquiries || []).map((i) => [
          i.name,
          "Inquiry · " + intakeState(i),
          "review",
          i.id,
        ]),
        (model.workingDocuments || []).map((d) => [
          d.name,
          "Working document",
          "view-document",
          d.id,
        ]),
      ),
  );
}
async function dispatch(act, id) {
  if (act === "close") {
    close();
    return;
  }
  if (act === "retry") {
    const pending = load({ retry: true });
    if (!bootstrapActive && !(surface === "client" && clientConnection === "connecting")) await pending;
    return;
  }
  if (act === "temporary-workspace" && (bootstrapActive || ["loading", "error"].includes(surface) || (surface === "client" && clientConnection !== "ready"))) {
    ++routeToken;
    pendingContext = null;
    clearFiles();
    useTemporaryWorkspace();
    ctx = null;
    bootstrapError = false;
    surface = "loading";
    const pending = load({ retry: true });
    if (!bootstrapActive && !(surface === "client" && clientConnection === "connecting")) await pending;
    return;
  }
  // No mutation, release, export, or live Google action may use the static projection.
  if (bootstrapActive && !readOnlyActions.has(act)) {
    flash("Connect the workspace before changing records.", true);
    return;
  }
  if (act === "phone-nav-close") {
    closePhoneNavigation(true);
    return;
  }
  if (act === "sample") {
    closePhoneNavigation(false);
    sampleInfo();
    return;
  }
  if (act === "surface") {
    await move(id);
    return;
  }
  if (act === "inquiry" && (surface === "public" || surface === "office")) {
    requestInfo();
    return;
  }
  if (act === "public-jump" && surface === "public") {
    if (!["intake-process", "intake-preparation"].includes(id)) return;
    const section = el(id);
    if (section) {
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: "start" });
    }
    return;
  }
  if (act === "download" && surface === "client") {
    if (clientConnection !== "ready" || !ctx || ctx.role !== "client" || !clientShared.some(x => x.kind === "document" && x.id === id))
      throw Error("This document is not available to the current recipient.");
    const result = await demoCall("download", { id });
    const bytes =
      result.encoding === "base64"
        ? Uint8Array.from(atob(result.content), (c) => c.charCodeAt(0))
        : result.text;
    download(result.name, result.mime, bytes);
    return;
  }
  if (surface !== "office") return;
  if (act === "google-office-write" && s.route === "workspace") {
    googleOfficeAction(id);
    return;
  }
  if (
    ["google-office-refresh", "google-office-end"].includes(act) &&
    s.route === "workspace"
  ) {
    if (act === "google-office-end") await workspaceSignOut();
    await load();
    return;
  }
  if (act === "phone-nav") {
    phoneNavigation();
    return;
  }
  if (act === "nav") {
    const usedPhone = el("phone-nav") && !el("phone-nav").hidden;
    if (usedPhone) closePhoneNavigation();
    await move(id);
    if (usedPhone) el("phone-nav-trigger")?.focus({ preventScroll: true });
    return;
  }
  if (act === "matter") {
    await move("matter", id);
    return;
  }
  if (act === "matter-back") {
    await move("matters");
    return;
  }
  if (act === "search") {
    search();
    return;
  }
  if (act === "new-item") {
    newItem(s.selected);
    return;
  }
  if (act === "matter-options") {
    sheet(
      "Matter actions",
      '<div class="menu-list">' +
        [
          ["Add Deadline", "add-deadline", "calendar"],
          ["Add work item", "add-work", "tasks"],
          ["Record a note", "add-note", "note"],
          ["New working document", "document", "files"],
          ["Release update", "release", "mail"],
        ]
          .map(([n, a, i]) => btn(n, a, id, false, i))
          .join("") +
        "</div>",
    );
    return;
  }
  if (act === "google-link-add") {
    addGoogleLink(id);
    return;
  }
  if (act === "google-link-remove") {
    removeGoogleLink(id);
    return;
  }
  if (act === "intake-followup") {
    intakeFollowup(id);
    return;
  }
  if (act === "review") {
    review(id);
    return;
  }
  if (act === "conflict-search") {
    await conflictSearch(id);
    return;
  }
  if (act === "convert") {
    convert(id);
    return;
  }
  if (act === "add-deadline") {
    deadline(id);
    return;
  }
  if (act === "compute-date") {
    const f = el("entry"),
      anchor = f.elements.anchor.value,
      n = Number(f.elements.offset.value);
    if (!anchor || !Number.isInteger(n) || Math.abs(n) > 3650)
      throw Error(
        "Choose an anchor and an offset between −3,650 and 3,650 days.",
      );
    f.elements.due.value = addDays(anchor, n);
    f.elements.due.focus();
    return;
  }
  if (act === "add-work" || act === "add-note") {
    workForm(id, act === "add-note" ? "note" : "task");
    return;
  }
  if (["work-details", "update-work"].includes(act)) {
    workDetail(id, act === "update-work");
    return;
  }
  if (act === "revise-date") {
    const w = (model.work || []).find((x) => x.id === id);
    if (!w) throw Error("Date unavailable.");
    deadline(w.matter, w);
    return;
  }
  if (act === "reschedule") {
    const w = (model.work || []).find((x) => x.id === id);
    if (!w) throw Error("Work unavailable.");
    forms(
      "Edit schedule",
      field("Date", "due", {
        type: "date",
        val: pdate(w.due),
        required: false,
      }) +
        field("Start time", "scheduled_start", {
          type: "time",
          val: (w.scheduled_start || "").slice(0, 5),
          required: false,
        }) +
        field("End time", "scheduled_end", {
          type: "time",
          val: (w.scheduled_end || "").slice(0, 5),
          required: false,
        }),
      "Save schedule",
      async (b) => {
        await action("work.schedule", { ...b, matter: w.matter, id });
        await changed("Schedule saved.");
      },
    );
    return;
  }
  if (act === "work-check") {
    const [wid, k] = id.split(":"),
      i = Number(k),
      w = (model.work || []).find((x) => x.id === wid),
      c = w?.checklist?.[i];
    if (!c) throw Error("Checklist unavailable.");
    await action("work.check", {
      matter: w.matter,
      id: wid,
      index: i,
      checked: !c.checked,
      expected: c.checked,
    });
    await changed("Checklist updated.");
    workDetail(wid);
    return;
  }
  if (act === "complete-work") {
    const w = (model.work || []).find((x) => x.id === id);
    if (!w || w.status === "unconfirmed")
      throw Error("Reopen the current record first.");
    await action("work.update", { id, matter: w.matter, expected: w.status });
    close();
    await changed("Work status updated.");
    return;
  }
  if (act === "release") {
    release(id);
    return;
  }
  if (act === "revoke") {
    const g = (model.grants || []).find((a) => a.id === id);
    if (!g) throw Error("Release unavailable.");
    forms(
      "Revoke client release",
      note(
        "This removes the release and any associated download from the recipient’s portal.",
      ) + check("Revoke this release.", "revoke", true),
      "Revoke update",
      async () => {
        await action("release.revoke", { id, matter: g.matter });
        await changed("Client release revoked.");
      },
    );
    return;
  }
  if (act === "document") {
    docForm(id);
    return;
  }
  if (act === "view-document") {
    docView(id);
    return;
  }
  if (act === "edit-document") {
    const f = findDoc(model, s, id);
    if (f?.type !== "Working document")
      throw Error("Working document unavailable.");
    docForm(f.matter, f);
    return;
  }
  if (act === "attach") {
    attach(id);
    return;
  }
  if (act === "remove-file") {
    const f = findDoc(model, s, id);
    if (f?.type !== "Temporary attachment")
      throw Error("Local file unavailable.");
    URL.revokeObjectURL(f.url);
    s.files.set(
      f.matter,
      (s.files.get(f.matter) || []).filter((d) => d.id !== id),
    );
    close();
    render();
    return;
  }
  if (
    act === "matter-tab" &&
    ["brief", "files", "activity", "updates"].includes(id)
  ) {
    s.matterTab = id;
    render();
    document
      .querySelector('[data-act="matter-tab"][data-id="' + id + '"]')
      ?.focus({ preventScroll: true });
    return;
  }
  if (act === "clients-tab" && ["engaged", "inquiries", "all"].includes(id)) {
    s.clientsTab = id;
    render();
    document
      .querySelector('[data-act="clients-tab"][data-id="' + id + '"]')
      ?.focus({ preventScroll: true });
    return;
  }
  if (
    act === "calendar-mode" &&
    ["day", "week", "month", "tasks", "deadlines"].includes(id)
  ) {
    s.calendar = id;
    render();
    document
      .querySelector('[data-act="calendar-mode"][data-id="' + id + '"]')
      ?.focus({ preventScroll: true });
    return;
  }
  if (act === "calendar-day") {
    s.day = id;
    s.calendar = "day";
    render();
    return;
  }
  if (act === "calendar-today") {
    s.day = today();
    render();
    return;
  }
  if (act === "shift") {
    const n = id === "-1" ? -1 : 1;
    if (s.calendar === "month") {
      const d = new Date(s.day + "T12:00:00Z");
      s.day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, 12))
        .toISOString()
        .slice(0, 10);
    } else {
      s.day = addDays(s.day, n * (s.calendar === "week" ? 7 : 1));
    }
    render();
    return;
  }
  if (act === "export") {
    const result = await demoCall("export");
    download(
      "calibugan-workspace-export.json",
      "application/json",
      JSON.stringify(result, null, 2),
    );
    flash("Authorized records exported.");
    return;
  }
  if (act === "reset") {
    forms(
      "Reset workspace",
      note(
        "This removes all entries created in this local sample session. It cannot be undone.",
      ) +
        check(
          "Remove local entries and restore the original samples.",
          "ack",
          true,
        ),
      "Reset workspace",
      async () => {
        await demoCall("reset");
        clearFiles();
        ctx = null;
        model = {};
        clientShared = [];
        profile = {};
        Object.assign(s, {
          filter: "",
          researchFilter: "",
          matterTab: "brief",
          clientsTab: "inquiries",
          calendar: "day",
          day: today(),
          kind: "",
          docketStatus: "all",
          listScroll: 0,
        });
        await move("today");
        flash("Workspace reset.");
      },
    );
    return;
  }
  await practiceAction(act, id, {
    m: model,
    s,
    action,
    call: demoCall,
    changed,
    flash,
  });
}
document.addEventListener("click", async (e) => {
  const target = e.target.closest("[data-act]");
  if (!target) return;
  e.preventDefault();
  if (recording) return;
  recording = true;
  try {
    await dispatch(target.dataset.act, target.dataset.id || "");
  } catch (error) {
    flash(error.message || "The action could not be completed.", true);
    if (error.status === 401) {
      close();
      clearFiles();
      await move("site");
    }
  } finally {
    recording = false;
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "matter-filter") {
    s.filter = e.target.value;
    el("matter-results").innerHTML = matterList(model, s);
  }
  if (e.target.id === "research-filter") {
    s.researchFilter = e.target.value;
    const at = e.target.selectionStart;
    render();
    const input = el("research-filter");
    input?.focus({ preventScroll: true });
    input?.setSelectionRange(at, at);
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "event-filter") {
    s.kind = e.target.value;
    render();
    el("event-filter").focus({ preventScroll: true });
  }
  if (e.target.id === "docket-status") {
    s.docketStatus = e.target.value;
    render();
    el("docket-status").focus({ preventScroll: true });
  }
});
document.addEventListener("keydown", (e) => {
  if (
    (e.metaKey || e.ctrlKey) &&
    e.key.toLowerCase() === "k" &&
    surface === "office"
  ) {
    e.preventDefault();
    search();
  }
});
document.querySelector(".skip").addEventListener("click", (e) => {
  e.preventDefault();
  el("content")?.focus();
});
let lastHistory = "";
function historyChange() {
  closePhoneNavigation();
  if (lastHistory === location.href) return;
  lastHistory = location.href;
  queueMicrotask(() => {
    lastHistory = "";
  });
  close();
  readRoute();
  void load();
}
window.addEventListener("popstate", historyChange);
window.addEventListener("hashchange", historyChange);
window.addEventListener("pagehide", clearFiles);
readRoute();
void load();
