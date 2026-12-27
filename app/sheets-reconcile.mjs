import { createHash } from "node:crypto";
import { Problem, requireThat, value, uuid } from "./common.mjs";

const SUPERVISING_LAWYER_ROLES = new Set(["review_operator", "managing_partner", "admin", "attorney"]);

export const SHEETS_OPERATIONS = new Set([
  "ops.sheets.list",
  "ops.sheets.preview",
  "ops.sheets.reconcile",
  "ops.sheets.resolve"
]);

/**
 * Deterministic read-only reconciliation between an external Google Sheet export
 * (e.g., master tracker) and the practice's canonical matters/workstreams.
 * STRICTLY READ-ONLY: zero write-back to Google Sheets is permitted.
 */
export function computeSheetReconciliation(sheetRows, nomotheaCases = []) {
  const byRef = new Map();
  for (const c of nomotheaCases) {
    const key = String(c.file_ref || c.reference || "").trim().toUpperCase();
    if (key) byRef.set(key, c);
  }

  const results = [];
  let matched = 0;
  let mismatches = 0;
  let missingInNomothea = 0;

  for (let i = 0; i < sheetRows.length; i++) {
    const row = sheetRows[i] || {};
    const rowNumber = Number.isInteger(row.row_number) && row.row_number > 0 ? row.row_number : i + 2;
    const externalRef = String(row.external_ref || row.file_ref || row.matter_ref || "").trim();
    if (!externalRef) continue;
    const sheetStatus = String(row.sheet_status || row.status || "").trim();
    const sheetDue = String(row.due_date || "").trim();

    const match = byRef.get(externalRef.toUpperCase());
    if (!match) {
      missingInNomothea++;
      results.push({
        row_number: rowNumber,
        external_ref: externalRef,
        case_id: null,
        sheet_status: sheetStatus,
        nomothea_status: "",
        discrepancy_kind: "missing_in_nomothea",
        diff_payload: { sheet_row: row }
      });
      continue;
    }

    const nomotheaStatus = String(match.stage || match.status || "").trim();
    const nomotheaDue = String(match.due_date || "").trim();
    let discrepancyKind = "matched";
    const diff = {};

    if (sheetStatus && nomotheaStatus && sheetStatus.toLowerCase() !== nomotheaStatus.toLowerCase()) {
      discrepancyKind = "status_mismatch";
      diff.status = { sheet: sheetStatus, nomothea: nomotheaStatus };
      mismatches++;
    } else if (sheetDue && nomotheaDue && sheetDue !== nomotheaDue) {
      discrepancyKind = "date_mismatch";
      diff.due_date = { sheet: sheetDue, nomothea: nomotheaDue };
      mismatches++;
    } else {
      matched++;
    }

    results.push({
      row_number: rowNumber,
      external_ref: externalRef,
      case_id: match.id || null,
      sheet_status: sheetStatus,
      nomothea_status: nomotheaStatus,
      discrepancy_kind: discrepancyKind,
      diff_payload: diff
    });
  }

  const checksum = createHash("sha256").update(JSON.stringify(results)).digest("hex");
  return {
    syncMode: "read_only",
    writeBackEnabled: false,
    checksum,
    summary: {
      totalRows: results.length,
      matched,
      mismatches,
      missingInNomothea
    },
    rows: results
  };
}

export async function sheetsAction(op, b, { membership, rawRpc }) {
  const s = b.scope;
  const role = membership?.role;
  const p = b.payload && typeof b.payload === "object" && !Array.isArray(b.payload) ? b.payload : b;

  requireThat(SUPERVISING_LAWYER_ROLES.has(role), 403, "Only supervising lawyers may access read-only Google Sheets reconciliation.");

  if (op === "ops.sheets.list") {
    return rawRpc("nomothea_sheet_sync_list", { s });
  }

  if (op === "ops.sheets.preview" || op === "ops.sheets.reconcile") {
    // Hard-block any attempt to request write-back
    requireThat(p.writeBack !== true && p.write_back !== true && p.syncMode !== "write_back", 403, "Google Sheets reconciliation is strictly read-only. Write-back is disabled.");
    requireThat(Array.isArray(p.rows) && p.rows.length <= 2000, 400, "Provide up to 2,000 sheet rows for read-only reconciliation.");

    let existingCases = Array.isArray(p.nomotheaCases) ? p.nomotheaCases : null;
    if (!existingCases) {
      try {
        const office = await rawRpc("nomothea_portal_office", { s });
        existingCases = Array.isArray(office?.cases) ? office.cases : [];
      } catch {
        existingCases = [];
      }
    }
    const computed = computeSheetReconciliation(p.rows, existingCases);

    if (op === "ops.sheets.preview") {
      return computed;
    }

    const spreadsheetId = value(p.spreadsheetId || p.spreadsheet_id, 160);
    const sheetName = value(p.sheetName || p.sheet_name, 120);

    const persisted = await rawRpc("nomothea_sheet_sync_ingest", {
      s,
      b: {
        spreadsheet_id: spreadsheetId,
        sheet_name: sheetName,
        checksum: computed.checksum,
        rows: computed.rows
      }
    });

    return {
      ...computed,
      persisted
    };
  }

  if (op === "ops.sheets.resolve") {
    const state = value(p.resolutionState || p.resolution_state, 40);
    requireThat(["open", "accepted_nomothea", "updated_from_sheet", "dismissed"].includes(state), 400, "Invalid resolution state.");
    return rawRpc("nomothea_sheet_reconcile_resolve", {
      s,
      target_row: uuid(p.rowId || p.row_id),
      p_state: state
    });
  }

  throw new Problem(404, "Unknown sheets reconciliation action.");
}
