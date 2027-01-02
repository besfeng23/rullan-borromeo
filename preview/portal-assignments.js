// Matter Assignments panel for supervising lawyers.
// Lists owned matters with their current staff assignments and lets a supervising
// lawyer assign or revoke staff through the existing ops.matter.assign action.
import { BRAND } from "./brand.js";
import {
  esc,
  resolveCapabilities,
  renderErrorAlert,
} from "./portal-pickers.js";

const ROLE_LABELS = {
  lawyer: "Lawyer",
  attorney: "Attorney",
  associate: "Associate",
  paralegal: "Paralegal",
  coordinator: "Coordinator",
};

const roleLabel = (role) => ROLE_LABELS[role] || "Staff";

export function renderAssignmentsWorkspace(
  container,
  { scope, membership, apiCall, onNotify },
) {
  if (!container) return;
  const caps = resolveCapabilities(membership);
  if (!caps.can_author) {
    container.innerHTML = `
      <section class="panel ops-panel" data-testid="assignments-denied">
        <div class="panel-head">
          <div>
            <p class="eyebrow">${esc(BRAND.opsEyebrow)}</p>
            <h2>Matter Assignments</h2>
          </div>
        </div>
        ${renderErrorAlert("Only supervising lawyers can view or change matter assignments.")}
      </section>
    `;
    return;
  }

  container.innerHTML = `
    <section class="panel ops-panel" data-testid="assignments-workspace">
      <div class="panel-head">
        <div>
          <p class="eyebrow">${esc(BRAND.opsEyebrow)}</p>
          <h2>Matter Assignments</h2>
        </div>
        <button type="button" class="btn secondary" data-action="refresh-assignments">Refresh</button>
      </div>
      <p class="muted">Assign staff to the matters you supervise. Assigned paralegals see the matter on Client Update Drafts even before their first order. Revoking removes their access to that matter.</p>
      <div class="ops-status" data-role="assign-status" role="status" aria-live="polite"></div>
      <div data-role="assign-board"><p class="muted">Loading matter assignments…</p></div>
    </section>
  `;

  const statusEl = container.querySelector('[data-role="assign-status"]');
  const boardEl = container.querySelector('[data-role="assign-board"]');
  let board = { matters: [], staff: [] };
  let busy = false;

  const setStatus = (msg, isErr = false) => {
    if (!msg) {
      statusEl.innerHTML = "";
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
    } else if (isErr) {
      statusEl.className = "ops-status";
      statusEl.removeAttribute("role");
      statusEl.removeAttribute("aria-live");
      statusEl.innerHTML = renderErrorAlert(msg, {
        retryAction: "refresh-assignments",
      });
    } else {
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
      statusEl.textContent = msg;
    }
    if (onNotify) onNotify(msg, isErr);
  };

  function renderBoard() {
    const matters = Array.isArray(board.matters) ? board.matters : [];
    const staff = Array.isArray(board.staff) ? board.staff : [];
    if (!matters.length) {
      boardEl.innerHTML = `<div class="card"><p class="muted">No matters in this practice are owned by your account yet. Open a matter in Intake first.</p></div>`;
      return;
    }
    boardEl.innerHTML = `<div class="assignment-board">${matters
      .map((m) => {
        const assignments = Array.isArray(m.assignments) ? m.assignments : [];
        const activeIds = new Set(
          assignments.filter((a) => a.active).map((a) => a.user_id),
        );
        const candidates = staff.filter((p) => !activeIds.has(p.user_id));
        const rows = assignments.length
          ? assignments
              .map(
                (a) => `
              <li class="assignment-row" data-assignment-user="${esc(a.user_id)}">
                <div class="assignment-person">
                  <strong>${esc(a.name)}</strong>
                  ${a.email ? `<span class="muted">${esc(a.email)}</span>` : ""}
                  <span class="badge">${esc(roleLabel(a.assignment_role))}</span>
                  ${a.active ? '<span class="badge badge-live">Assigned</span>' : '<span class="badge badge-warn">Revoked</span>'}
                </div>
                ${
                  a.active
                    ? `<button type="button" class="btn secondary" data-revoke-case="${esc(m.id)}" data-revoke-user="${esc(a.user_id)}" data-revoke-role="${esc(a.assignment_role)}">Revoke</button>`
                    : `<button type="button" class="btn secondary" data-reassign-case="${esc(m.id)}" data-reassign-user="${esc(a.user_id)}" data-reassign-role="${esc(a.assignment_role)}">Assign again</button>`
                }
              </li>`,
              )
              .join("")
          : `<li class="muted">No staff assigned to this matter yet.</li>`;
        const options = candidates.length
          ? '<option value="">Choose a staff member</option>' +
            candidates
              .map(
                (p) =>
                  `<option value="${esc(p.user_id)}">${esc(p.name)}${p.email ? ` (${esc(p.email)})` : ""} · ${esc(roleLabel(p.role))}</option>`,
              )
              .join("")
          : '<option value="">No unassigned staff available</option>';
        return `
          <article class="card assignment-matter" data-case-id="${esc(m.id)}">
            <div class="assignment-matter-head">
              <div>
                <p class="eyebrow">${esc(m.file_ref || "Matter")}</p>
                <h3>${esc(m.title || "Untitled matter")}</h3>
              </div>
              <span class="badge">${esc(String(m.stage || "").replace(/_/g, " ") || "open")}</span>
            </div>
            <ul class="assignment-list">${rows}</ul>
            <form class="assignment-form" data-form="assign-staff" data-case-id="${esc(m.id)}">
              <label>Assign staff
                <select name="user_id" ${candidates.length ? "required" : "disabled"}>${options}</select>
              </label>
              <button type="submit" class="btn primary" ${candidates.length ? "" : "disabled"}>Assign to matter</button>
            </form>
          </article>`;
      })
      .join("")}</div>`;
  }

  async function loadBoard() {
    const res = await apiCall({ op: "ops.matter.assignments", scope });
    const result = res?.result;
    if (!result || !Array.isArray(result.matters)) {
      throw new Error(
        "Matter assignments could not be loaded. Please try again.",
      );
    }
    board = {
      matters: result.matters,
      staff: Array.isArray(result.staff) ? result.staff : [],
    };
    renderBoard();
  }

  async function refresh(message = "") {
    try {
      await loadBoard();
      setStatus(message);
    } catch (err) {
      const msg =
        err?.message ||
        "Matter assignments could not be loaded. Please try again.";
      if (!board.matters.length)
        boardEl.innerHTML = renderErrorAlert(msg, {
          retryAction: "refresh-assignments",
        });
      setStatus(msg, true);
    }
  }

  async function changeAssignment({ caseId, userId, role, active }) {
    if (busy) return;
    busy = true;
    const matter = board.matters.find((m) => m.id === caseId);
    const person =
      board.staff.find((p) => p.user_id === userId) ||
      (matter?.assignments || []).find((a) => a.user_id === userId);
    const who = person?.name || "Staff member";
    const label = matter
      ? `${matter.file_ref ? matter.file_ref + " — " : ""}${matter.title || "matter"}`
      : "matter";
    try {
      await apiCall({
        op: "ops.matter.assign",
        scope,
        caseId,
        userId,
        role,
        active,
      });
      await refresh(
        active
          ? `${who} is now assigned to ${label}.`
          : `${who} was revoked from ${label}.`,
      );
    } catch (err) {
      setStatus(
        err?.message || "The assignment could not be saved. Please try again.",
        true,
      );
    } finally {
      busy = false;
    }
  }

  container.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button");
    if (!btn || !container.contains(btn)) return;
    if (
      btn.dataset.action === "refresh-assignments" ||
      btn.dataset.retryAction === "refresh-assignments"
    ) {
      await refresh("Matter assignments refreshed.");
    } else if (btn.dataset.revokeCase) {
      await changeAssignment({
        caseId: btn.dataset.revokeCase,
        userId: btn.dataset.revokeUser,
        role: btn.dataset.revokeRole,
        active: false,
      });
    } else if (btn.dataset.reassignCase) {
      await changeAssignment({
        caseId: btn.dataset.reassignCase,
        userId: btn.dataset.reassignUser,
        role: btn.dataset.reassignRole,
        active: true,
      });
    }
  });

  container.addEventListener("submit", async (ev) => {
    const form = ev.target.closest('[data-form="assign-staff"]');
    if (!form) return;
    ev.preventDefault();
    const userId = String(new FormData(form).get("user_id") || "").trim();
    if (!userId) {
      setStatus("Choose a staff member before assigning.", true);
      return;
    }
    const person = board.staff.find((p) => p.user_id === userId);
    await changeAssignment({
      caseId: form.dataset.caseId,
      userId,
      role: person?.role || "paralegal",
      active: true,
    });
  });

  refresh();
}
