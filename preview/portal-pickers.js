// Reusable accessible pickers, semantic error callouts, capability helpers,
// Manila timestamp formatting, and read-only CSV parsing for the Rullan-Borromeo Law Operations Hub.

export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatManilaDateTime(iso, { dateOnly = false } = {}) {
  if (!iso) return "";
  const raw = String(iso).trim();
  const parsed = new Date(raw.length === 10 ? raw + "T12:00:00Z" : raw);
  if (!Number.isFinite(+parsed)) return raw;
  const opts = dateOnly
    ? { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila" }
    : { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" };
  const formatted = new Intl.DateTimeFormat("en-PH", opts).format(parsed);
  return dateOnly ? formatted : `${formatted} PHT`;
}

const SUPERVISING_ROLES = new Set(["review_operator", "managing_partner", "admin", "attorney"]);
const LAWYER_ROLES = new Set(["review_operator", "managing_partner", "admin", "attorney", "associate"]);
const STAFF_ROLES = new Set([
  "review_operator",
  "managing_partner",
  "admin",
  "attorney",
  "associate",
  "paralegal",
  "coordinator",
]);

export function resolveCapabilities(membership) {
  if (membership?.capabilities && typeof membership.capabilities === "object") {
    return membership.capabilities;
  }
  const scope = membership?.scope;
  const role = membership?.role;
  const isReviewOp = scope === "review" && role === "review_operator";
  const isSupervising = isReviewOp || (scope === "live" && SUPERVISING_ROLES.has(role));
  const isLawyer = isReviewOp || (scope === "live" && LAWYER_ROLES.has(role));
  const isStaff = STAFF_ROLES.has(role);
  const isSecretary = role === "secretary";
  return {
    can_author: isSupervising,
    can_approve_deadlines: isLawyer,
    can_publish_client_releases: isSupervising,
    can_sign_or_approve_docs: isSupervising,
    can_issue_daily_orders: isLawyer,
    can_manage_workstreams: isStaff,
    can_submit_field_logs: isStaff,
    can_draft_client_updates: isStaff,
    can_manage_intake: isSupervising || isSecretary,
    can_decide_inquiries: isSupervising,
    can_manage_availability: isSupervising,
    can_create_matters: isSupervising,
    is_secretary: isSecretary,
    is_client_only: role === "client",
  };
}

export function formatMatterOption(matter) {
  const ref = String(matter?.file_ref || "").trim();
  const client = String(matter?.client_name || matter?.title || "").trim();
  const title = String(matter?.title || "").trim();
  if (ref && client && client !== title && title) return `${ref} — ${client} (${title})`;
  if (ref && (client || title)) return `${ref} — ${client || title}`;
  return client || title || "Untitled matter";
}

export function formatWorkstreamOption(ws) {
  const title = String(ws?.title || "Workstream").trim();
  const agency = String(ws?.agency_name || "").trim();
  const ref = String(ws?.file_ref || "").trim();
  const parts = [ref, title, agency].filter(Boolean);
  return parts.join(" — ");
}

/**
 * Renders a searchable combobox pattern (filter input + native <select>)
 * that keeps form submission, keyboard navigation, and 44px touch targets intact.
 */
export function renderSearchablePicker({
  name,
  label,
  placeholder,
  searchPlaceholder,
  emptyMessage,
  items = [],
  formatLabel = (item) => item?.label || item?.title || "",
  selectedValue = "",
  required = true,
  pickerId = "",
}) {
  const uid = pickerId || `${name}-${Math.random().toString(36).slice(2, 8)}`;
  const hasItems = Array.isArray(items) && items.length > 0;
  const optionsHtml = hasItems
    ? `<option value="">${esc(placeholder)}</option>` +
      items
        .map((item) => {
          const id = String(item?.id || "");
          const text = formatLabel(item);
          return `<option value="${esc(id)}"${id === selectedValue ? " selected" : ""}>${esc(text)}</option>`;
        })
        .join("")
    : `<option value="">${esc(emptyMessage)}</option>`;

  return `
    <div class="picker-group" data-picker-group="${esc(uid)}">
      <label for="${esc(uid)}-select">${esc(label)}</label>
      <input
        type="search"
        class="picker-search"
        id="${esc(uid)}-search"
        data-picker-search="${esc(uid)}"
        placeholder="${esc(searchPlaceholder)}"
        aria-label="Filter ${esc(label)}"
        autocomplete="off"
        ${hasItems ? "" : "disabled"}
      />
      <select
        id="${esc(uid)}-select"
        name="${esc(name)}"
        data-picker-select="${esc(uid)}"
        aria-label="${esc(label)}"
        ${required ? "required" : ""}
        ${hasItems ? "" : "disabled"}
      >${optionsHtml}</select>
      ${hasItems ? "" : `<p class="picker-empty-hint">${esc(emptyMessage)}</p>`}
    </div>
  `;
}

/**
 * Hydrates all searchable picker groups inside a root container and keeps
 * their option lists filterable while preserving selection state.
 */
export function bindSearchablePickers(root) {
  if (!root || root.dataset.pickersBound === "true") return;
  root.dataset.pickersBound = "true";

  const cache = new WeakMap();

  const snapshotOptions = (select) => {
    let list = cache.get(select);
    if (!list) {
      list = Array.from(select.options).map((opt) => ({
        value: opt.value,
        text: opt.textContent || "",
      }));
      cache.set(select, list);
    }
    return list;
  };

  root.addEventListener("input", (ev) => {
    const search = ev.target.closest("[data-picker-search]");
    if (!search) return;
    const uid = search.dataset.pickerSearch;
    const select = root.querySelector(`[data-picker-select="${uid}"]`);
    if (!select) return;
    const all = snapshotOptions(select);
    const currentVal = select.value;
    const q = search.value.trim().toLowerCase();
    const filtered = all.filter((opt, idx) => idx === 0 || !q || opt.text.toLowerCase().includes(q));
    select.replaceChildren();
    for (const opt of filtered) {
      const node = document.createElement("option");
      node.value = opt.value;
      node.textContent = opt.text;
      if (opt.value === currentVal) node.selected = true;
      select.append(node);
    }
    if (!q && currentVal) {
      select.value = currentVal;
    } else if (q && filtered.length === 2) {
      // Auto-select single match for rapid keyboard flow
      select.value = filtered[1].value;
    }
  });
}

/**
 * Updates an existing searchable picker's option list in place when live data refreshes.
 */
export function updateSearchablePicker(root, pickerId, items, { placeholder, emptyMessage, formatLabel }) {
  const group = root?.querySelector(`[data-picker-group="${pickerId}"]`);
  if (!group) return;
  const search = group.querySelector("[data-picker-search]");
  const select = group.querySelector("[data-picker-select]");
  if (!select) return;
  const prevValue = select.value;
  const hasItems = Array.isArray(items) && items.length > 0;
  if (search) {
    search.disabled = !hasItems;
    search.value = "";
  }
  select.disabled = !hasItems;
  select.replaceChildren();
  const first = document.createElement("option");
  first.value = "";
  first.textContent = hasItems ? placeholder : emptyMessage;
  select.append(first);
  if (hasItems) {
    for (const item of items) {
      const opt = document.createElement("option");
      opt.value = String(item?.id || "");
      opt.textContent = formatLabel(item);
      if (opt.value === prevValue) opt.selected = true;
      select.append(opt);
    }
  }
  const existingHint = group.querySelector(".picker-empty-hint");
  if (hasItems && existingHint) existingHint.remove();
  if (!hasItems && !existingHint) {
    const p = document.createElement("p");
    p.className = "picker-empty-hint";
    p.textContent = emptyMessage;
    group.append(p);
  }
  // Reset option snapshot cache on next input by cloning dataset marker
  delete root.dataset.pickersBound;
  bindSearchablePickers(root);
}

/**
 * Semantic WCAG AA error callout with role="alert", aria-live="assertive",
 * plain-English copy, and optional inline Retry button.
 */
export function renderErrorAlert(message, { retryAction = "", retryLabel = "Retry" } = {}) {
  const safeMsg = esc(message || "We could not load these records right now. Please try again.");
  return `
    <div class="error error-callout" role="alert" aria-live="assertive">
      <p>${safeMsg}</p>
      ${retryAction ? `<button type="button" class="btn secondary error-retry" data-retry-action="${esc(retryAction)}">${esc(retryLabel)}</button>` : ""}
    </div>
  `;
}

/**
 * Extract Google Spreadsheet ID from a Google Sheets URL or raw spreadsheet ID.
 */
export function extractSpreadsheetId(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  const urlMatch = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{10,})/);
  if (urlMatch) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{6,160}$/.test(raw)) return raw;
  return "";
}

/**
 * Parse a simple RFC 4180 CSV export into normalized read-only sheet rows
 * expected by ops.sheets.preview and ops.sheets.reconcile.
 */
export function parseCsvForReconciliation(csvText) {
  const text = String(csvText || "").replace(/^\uFEFF/, "").trim();
  if (!text) return [];
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
  const findCol = (candidates) => headers.findIndex((h) => candidates.includes(h));
  const refIdx = findCol(["external_ref", "file_ref", "matter_ref", "reference", "matter_id", "case_ref", "ref"]);
  const statusIdx = findCol(["sheet_status", "status", "stage", "matter_status"]);
  const dueIdx = findCol(["due_date", "deadline", "next_date", "due"]);
  const clientIdx = findCol(["client", "client_name", "title", "matter"]);

  const parsed = [];
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    const external_ref = String(cols[refIdx >= 0 ? refIdx : 0] || "").trim();
    if (!external_ref) continue;
    const status = String(cols[statusIdx >= 0 ? statusIdx : 1] || "").trim();
    const due_date = dueIdx >= 0 ? String(cols[dueIdx] || "").trim() : "";
    const client = clientIdx >= 0 ? String(cols[clientIdx] || "").trim() : "";
    parsed.push({
      row_number: i + 1,
      external_ref,
      status,
      ...(due_date ? { due_date } : {}),
      ...(client ? { client } : {}),
    });
  }
  return parsed;
}
