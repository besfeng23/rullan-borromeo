// Pure format/validation helpers retained from the prior cumulative review. Writes use the current assigned-worker boundary.
import { choice, email, requireThat, value } from "./common.mjs";
export const settingsKeys = [
  "firmName",
  "officeAddress",
  "phone",
  "officialEmail",
  "practiceAreas",
  "ibpChapter",
  "ibpOR",
  "ptrNo",
  "ptrIssued",
  "mcleNo",
  "notarialSerial",
  "notarialExpiry",
];
export const feeCategories = [
  "Acceptance Fee",
  "Per-Hearing Appearance Fee",
  "Monthly Retainer",
  "Milestone / Document Fee",
];
export const expenseCategories = [
  "Filing fees",
  "BIR / ROD receipts",
  "Certified true copies",
  "Courier",
  "Other expense",
];
export const paymentMethods = [
  "",
  "BPI",
  "UnionBank",
  "BDO",
  "Metrobank",
  "GCash",
  "Cash",
];
export const sampleEmail = (s) =>
  typeof s === "string" && /^[^@\s]+@[^@\s]+\.(?:test|example)$/i.test(s);
export function validateSettings(b) {
  const data = {
    mode: choice(b.mode, ["solo", "firm"]),
    displayCredentials: b.displayCredentials === true,
  };
  for (const k of settingsKeys) data[k] = value(b[k] || "", 500, 0);
  if (data.officialEmail) email(data.officialEmail);
  data.team = ["Partner", "Associate", "Legal Secretary"].filter(
    (k) => Array.isArray(b.team) && b.team.includes(k),
  );
  return data;
}
export function moneyCentavos(amount) {
  requireThat(
    typeof amount === "string" && /^\d{1,9}(?:\.\d{1,2})?$/.test(amount),
    400,
    "Enter a positive peso amount with up to two decimal places.",
  );
  const [whole, fraction = ""] = amount.split(".");
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  requireThat(
    Number.isSafeInteger(n) && n > 0 && n <= 100000000000,
    400,
    "Invalid peso amount.",
  );
  return n;
}
// Allowlist the stored snapshot for each release type; malformed snapshots never disclose extra fields.
export function clientRelease(row) {
  const x = {
    id: row.id,
    matter: row.matter,
    body: row.body,
    created_at: row.created_at,
    kind: row.release_kind || "update",
  };
  const s = row.snapshot || {};
  if (typeof s.summary === "string") x.summary = s.summary;
  if (typeof s.stage === "string") x.stage = s.stage;
  if (
    x.kind === "milestone" &&
    typeof s.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(s.date)
  )
    x.date = s.date;
  if (
    x.kind === "document" &&
    typeof s.name === "string" &&
    [
      "text/plain",
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp",
    ].includes(s.mime)
  )
    x.document = { name: s.name, mime: s.mime };
  if (x.kind === "statement" && Array.isArray(s.rows))
    x.rows = s.rows
      .filter(
        (r) =>
          ["fee", "expense"].includes(r.kind) &&
          ["approved", "paid"].includes(r.state) &&
          Number.isSafeInteger(r.centavos) &&
          r.centavos > 0,
      )
      .map((r) => ({
        kind: r.kind,
        category: String(r.category),
        centavos: r.centavos,
        state: r.state,
      }));
  return x;
}
