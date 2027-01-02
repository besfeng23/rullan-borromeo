// 9-Tab Project Folder DMS, Scan Quarantine Display, Matter Upload/Download,
// and Attorney Review & Signature Handoff (Wet-Ink + SC A.M. 24-10-14-SC ENF).
import {
  esc,
  formatManilaDateTime,
  resolveCapabilities,
  formatMatterOption,
  renderSearchablePicker,
  bindSearchablePickers,
  updateSearchablePicker,
  renderErrorAlert,
} from "./portal-pickers.js";
import { uploadDocument, downloadDocument } from "./portal-transfer.js";

const DEFAULT_TABS = [
  { key: "01_intake_engagement", label: "01 Intake & Engagement" },
  { key: "02_pleadings_filings", label: "02 Pleadings & Filings" },
  { key: "03_agency_submissions", label: "03 Agency Submissions" },
  { key: "04_official_receipts", label: "04 Official Receipts" },
  { key: "05_titles_certificates", label: "05 Titles & Certificates" },
  { key: "06_correspondence", label: "06 Correspondence" },
  { key: "07_field_evidence", label: "07 Field Evidence" },
  { key: "08_working_drafts", label: "08 Working Drafts" },
  { key: "09_client_releases", label: "09 Client Releases" },
];

function triggerDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function renderFoldersWorkspace(
  container,
  { scope, membership, apiCall, onNotify, matters = [], getMatters }
) {
  if (!container) return;
  const caps = resolveCapabilities(membership);
  const canSignOrApprove = Boolean(caps.can_sign_or_approve_docs);
  let activeTab = "01_intake_engagement";
  let currentCaseId = "";
  const uploadableTabs = canSignOrApprove
    ? DEFAULT_TABS
    : DEFAULT_TABS.filter((t) => t.key !== "09_client_releases");

  const dmsRequest = (op, fields = {}) => apiCall({ op, ...fields });

  container.innerHTML = `
    <section class="panel ops-panel" data-testid="folders-workspace">
      <div class="panel-head">
        <div>
          <p class="eyebrow">9-Tab Matter Document Management</p>
          <h2>Project Folders &amp; Signature Handoff</h2>
        </div>
      </div>
      <div class="ops-status" data-role="dms-status" role="status" aria-live="polite"></div>

      <form data-form="dms-load" class="field-row dms-load-row">
        ${renderSearchablePicker({
          pickerId: "dms-matter",
          name: "case_id",
          label: "Matter",
          placeholder: "Choose a matter to open 9-tab folders",
          searchPlaceholder: "Search by matter ref or client name…",
          emptyMessage: canSignOrApprove
            ? "No matters available yet. Open a matter in Intake first."
            : "No assigned matters yet. Ask a supervising lawyer to assign you to a matter.",
          items: matters,
          formatLabel: formatMatterOption,
        })}
        <button type="submit" class="btn primary">Load Matter Folders</button>
      </form>

      <div class="tab-bar" data-role="tab-bar" role="tablist">
        ${DEFAULT_TABS.map(
          (t) =>
            `<button type="button" role="tab" class="btn ${t.key === activeTab ? "primary" : "secondary"}" data-tab="${esc(t.key)}" aria-selected="${t.key === activeTab ? "true" : "false"}">${esc(t.label)}</button>`
        ).join("")}
      </div>

      <div class="card">
        <h3>Upload Document to Matter Folder</h3>
        <form data-form="dms-upload" class="stack-form">
          <div class="field-row">
            <label>Destination Folder
              <select name="folder_tab">
                ${uploadableTabs
                  .map((t) => `<option value="${esc(t.key)}"${t.key === "08_working_drafts" ? " selected" : ""}>${esc(t.label)}</option>`)
                  .join("")}
              </select>
            </label>
            <label>Document File (PDF, PNG, JPEG · up to 25 MiB)
              <input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" required />
            </label>
          </div>
          <div class="btn-row">
            <button type="submit" class="btn primary" data-action="dms-upload-submit" ${currentCaseId ? "" : "disabled"}>Upload to Selected Matter</button>
            <span class="muted">${canSignOrApprove ? "Uploaded originals stay private until expressly released." : "Internal folder upload only. Client release and signing remain Lawyer-only."}</span>
          </div>
        </form>
      </div>

      <div data-role="folder-files" class="ops-section-gap"><p class="muted">Select a matter above to view its 9-tab folder documents.</p></div>
    </section>
  `;

  bindSearchablePickers(container);

  const statusEl = container.querySelector('[data-role="dms-status"]');
  const filesEl = container.querySelector('[data-role="folder-files"]');
  const uploadForm = container.querySelector('[data-form="dms-upload"]');
  const uploadBtn = container.querySelector('[data-action="dms-upload-submit"]');
  const folderSelect = uploadForm?.querySelector('[name="folder_tab"]');

  const setStatus = (msg, isErr = false) => {
    if (!msg) {
      statusEl.innerHTML = "";
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
      return;
    }
    if (isErr) {
      statusEl.className = "ops-status";
      statusEl.removeAttribute("role");
      statusEl.removeAttribute("aria-live");
      statusEl.innerHTML = renderErrorAlert(msg, { retryAction: currentCaseId ? "retry-folder" : "" });
    } else {
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
      statusEl.textContent = msg;
    }
    if (onNotify) onNotify(msg, isErr);
  };

  function syncUploadState() {
    if (uploadBtn) uploadBtn.disabled = !currentCaseId;
    if (folderSelect && (canSignOrApprove || activeTab !== "09_client_releases")) {
      folderSelect.value = activeTab;
    }
  }

  async function initMatters() {
    if (typeof getMatters !== "function") return;
    try {
      const loadedMatters = await getMatters();
      if (Array.isArray(loadedMatters)) {
        updateSearchablePicker(container, "dms-matter", loadedMatters, {
          placeholder: "Choose a matter to open 9-tab folders",
          emptyMessage: canSignOrApprove
            ? "No matters available yet. Open a matter in Intake first."
            : "No assigned matters yet. Ask a supervising lawyer to assign you to a matter.",
          formatLabel: formatMatterOption,
        });
        if (!currentCaseId && loadedMatters.length === 1 && loadedMatters[0]?.id) {
          currentCaseId = String(loadedMatters[0].id);
          const sel = container.querySelector('[data-picker-select="dms-matter"]');
          if (sel) sel.value = currentCaseId;
          syncUploadState();
          await loadTab();
        }
      }
    } catch {
      // Handled gracefully when user loads folders
    }
  }

  async function loadTab() {
    syncUploadState();
    if (!currentCaseId) {
      filesEl.innerHTML = `<p class="muted">Select a matter above to view its 9-tab folder documents.</p>`;
      return;
    }
    setStatus("");
    filesEl.innerHTML = `<p class="muted">Loading folder documents…</p>`;
    try {
      const res = await apiCall({
        op: "ops.dms.folders",
        scope,
        caseId: currentCaseId,
        folderTab: activeTab,
      });
      const files = Array.isArray(res?.result?.files) ? res.result.files : [];
      const tabLabel = DEFAULT_TABS.find((t) => t.key === activeTab)?.label || activeTab;
      filesEl.innerHTML = files.length
        ? files
            .map((f) => {
              const isClean = f.scan_status === "clean";
              const scanBadgeClass =
                f.scan_status === "clean"
                  ? "badge badge-live"
                  : f.scan_status === "quarantined"
                    ? "badge badge-error"
                    : "badge badge-warn";
              return `
            <article class="ops-item" data-file-id="${esc(f.id)}">
              <div class="intake-row-top">
                <strong>${esc(f.name)} (v<span class="tabular">${esc(f.version_number || 1)}</span>)</strong>
                <div class="btn-row">
                  <span class="${scanBadgeClass}">${esc(f.scan_status)}</span>
                  <span class="badge">${esc(f.review_status)}</span>
                </div>
              </div>
              <p class="muted">SHA-256: <code class="tabular">${esc((f.content_sha256 || "").slice(0, 16))}…</code> · Uploaded by ${esc(f.uploaded_by_name || "Staff")}${f.created_at ? ` · <span class="tabular">${esc(formatManilaDateTime(f.created_at))}</span>` : ""}</p>
              ${!isClean ? `<p class="warn-callout" role="status">${f.scan_status === "quarantined" ? "Quarantined file — download, signing, and client release are blocked." : "Security scan pending — file cannot be downloaded, signed, or released until verified clean."}</p>` : ""}
              <div class="btn-row">
                ${isClean && f.downloadable !== false ? `<button type="button" class="btn secondary" data-dms-download="${esc(f.id)}">Download</button>` : ""}
                ${isClean && f.review_status === "draft" ? `<button type="button" class="btn secondary" data-review-id="${esc(f.id)}" data-to="ready_for_review">Submit for Lawyer Review</button>` : ""}
                ${
                  canSignOrApprove && isClean
                    ? `
                      <button type="button" class="btn primary" data-review-id="${esc(f.id)}" data-to="approved_for_signing">Approve for Signing</button>
                      <button type="button" class="btn secondary" data-review-id="${esc(f.id)}" data-to="signed_wet_ink">Mark Signed (Wet-Ink)</button>
                      <button type="button" class="btn secondary" data-review-id="${esc(f.id)}" data-to="signed_enf">Mark Signed (SC ENF)</button>
                      <button type="button" class="btn primary" data-review-id="${esc(f.id)}" data-to="released">Release to Client</button>
                    `
                    : ""
                }
              </div>
            </article>`;
            })
            .join("")
        : `<p class="muted">No files in ${esc(tabLabel)} yet.</p>`;
    } catch (err) {
      const msg = err?.message || "We could not load folder files right now. Please try again.";
      filesEl.innerHTML = renderErrorAlert(msg, { retryAction: "retry-folder" });
      setStatus(msg, true);
    }
  }

  const dmsForm = container.querySelector('[data-form="dms-load"]');
  dmsForm?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    currentCaseId = String(fd.get("case_id") || "").trim();
    if (!currentCaseId) {
      setStatus("Please select a matter to open its 9-tab folders.", true);
      return;
    }
    await loadTab();
  });

  dmsForm?.querySelector('[data-picker-select="dms-matter"]')?.addEventListener("change", async (ev) => {
    currentCaseId = String(ev.target.value || "").trim();
    await loadTab();
  });

  uploadForm?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!currentCaseId) {
      setStatus("Select a matter before uploading a document.", true);
      return;
    }
    const fd = new FormData(uploadForm);
    const file = fd.get("file");
    const targetFolder = String(fd.get("folder_tab") || activeTab || "08_working_drafts");
    if (uploadBtn) uploadBtn.disabled = true;
    try {
      await uploadDocument({
        file,
        id: crypto.randomUUID(),
        caseId: currentCaseId,
        scope,
        folderTab: targetFolder,
        request: dmsRequest,
        onProgress: (p) => {
          const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
          setStatus(`${p.phase} · ${pct}%`);
        },
      });
      uploadForm.reset();
      activeTab = targetFolder;
      container.querySelectorAll("[data-tab]").forEach((b) => {
        const active = b.dataset.tab === activeTab;
        b.setAttribute("aria-selected", active ? "true" : "false");
        b.className = active ? "btn primary" : "btn secondary";
      });
      await loadTab();
      setStatus("Document uploaded and verified.");
    } catch (err) {
      setStatus(err?.message || "Document upload failed.", true);
    } finally {
      syncUploadState();
    }
  });

  container.addEventListener("click", async (ev) => {
    const retryBtn = ev.target.closest('[data-retry-action="retry-folder"]');
    if (retryBtn) {
      await loadTab();
      return;
    }
    const tabBtn = ev.target.closest("[data-tab]");
    if (tabBtn) {
      activeTab = tabBtn.dataset.tab;
      container.querySelectorAll("[data-tab]").forEach((b) => {
        const active = b === tabBtn;
        b.setAttribute("aria-selected", active ? "true" : "false");
        b.className = active ? "btn primary" : "btn secondary";
      });
      await loadTab();
      return;
    }
    const dlBtn = ev.target.closest("[data-dms-download]");
    if (dlBtn) {
      const fileId = dlBtn.dataset.dmsDownload;
      dlBtn.disabled = true;
      try {
        const { result } = await apiCall({ op: "office.file", scope, id: fileId });
        const { blob, name } = await downloadDocument({
          descriptor: result,
          op: "office.file.part",
          scope,
          id: fileId,
          request: dmsRequest,
          onProgress: (p) => {
            const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
            setStatus(`${p.phase} · ${pct}%`);
          },
        });
        triggerDownload(blob, name);
        setStatus("Document downloaded.");
      } catch (err) {
        setStatus(err?.message || "Document download failed.", true);
      } finally {
        dlBtn.disabled = false;
      }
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
          toStatus,
        };
        if (toStatus === "signed_enf") {
          const enf = window.prompt("Enter SC A.M. 24-10-14-SC Electronic Notarization Facility (ENF) Reference Number:");
          if (!enf) return;
          payload.enfReferenceNo = enf;
        }
        await apiCall(payload);
        await loadTab();
        setStatus(`Document moved to ${toStatus}.`);
      } catch (err) {
        setStatus(err?.message || "The document review transition was rejected.", true);
      }
    }
  });

  initMatters();
}
