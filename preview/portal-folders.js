// 9-Tab Project Folder DMS, Scan Quarantine Display, and Attorney Review & Signature Handoff
// (Wet-Ink + SC A.M. 24-10-14-SC ENF).

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const DEFAULT_TABS = [
  { key: "01_intake_engagement", label: "01 Intake & Engagement" },
  { key: "02_pleadings_filings", label: "02 Pleadings & Filings" },
  { key: "03_agency_submissions", label: "03 Agency Submissions" },
  { key: "04_official_receipts", label: "04 Official Receipts" },
  { key: "05_titles_certificates", label: "05 Titles & Certificates" },
  { key: "06_correspondence", label: "06 Correspondence" },
  { key: "07_field_evidence", label: "07 Field Evidence" },
  { key: "08_working_drafts", label: "08 Working Drafts" },
  { key: "09_client_releases", label: "09 Client Releases" }
];

export function renderFoldersWorkspace(container, { scope, membership, apiCall, onNotify }) {
  if (!container) return;
  const canSignOrApprove = Boolean(membership?.capabilities?.can_sign_or_approve_docs);
  let activeTab = "01_intake_engagement";
  let currentCaseId = "";

  container.innerHTML = `
    <section class="panel ops-panel" data-testid="folders-workspace">
      <div class="panel-head">
        <div>
          <p class="eyebrow">9-Tab Matter Document Management</p>
          <h2>Project Folders &amp; Signature Handoff</h2>
        </div>
      </div>
      <div class="ops-status" data-role="dms-status" aria-live="polite"></div>

      <form data-form="dms-load" class="field-row" style="margin-bottom:1rem;">
        <label>Matter ID (UUID) <input name="case_id" required placeholder="Enter Matter UUID to open 9-tab DMS" /></label>
        <button type="submit" class="btn primary">Load Matter Folders</button>
      </form>

      <div class="tab-bar" data-role="tab-bar" role="tablist">
        ${DEFAULT_TABS.map(
          (t) =>
            `<button type="button" role="tab" class="btn secondary" data-tab="${esc(t.key)}" aria-selected="${t.key === activeTab ? "true" : "false"}">${esc(t.label)}</button>`
        ).join("")}
      </div>

      <div data-role="folder-files" style="margin-top:1rem;"><p class="muted">Enter a Matter ID above to view its 9-tab folder documents.</p></div>
    </section>
  `;

  const statusEl = container.querySelector('[data-role="dms-status"]');
  const filesEl = container.querySelector('[data-role="folder-files"]');

  const setStatus = (msg, isErr = false) => {
    statusEl.textContent = msg;
    statusEl.className = isErr ? "ops-status error" : "ops-status";
    if (onNotify) onNotify(msg, isErr);
  };

  async function loadTab() {
    if (!currentCaseId) return;
    try {
      const res = await apiCall({
        op: "ops.dms.folders",
        scope,
        caseId: currentCaseId,
        folderTab: activeTab
      });
      const files = Array.isArray(res?.result?.files) ? res.result.files : [];
      filesEl.innerHTML = files.length
        ? files
            .map(
              (f) => `
            <article class="ops-item">
              <strong>${esc(f.name)} (v${esc(f.version_number || 1)})</strong>
              <span class="badge">${esc(f.scan_status)}</span>
              <span class="badge">${esc(f.review_status)}</span>
              <p class="muted">SHA-256: <code>${esc((f.content_sha256 || "").slice(0, 16))}…</code> · Bucket: ${esc(f.storage_bucket || "inline")}</p>
              <div class="btn-row">
                ${f.review_status === "draft" ? `<button type="button" class="btn secondary" data-review-id="${esc(f.id)}" data-to="ready_for_review">Submit for Lawyer Review</button>` : ""}
                ${
                  canSignOrApprove && f.scan_status === "clean"
                    ? `
                      <button type="button" class="btn primary" data-review-id="${esc(f.id)}" data-to="approved_for_signing">Approve for Signing</button>
                      <button type="button" class="btn secondary" data-review-id="${esc(f.id)}" data-to="signed_wet_ink">Mark Signed (Wet-Ink)</button>
                      <button type="button" class="btn secondary" data-review-id="${esc(f.id)}" data-to="signed_enf">Mark Signed (SC ENF)</button>
                      <button type="button" class="btn primary" data-review-id="${esc(f.id)}" data-to="released">Release to Client</button>
                    `
                    : ""
                }
              </div>
            </article>`
            )
            .join("")
        : `<p class="muted">No files in ${esc(activeTab)} yet.</p>`;
    } catch (err) {
      setStatus(err?.message || "Could not load folder files.", true);
    }
  }

  container.querySelector('[data-form="dms-load"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    currentCaseId = String(fd.get("case_id") || "").trim();
    await loadTab();
  });

  container.addEventListener("click", async (ev) => {
    const tabBtn = ev.target.closest("[data-tab]");
    if (tabBtn) {
      activeTab = tabBtn.dataset.tab;
      container.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", b === tabBtn ? "true" : "false"));
      await loadTab();
      return;
    }
    const revBtn = ev.target.closest("[data-review-id]");
    if (revBtn) {
      const toStatus = revBtn.dataset.to;
      try {
        const payload = {
          op: "ops.dms.review_transition",
          scope,
          fileId: revBtn.dataset.reviewId,
          toStatus
        };
        if (toStatus === "signed_enf") {
          const enf = window.prompt("Enter SC A.M. 24-10-14-SC Electronic Notarization Facility (ENF) Reference Number:");
          if (!enf) return;
          payload.enfReferenceNo = enf;
        }
        await apiCall(payload);
        setStatus(`Document moved to ${toStatus}.`);
        await loadTab();
      } catch (err) {
        setStatus(err?.message || "Review transition rejected.", true);
      }
    }
  });
}
