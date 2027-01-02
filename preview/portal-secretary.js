// Secretary Administrative Intake Desk & Supervising Lawyer Inquiry Review Workspace
// Preserves strict legal-authority boundaries:
//   - Secretary: triage, admin notes, email-first comms, consultation coordination, handoff
//   - Supervising Lawyer: all intake visibility + privileged legal notes, consultation availability,
//     engagement decisions (under review / return / accept / decline), and matter creation authorization
import { BRAND } from "./brand.js";
import { esc, resolveCapabilities, renderErrorAlert } from "./portal-pickers.js";

const STATUS_LABELS = {
  new: "New",
  awaiting_review: "Awaiting review",
  awaiting_client_info: "Awaiting client info",
  follow_up_required: "Follow-up required",
  consultation_pending: "Consultation pending",
  ready_for_lawyer_review: "Ready for lawyer",
  forwarded_to_lawyer: "Forwarded to lawyer",
  under_lawyer_review: "Under lawyer review",
  returned_to_secretary: "Returned to secretary",
  accepted: "Accepted",
  declined: "Declined",
  matter_created: "Matter created",
  closed: "Closed",
};

const ADMIN_STATUSES = [
  "new",
  "awaiting_review",
  "awaiting_client_info",
  "follow_up_required",
  "consultation_pending",
  "ready_for_lawyer_review",
  "closed",
];

const fmtDateTime = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(+d)) return String(iso);
  return (
    new Intl.DateTimeFormat("en-PH", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "Asia/Manila",
    }).format(d) + " PHT"
  );
};

const statusLabel = (st) => STATUS_LABELS[st] || String(st || "new").replace(/_/g, " ");

export function renderIntakeDesk(container, { scope, membership, apiCall, onNotify }) {
  if (!container) return;
  const caps = resolveCapabilities(membership);
  if (!caps.can_manage_intake) {
    container.innerHTML = `
      <section class="panel ops-panel" data-testid="intake-desk-denied">
        <div class="panel-head">
          <div>
            <p class="eyebrow">${esc(BRAND.firmName)}</p>
            <h2>Intake Desk</h2>
          </div>
        </div>
        ${renderErrorAlert("Only the administrative intake desk (secretary) or supervising lawyers can access public inquiries.")}
      </section>
    `;
    return;
  }

  const isLawyer = Boolean(caps.can_decide_inquiries);

  container.innerHTML = `
    <section class="panel ops-panel intake-desk" data-testid="intake-desk">
      <div class="panel-head">
        <div>
          <p class="eyebrow">${isLawyer ? "Supervising Lawyer · Inquiry Review" : "Administrative Intake Desk"}</p>
          <h2>${isLawyer ? "Public Inquiries & Engagement Decisions" : "Secretary Intake & Coordination"}</h2>
        </div>
        <button type="button" class="btn secondary" data-action="refresh-intake">Refresh</button>
      </div>
      <div data-role="email-transport-banner"></div>
      <div class="ops-status" data-role="intake-status" role="status" aria-live="polite"></div>
      <div class="intake-metrics" data-role="intake-metrics"></div>

      <form class="intake-filters" data-form="intake-filters">
        <label>Status
          <select name="workflow_status">
            <option value="">All statuses</option>
            ${Object.entries(STATUS_LABELS)
              .map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`)
              .join("")}
          </select>
        </label>
        <label>Urgency
          <select name="urgency">
            <option value="">All urgencies</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label>Search
          <input type="search" name="search" placeholder="Reference, name, email, category…" maxlength="120" />
        </label>
        <button type="submit" class="btn secondary">Filter</button>
      </form>

      <div class="intake-layout">
        <div class="card intake-queue" data-role="intake-list"><p class="muted">Loading inquiries…</p></div>
        <div class="card intake-detail" data-role="intake-detail"><p class="muted">Select an inquiry to review details, record correspondence, coordinate consultations, or forward to counsel.</p></div>
      </div>

      ${
        isLawyer
          ? `<div class="card ops-section-gap" data-testid="lawyer-availability-panel">
              <div class="panel-head">
                <div>
                  <p class="eyebrow">Lawyer-Controlled Calendar</p>
                  <h3>Consultation Availability Slots</h3>
                </div>
              </div>
              <form class="stack-form" data-form="availability-create">
                <div class="field-row">
                  <label>Start (Manila time)<input type="datetime-local" name="slot_start_at" required /></label>
                  <label>End (Manila time)<input type="datetime-local" name="slot_end_at" required /></label>
                </div>
                <div class="field-row">
                  <label>Mode
                    <select name="mode">
                      <option value="video">Video conference</option>
                      <option value="in_person">In-person (Quezon City office)</option>
                      <option value="phone">Phone call</option>
                    </select>
                  </label>
                  <label>Notes<input name="notes" maxlength="500" placeholder="Optional consultation notes" /></label>
                </div>
                <button type="submit" class="btn primary">Add consultation slot</button>
              </form>
              <div data-role="availability-list"><p class="muted">Loading availability slots…</p></div>
            </div>`
          : ""
      }
    </section>
  `;

  const statusEl = container.querySelector('[data-role="intake-status"]');
  const transportEl = container.querySelector('[data-role="email-transport-banner"]');
  const metricsEl = container.querySelector('[data-role="intake-metrics"]');
  const listEl = container.querySelector('[data-role="intake-list"]');
  const detailEl = container.querySelector('[data-role="intake-detail"]');
  const availEl = container.querySelector('[data-role="availability-list"]');

  let items = [];
  let counts = {};
  let availability = [];
  let selectedId = "";
  let selectedDetail = null;
  let currentFilters = {};
  let busy = false;

  const setStatus = (msg, isErr = false) => {
    if (!msg) {
      statusEl.innerHTML = "";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
    } else if (isErr) {
      statusEl.removeAttribute("role");
      statusEl.removeAttribute("aria-live");
      statusEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-intake" });
    } else {
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
      statusEl.textContent = msg;
    }
    if (onNotify) onNotify(msg, isErr);
  };

  function renderTransportBanner(transport) {
    if (!transportEl || !transport) return;
    transportEl.innerHTML = transport.configured
      ? `<p class="scope-note scope-live">Email transport active · Sender: ${esc(transport.senderAddress)}</p>`
      : `<p class="review-notice" data-testid="email-manual-notice">${esc(transport.limitation)}</p>`;
  }

  function renderMetrics() {
    metricsEl.innerHTML = `
      <div><span class="muted">New</span><strong class="tabular">${esc(counts.new ?? 0)}</strong></div>
      <div><span class="muted">Client info / Follow-up</span><strong class="tabular">${esc((counts.awaiting_client_info ?? 0) + (counts.follow_up_required ?? 0))}</strong></div>
      <div><span class="muted">Lawyer queue</span><strong class="tabular">${esc(counts.forwarded_to_lawyer ?? 0)}</strong></div>
      <div><span class="muted">Accepted / Matters</span><strong class="tabular">${esc((counts.accepted ?? 0) + (counts.matter_created ?? 0))}</strong></div>
    `;
  }

  function renderQueue() {
    if (!items.length) {
      listEl.innerHTML = `<p class="muted">No public inquiries match the current filter.</p>`;
      return;
    }
    listEl.innerHTML = `
      <div class="intake-list" role="list">
        ${items
          .map((q) => {
            const name = q.payload?.name || "Unnamed inquirer";
            const cat = q.payload?.category || "General";
            const active = q.id === selectedId;
            return `
              <button type="button" class="intake-row ${active ? "is-selected" : ""}" data-select-inquiry="${esc(q.id)}" aria-pressed="${active ? "true" : "false"}">
                <div class="intake-row-top">
                  <strong>${esc(name)}</strong>
                  <span class="badge ${q.workflow_status === "matter_created" || q.workflow_status === "accepted" ? "badge-live" : q.urgency === "urgent" || q.urgency === "high" ? "badge-warn" : ""}">${esc(statusLabel(q.workflow_status))}</span>
                </div>
                <p class="muted">${esc(q.reference)} · ${esc(cat)} · Urgency: ${esc(q.urgency)}</p>
                <p class="muted">${esc(fmtDateTime(q.created_at))}${q.possible_duplicate_count > 0 ? ` · Possible duplicates: ${q.possible_duplicate_count}` : ""}</p>
              </button>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function renderAvailability() {
    if (!availEl) return;
    if (!availability.length) {
      availEl.innerHTML = `<p class="muted">No consultation slots defined yet. Add available slots above so the secretary can propose times.</p>`;
      return;
    }
    availEl.innerHTML = availability
      .map(
        (slot) => `
      <article class="ops-item" data-availability-id="${esc(slot.id)}">
        <div class="intake-row-top">
          <strong>${esc(fmtDateTime(slot.slot_start_at))} – ${esc(fmtDateTime(slot.slot_end_at))}</strong>
          <span class="badge ${slot.status === "available" ? "badge-live" : "badge-warn"}">${esc(slot.status)}</span>
        </div>
        <p class="muted">Mode: ${esc(slot.mode)}${slot.notes ? ` · ${esc(slot.notes)}` : ""}</p>
        <div class="btn-row">
          ${slot.status === "available" ? `<button type="button" class="btn secondary" data-avail-action="block" data-avail-id="${esc(slot.id)}">Block</button>` : ""}
          ${slot.status === "blocked" ? `<button type="button" class="btn secondary" data-avail-action="unblock" data-avail-id="${esc(slot.id)}">Unblock</button>` : ""}
          ${slot.status !== "booked" ? `<button type="button" class="btn secondary" data-avail-action="delete" data-avail-id="${esc(slot.id)}">Remove</button>` : ""}
        </div>
      </article>`
      )
      .join("");
  }

  function renderDetail() {
    if (!selectedDetail?.inquiry) {
      detailEl.innerHTML = `<p class="muted">Select an inquiry from the queue to inspect details.</p>`;
      return;
    }
    const q = selectedDetail.inquiry;
    const p = q.payload || {};
    const notes = Array.isArray(selectedDetail.notes) ? selectedDetail.notes : [];
    const comms = Array.isArray(selectedDetail.communications) ? selectedDetail.communications : [];
    const consults = Array.isArray(selectedDetail.consultations) ? selectedDetail.consultations : [];
    const events = Array.isArray(selectedDetail.events) ? selectedDetail.events : [];
    const dups = Array.isArray(selectedDetail.possible_duplicates) ? selectedDetail.possible_duplicates : [];
    const openSlots = availability.filter((a) => a.status === "available");
    const locked = ["matter_created", "declined"].includes(q.workflow_status);
    const currentStatusInAdmin = ADMIN_STATUSES.includes(q.workflow_status);
    const statusOptionsHtml =
      (!currentStatusInAdmin
        ? `<option value="${esc(q.workflow_status)}" selected disabled>${esc(statusLabel(q.workflow_status))}</option>`
        : "") +
      ADMIN_STATUSES.map(
        (st) =>
          `<option value="${esc(st)}" ${q.workflow_status === st ? "selected" : ""}>${esc(statusLabel(st))}</option>`
      ).join("");

    detailEl.innerHTML = `
      <div class="intake-detail-head">
        <div>
          <p class="eyebrow">${esc(q.reference)} · ${esc(p.category || "General")}</p>
          <h3>${esc(p.name || "Prospective Client")}</h3>
          <p class="muted">${esc(p.email || "")}${p.phone ? ` · ${esc(p.phone)}` : ""}</p>
        </div>
        <span class="badge ${q.workflow_status === "matter_created" || q.workflow_status === "accepted" ? "badge-live" : "badge-warn"}">${esc(statusLabel(q.workflow_status))}</span>
      </div>

      <p class="office-entry-body">${esc(p.summary || "")}</p>
      ${p.parties ? `<p class="muted"><strong>Related parties:</strong> ${esc(p.parties)}</p>` : ""}
      ${dups.length ? `<div class="review-notice">Possible duplicate inquiry detected (${dups.map((d) => esc(d.reference)).join(", ")}). Review before forwarding or opening a matter.</div>` : ""}
      ${selectedDetail.linked_matter ? `<p class="scope-note scope-live">Linked matter: ${esc(selectedDetail.linked_matter.file_ref)} — ${esc(selectedDetail.linked_matter.title)}</p>` : ""}

      <section class="intake-sub">
        <h4>Administrative Intake &amp; Triage</h4>
        <form class="stack-form" data-form="intake-admin">
          <div class="field-row">
            <label>Administrative status
              <select name="workflow_status" ${locked ? "disabled" : ""}>
                ${statusOptionsHtml}
              </select>
            </label>
            <label>Urgency
              <select name="urgency" ${locked ? "disabled" : ""}>
                ${["low", "normal", "high", "urgent"].map((u) => `<option value="${u}" ${q.urgency === u ? "selected" : ""}>${u}</option>`).join("")}
              </select>
            </label>
          </div>
          <label>Intake summary (for lawyer handoff)
            <textarea name="intake_summary" rows="3" maxlength="4000" ${locked ? "disabled" : ""}>${esc(q.intake_summary || "")}</textarea>
          </label>
          <div class="btn-row">
            <button type="submit" class="btn secondary" ${locked ? "disabled" : ""}>Save triage</button>
            <button type="button" class="btn primary" data-action="forward-to-lawyer" ${locked || ["forwarded_to_lawyer", "under_lawyer_review", "accepted"].includes(q.workflow_status) ? "disabled" : ""}>Forward to supervising lawyer</button>
          </div>
        </form>
      </section>

      <section class="intake-sub">
        <h4>Email-First Client Correspondence (${comms.length})</h4>
        <form class="stack-form" data-form="intake-comm-send">
          <div class="field-row">
            <label>Communication type
              <select name="comm_type">
                <option value="acknowledgment">Inquiry acknowledgment</option>
                <option value="missing_info_request">Request missing information</option>
                <option value="receipt_confirmation">Confirm receipt</option>
                <option value="consultation_proposal">Consultation time proposal</option>
                <option value="appointment_confirmation">Appointment confirmation</option>
                <option value="reschedule">Reschedule notice</option>
                <option value="follow_up">Administrative follow-up</option>
                <option value="general">General administrative email</option>
              </select>
            </label>
            <label>Recipient email
              <input type="email" name="recipient_email" value="${esc(p.email || "")}" title="${esc(p.email || "")}" required />
            </label>
          </div>
          <label>Subject
            <input name="subject" maxlength="240" value="Rullan-Borromeo Law — Inquiry ${esc(q.reference)}" required />
          </label>
          <label>Message
            <textarea name="body" rows="4" maxlength="20000" required placeholder="Compose administrative correspondence…"></textarea>
          </label>
          <label class="checkbox-row">
            <input type="checkbox" name="dry_run" />
            <span>UAT dry-run (record in history without sending external email)</span>
          </label>
          <label class="checkbox-row">
            <input type="checkbox" name="confirmed" required />
            <span>I confirm the recipient address and message content are accurate.</span>
          </label>
          <button type="submit" class="btn primary">Send / Record correspondence</button>
        </form>
        ${
          comms.length
            ? comms
                .map(
                  (c) => `
                <article class="ops-item">
                  <div class="intake-row-top">
                    <strong>${esc(c.direction === "inbound" ? "Inbound" : "Outbound")} · ${esc(c.subject)}</strong>
                    <span class="badge ${c.delivery_status === "sent" ? "badge-live" : "badge-warn"}">${esc(c.delivery_status)}</span>
                  </div>
                  <p class="muted">${esc(c.sender_identity)} → ${esc(c.recipient_email)} · ${esc(fmtDateTime(c.created_at))}</p>
                  <p class="office-entry-body">${esc(c.body)}</p>
                </article>`
                )
                .join("")
            : `<p class="muted">No correspondence recorded yet.</p>`
        }
      </section>

      <section class="intake-sub">
        <h4>Consultation Scheduling (${consults.length})</h4>
        <form class="stack-form" data-form="consultation-propose">
          ${
            openSlots.length
              ? `<label>Choose available lawyer slot
                  <select name="availability_id" required>
                    <option value="">Select a lawyer slot…</option>
                    ${openSlots.map((s) => `<option value="${esc(s.id)}">${esc(fmtDateTime(s.slot_start_at))} (${esc(s.mode)} · ${esc(s.lawyer_name || "Counsel")})</option>`).join("")}
                  </select>
                </label>`
              : `<p class="muted">No open lawyer availability slots yet. A supervising lawyer must publish slots first.</p>`
          }
          <label>Meeting link or office note<input name="location_or_link" maxlength="500" placeholder="Optional video link or Quezon City office details" /></label>
          <button type="submit" class="btn secondary" ${openSlots.length ? "" : "disabled"}>Propose consultation slot</button>
        </form>
        ${consults
          .map(
            (b) => `
          <article class="ops-item">
            <div class="intake-row-top">
              <strong>${esc(fmtDateTime(b.proposed_start_at))} (${esc(b.mode)})</strong>
              <span class="badge ${b.status === "confirmed" ? "badge-live" : "badge-warn"}">${esc(b.status)}</span>
            </div>
            <div class="btn-row">
              ${b.status === "proposed" || b.status === "rescheduled" ? `<button type="button" class="btn primary" data-consult-action="confirm" data-booking-id="${esc(b.id)}">Confirm</button>` : ""}
              ${b.status !== "cancelled" && b.status !== "completed" ? `<button type="button" class="btn secondary" data-consult-action="cancel" data-booking-id="${esc(b.id)}">Cancel</button>` : ""}
            </div>
          </article>`
          )
          .join("")}
      </section>

      <section class="intake-sub">
        <h4>Internal Notes (${notes.length})</h4>
        <form class="stack-form" data-form="intake-note">
          <label>Note type
            <select name="note_type">
              <option value="administrative">Administrative note</option>
              <option value="call_log">Call log</option>
              <option value="follow_up">Follow-up note</option>
              ${isLawyer ? `<option value="privileged_legal">Privileged legal note (lawyer only)</option>` : ""}
            </select>
          </label>
          <label>Note
            <textarea name="body" rows="2" maxlength="8000" required placeholder="Record administrative details or call log…"></textarea>
          </label>
          <button type="submit" class="btn secondary">Add note</button>
        </form>
        ${notes
          .map(
            (n) => `
          <article class="ops-item">
            <div class="intake-row-top">
              <strong>${esc(n.author_name || "Staff")}</strong>
              <span class="badge">${esc(n.note_type)}</span>
            </div>
            <p class="office-entry-body">${esc(n.body)}</p>
            <p class="muted">${esc(fmtDateTime(n.created_at))}</p>
          </article>`
          )
          .join("")}
      </section>

      ${
        isLawyer
          ? `<section class="intake-sub" data-testid="lawyer-decision-panel">
              <h4>Supervising Lawyer Review &amp; Engagement Decision</h4>
              <form class="stack-form" data-form="lawyer-decision">
                <label>Decision
                  <select name="decision" ${q.workflow_status === "matter_created" ? "disabled" : ""}>
                    <option value="mark_under_review">Mark under lawyer review</option>
                    <option value="return_to_secretary">Return to secretary for more information</option>
                    <option value="accept">Accept engagement (authorize next step)</option>
                    <option value="decline">Decline inquiry</option>
                  </select>
                </label>
                <label>Lawyer decision note / instruction
                  <textarea name="note" rows="2" maxlength="2000" placeholder="Required for return, accept, or decline…" ${q.workflow_status === "matter_created" ? "disabled" : ""}></textarea>
                </label>
                <button type="submit" class="btn primary" ${q.workflow_status === "matter_created" ? "disabled" : ""}>Record lawyer decision</button>
              </form>
              ${
                q.workflow_status === "accepted"
                  ? `<form class="stack-form ops-section-gap" data-form="authorize-matter" data-testid="authorize-matter-form">
                      <h4>Authorize &amp; Create Legal Matter</h4>
                      <div class="field-row">
                        <label>File reference<input name="reference" maxlength="40" value="RB-${esc(q.reference.replace(/^QI-/, "").slice(0, 8))}" required /></label>
                        <label>Initial stage
                          <select name="initial_stage">
                            <option value="engaged">Engaged</option>
                            <option value="conflict_cleared">Conflict cleared</option>
                          </select>
                        </label>
                      </div>
                      <label>Matter title<input name="title" maxlength="140" value="${esc((p.category || "Matter") + " · " + (p.name || "Client"))}" required /></label>
                      <button type="submit" class="btn primary">Authorize &amp; open matter</button>
                    </form>`
                  : ""
              }
            </section>`
          : ""
      }

      <section class="intake-sub">
        <h4>Audit Timeline (${events.length})</h4>
        <ul class="activity-list">
          ${events
            .map(
              (ev) => `
            <li>
              <span class="activity-dot" aria-hidden="true"></span>
              <div>
                <strong>${esc(ev.event_type)}</strong>
                <p>${esc(ev.summary)}</p>
                <small>${esc(ev.actor_name || "System")} · ${esc(fmtDateTime(ev.created_at))}</small>
              </div>
            </li>`
            )
            .join("")}
        </ul>
      </section>
    `;
  }

  async function loadDetail(id) {
    selectedId = id;
    renderQueue();
    if (!id) {
      selectedDetail = null;
      renderDetail();
      return;
    }
    detailEl.innerHTML = `<p class="muted">Loading inquiry details…</p>`;
    try {
      const res = await apiCall({ op: "intake.detail", scope, inquiryId: id });
      selectedDetail = res?.result || null;
      if (selectedDetail?.email_transport) renderTransportBanner(selectedDetail.email_transport);
      renderDetail();
    } catch (err) {
      const msg = err?.message || "Could not load inquiry details.";
      detailEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-intake" });
      setStatus(msg, true);
    }
  }

  async function refresh(message = "") {
    try {
      const [listRes, availRes] = await Promise.all([
        apiCall({ op: "intake.list", scope, ...currentFilters }),
        apiCall({ op: "intake.availability.list", scope }),
      ]);
      const data = listRes?.result || {};
      items = Array.isArray(data.items) ? data.items : [];
      counts = data.counts || {};
      availability = Array.isArray(availRes?.result) ? availRes.result : [];
      renderTransportBanner(data.email_transport);
      renderMetrics();
      renderQueue();
      renderAvailability();
      if (selectedId && items.some((q) => q.id === selectedId)) {
        await loadDetail(selectedId);
      } else if (items.length && !selectedId) {
        await loadDetail(items[0].id);
      } else {
        selectedDetail = null;
        renderDetail();
      }
      setStatus(message);
    } catch (err) {
      const msg = err?.message || "Could not load intake desk.";
      listEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-intake" });
      setStatus(msg, true);
    }
  }

  container.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button");
    if (!btn || !container.contains(btn)) return;
    if (btn.dataset.action === "refresh-intake" || btn.dataset.retryAction === "refresh-intake") {
      await refresh("Intake desk refreshed.");
    } else if (btn.dataset.selectInquiry) {
      await loadDetail(btn.dataset.selectInquiry);
    } else if (btn.dataset.action === "forward-to-lawyer" && selectedId && !busy) {
      busy = true;
      try {
        const form = detailEl.querySelector('[data-form="intake-admin"]');
        const handoffSummary = form ? String(new FormData(form).get("intake_summary") || "").trim() : "";
        await apiCall({ op: "intake.forward_to_lawyer", scope, inquiryId: selectedId, handoffSummary });
        await refresh("Inquiry forwarded to supervising lawyer.");
      } catch (err) {
        setStatus(err?.message || "Could not forward inquiry.", true);
      } finally {
        busy = false;
      }
    } else if (btn.dataset.consultAction && btn.dataset.bookingId && !busy) {
      busy = true;
      try {
        await apiCall({
          op: btn.dataset.consultAction === "confirm" ? "intake.consultation.confirm" : "intake.consultation.cancel",
          scope,
          bookingId: btn.dataset.bookingId,
        });
        await refresh(`Consultation ${btn.dataset.consultAction}ed.`);
      } catch (err) {
        setStatus(err?.message || "Could not update consultation.", true);
      } finally {
        busy = false;
      }
    } else if (btn.dataset.availAction && btn.dataset.availId && !busy) {
      busy = true;
      try {
        await apiCall({
          op: "intake.availability.manage",
          scope,
          action: btn.dataset.availAction,
          availabilityId: btn.dataset.availId,
        });
        await refresh("Consultation availability updated.");
      } catch (err) {
        setStatus(err?.message || "Could not update availability.", true);
      } finally {
        busy = false;
      }
    }
  });

  container.addEventListener("submit", async (ev) => {
    const form = ev.target.closest("form");
    if (!form || !container.contains(form)) return;
    ev.preventDefault();
    if (busy) return;
    const kind = form.dataset.form;
    const fd = new FormData(form);
    if (kind === "intake-filters") {
      currentFilters = {
        workflowStatus: String(fd.get("workflow_status") || "").trim() || undefined,
        urgency: String(fd.get("urgency") || "").trim() || undefined,
        search: String(fd.get("search") || "").trim() || undefined,
      };
      await refresh();
      return;
    }
    busy = true;
    try {
      if (kind === "intake-admin") {
        const nextStatus = String(fd.get("workflow_status") || "").trim();
        await apiCall({
          op: "intake.update_admin",
          scope,
          inquiryId: selectedId,
          ...(ADMIN_STATUSES.includes(nextStatus) ? { workflowStatus: nextStatus } : {}),
          urgency: String(fd.get("urgency") || ""),
          intakeSummary: String(fd.get("intake_summary") || ""),
        });
        await refresh("Administrative intake updated.");
      } else if (kind === "intake-note") {
        await apiCall({
          op: "intake.note.add",
          scope,
          inquiryId: selectedId,
          noteType: String(fd.get("note_type") || "administrative"),
          body: String(fd.get("body") || ""),
        });
        await refresh("Note saved.");
      } else if (kind === "intake-comm-send") {
        const res = await apiCall({
          op: "intake.comm.send",
          scope,
          inquiryId: selectedId,
          commType: String(fd.get("comm_type") || "general"),
          recipientEmail: String(fd.get("recipient_email") || ""),
          subject: String(fd.get("subject") || ""),
          body: String(fd.get("body") || ""),
          dryRun: fd.get("dry_run") === "on",
          confirmed: fd.get("confirmed") === "on",
        });
        await refresh(res?.result?.notice || "Correspondence recorded.");
      } else if (kind === "consultation-propose") {
        await apiCall({
          op: "intake.consultation.propose",
          scope,
          inquiryId: selectedId,
          availabilityId: String(fd.get("availability_id") || ""),
          locationOrLink: String(fd.get("location_or_link") || ""),
        });
        await refresh("Consultation proposed.");
      } else if (kind === "availability-create") {
        await apiCall({
          op: "intake.availability.manage",
          scope,
          action: "create",
          slotStartAt: new Date(String(fd.get("slot_start_at") || "")).toISOString(),
          slotEndAt: new Date(String(fd.get("slot_end_at") || "")).toISOString(),
          mode: String(fd.get("mode") || "video"),
          notes: String(fd.get("notes") || ""),
        });
        await refresh("Consultation availability slot added.");
      } else if (kind === "lawyer-decision") {
        await apiCall({
          op: "intake.lawyer.decision",
          scope,
          inquiryId: selectedId,
          decision: String(fd.get("decision") || ""),
          note: String(fd.get("note") || ""),
        });
        await refresh("Lawyer decision recorded.");
      } else if (kind === "authorize-matter") {
        const res = await apiCall({
          op: "intake.lawyer.authorize_matter",
          scope,
          inquiryId: selectedId,
          reference: String(fd.get("reference") || ""),
          title: String(fd.get("title") || ""),
          initialStage: String(fd.get("initial_stage") || "engaged"),
        });
        await refresh(`Matter ${res?.result?.file_ref || ""} authorized and created.`);
      }
    } catch (err) {
      setStatus(err?.message || "Action could not be completed.", true);
    } finally {
      busy = false;
    }
  });

  refresh();
}
