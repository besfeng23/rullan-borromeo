import {
  clientRelease as legacyClientProjection,
  moneyCentavos,
  validateSettings as originalSettings,
} from "./phase3-practice.mjs";
import { randomUUID } from "node:crypto";
import { choice, email, requireThat, uuid, value } from "./common.mjs";
import { audit, many, one } from "./queries.mjs";

export const COUNSEL = "Atty. Rudeza Sheena A. Calibugan";
const SOURCES = [
  {
    label: "Bar examination",
    value: "2020/2021 Philippine Bar Examination, USJ-R",
    source:
      "https://recoletos.ph/2022/04/13/usj-r-produces-208-new-lawyers-registers-85-16-passing-rate-for-first-time-takers/",
  },
  {
    label: "MCLE roster",
    value: "Listed in the MCLE VIII roster dated 28 February 2026",
    source:
      "https://sc.judiciary.gov.ph/wp-content/uploads/2026/03/8th_compliant-list-as-of-February-28-2026.pdf#page=194",
  },
];
const vaultKeys = [
  "firmName",
  "address",
  "contact",
  "roll",
  "ibp",
  "ptr",
  "mcle",
  "notarial",
  "notarialExpiry",
  "ibpChapter",
  "ptrDate",
  "ptrPlace",
];
const safeText = (v, n = 250) => value(v ?? "", n, 0);
const unique = (xs) => [...new Set(xs)];
export const defaultPractice = () => ({
  mode: "solo",
  firmName: "",
  address: "",
  contact: "",
  credentialsOptIn: false,
  roll: "82564",
  ibp: "",
  ptr: "",
  mcle: "",
  notarial: "",
  notarialExpiry: "",
  ibpChapter: "",
  ptrDate: "",
  ptrPlace: "",
  confirmed: [],
});
function normalizeSettings(raw = {}) {
  const s = defaultPractice();
  s.mode = choice(raw.mode ?? s.mode, ["solo", "firm"]);
  requireThat(
    raw.credentialsOptIn === undefined ||
      typeof raw.credentialsOptIn === "boolean",
    400,
    "Choose whether public credentials are visible.",
  );
  s.credentialsOptIn = raw.credentialsOptIn === true;
  for (const k of vaultKeys)
    if (Object.hasOwn(raw, k)) s[k] = safeText(raw[k], 500);
  requireThat(
    raw.confirmed === undefined || Array.isArray(raw.confirmed),
    400,
    "Check the confirmed particulars.",
  );
  s.confirmed = unique(
    (raw.confirmed || []).filter((x) => vaultKeys.includes(x) && s[x]),
  );
  return s;
}
export function fixtureEmail(v) {
  const address = email(v);
  requireThat(
    /\.(?:test|example)$/.test(address),
    400,
    "Use a fictional address ending in .example or .test.",
  );
  return address;
}
export async function publicPractice(db, ctx) {
  const r =
    (await one(db, "SELECT public_practice($1) AS profile", [ctx.firm]))
      ?.profile || {};
  const opts = r.credentialsOptIn === true,
    credentials = opts
      ? [
          ...(!r.roll || r.roll === "82564"
            ? [
                {
                  label: "Roll of Attorneys",
                  value: "82564",
                  source: SOURCES[1].source,
                },
              ]
            : []),
          ...SOURCES,
        ]
      : [];
  return {
    mode: r.mode === "firm" ? "firm" : "solo",
    displayName: r.firmName || COUNSEL,
    credentialsOptIn: opts,
    credentials,
  };
}
export async function readPractice(db, ctx) {
  const raw =
    (
      await one(db, "SELECT settings FROM practice_settings WHERE firm=$1", [
        ctx.firm,
      ])
    )?.settings || {};
  return { ...normalizeSettings(raw), verifiedSources: SOURCES };
}
function pleading(s) {
  const confirmed = new Set(s.confirmed),
    labels = {
      roll: "Roll of Attorneys No.",
      ibpChapter: "IBP Chapter",
      ibp: "IBP O.R. No.",
      ptr: "PTR No.",
      ptrDate: "PTR issue date",
      ptrPlace: "PTR place issued",
      mcle: "MCLE Compliance No.",
      address: "Office address",
      contact: "Office contact",
    };
  const missing = Object.keys(labels).filter((k) => !confirmed.has(k) || !s[k]);
  const lines = [COUNSEL];
  if (s.mode === "firm" && s.firmName && confirmed.has("firmName"))
    lines.push(s.firmName);
  for (const [key, label] of Object.entries(labels))
    if (confirmed.has(key) && s[key]) lines.push(label + " " + s[key]);
  if (missing.length)
    lines.push("[Incomplete signature block · pending attorney confirmation]");
  return { text: lines.join("\n"), complete: missing.length === 0, missing };
}
export async function practiceSettingsAction(db, ctx, op, b, check) {
  await check(db, ctx, ["lawyer"], true);
  if (op === "practice.pleading") return pleading(await readPractice(db, ctx));
  if (op === "practice.settings") {
    const x = originalSettings(b);
    b = {
      mode: x.mode,
      firmName: x.firmName,
      address: x.officeAddress,
      contact: x.officialEmail || x.phone,
      ibp: x.ibpOR,
      ibpChapter: x.ibpChapter,
      ptr: x.ptrNo,
      ptrDate: x.ptrIssued,
      mcle: x.mcleNo,
      notarial: x.notarialSerial,
      notarialExpiry: x.notarialExpiry,
      credentialsOptIn: x.displayCredentials,
      confirmed: [],
    };
    await db.query(
      "INSERT INTO practice_settings(firm,data) VALUES($1,$2::jsonb) ON CONFLICT(firm) DO UPDATE SET data=EXCLUDED.data",
      [ctx.firm, JSON.stringify(x)],
    );
  }
  const prev =
    (
      await one(
        db,
        "SELECT settings FROM practice_settings WHERE firm=$1 FOR UPDATE",
        [ctx.firm],
      )
    )?.settings || defaultPractice();
  const merged = { ...prev, ...b };
  if (!Object.hasOwn(b, "confirmed"))
    merged.confirmed = (prev.confirmed || []).filter(
      (k) => !Object.hasOwn(b, k) || b[k] === prev[k],
    );
  const s = normalizeSettings(merged);
  await db.query(
    "INSERT INTO practice_settings(firm,settings) VALUES($1,$2::jsonb) ON CONFLICT(firm) DO UPDATE SET settings=EXCLUDED.settings",
    [ctx.firm, JSON.stringify(s)],
  );
  await audit(db, ctx, op, ctx.firm);
  return { ok: true };
}
export async function practiceMattersModel(db, ctx, has, out) {
  if (has("lawyer")) {
    out.practice = await readPractice(db, ctx);
    out.ledger = await many(
      db,
      "SELECT id,matter,kind,category,label,state,centavos::float8 AS centavos,proof_source,proof_reference,proof->>'name' AS proof_name,created_at FROM practice_ledger WHERE firm=$1 ORDER BY created_at DESC",
      [ctx.firm],
    );
  }
  if (has("lawyer", "associate"))
    out.research = await many(
      db,
      "SELECT id,matter,title,url,note,created_at FROM practice_research WHERE firm=$1 ORDER BY created_at DESC",
      [ctx.firm],
    );
}
const feeTypes = [
  "Acceptance",
  "Filing / appearance",
  "Retainer",
  "Milestone",
  "Other professional fee",
  "Acceptance Fee",
  "Per-Hearing Appearance Fee",
  "Monthly Retainer",
  "Milestone / Document Fee",
];
const expenseTypes = [
  "Filing fee",
  "Service / courier",
  "Transport",
  "Other expense",
  "BIR / ROD receipt",
  "Certified true copy",
  "Courier",
  "Filing fees",
  "BIR/ROD receipt",
  "BIR / ROD receipts",
  "Certified true copies",
];
export async function practiceMatterAction(db, ctx, m, op, b, check) {
  const id = randomUUID();
  if (op === "finance.approve" || op === "finance.pay") {
    await check(db, ctx, ["lawyer"], true);
    const expected = op === "finance.approve" ? "draft" : "approved",
      next = op === "finance.approve" ? "approved" : "paid";
    const row = await one(
      db,
      "UPDATE practice_ledger SET state=$4 WHERE firm=$1 AND matter=$2 AND id=$3 AND state=$5 RETURNING id",
      [ctx.firm, m.id, uuid(b.id), next, expected],
    );
    requireThat(
      row,
      409,
      "The ledger entry is unavailable or has already changed.",
    );
    await audit(db, ctx, op, row.id);
    return { ok: true };
  }
  if (op === "finance.add") {
    b = {
      ...b,
      label: b.description,
      centavos: moneyCentavos(b.amount),
      proofSource: b.payment_method || "",
      proofReference: b.proof_reference || "",
    };
    op = "ledger.add";
  }
  if (op === "ledger.add") {
    await check(db, ctx, ["lawyer"], true);
    const kind = choice(b.kind, ["fee", "expense"]),
      cat = choice(b.category, kind === "fee" ? feeTypes : expenseTypes);
    requireThat(
      Number.isSafeInteger(b.centavos) &&
        b.centavos > 0 &&
        b.centavos <= 99999999999,
      400,
      "Enter a valid peso amount in whole centavos.",
    );
    const source = choice(b.proofSource ?? "", [
      "",
      "None",
      "BPI",
      "UnionBank",
      "BDO",
      "Metrobank",
      "MetroBank",
      "GCash",
      "Cash",
    ]);
    let proof = null;
    if (b.proof) {
      const name = value(b.proof.name, 120).replace(/[\\/]/g, "_"),
        mime = choice(b.proof.mime, [
          "image/jpeg",
          "image/png",
          "application/pdf",
        ]),
        data = value(b.proof.data, 1398104);
      const header = {
        "image/jpeg": "/9j/",
        "image/png": "iVBORw0KGgo",
        "application/pdf": "JVBERi0",
      }[mime];
      requireThat(
        /^[A-Za-z0-9+/]+={0,2}$/.test(data) &&
          data.length % 4 === 0 &&
          data.startsWith(header),
        400,
        "Choose a synthetic PDF, JPEG or PNG proof, up to 1 MB.",
      );
      proof = { name, mime, data };
    }
    await db.query(
      "INSERT INTO practice_ledger(firm,matter,id,kind,category,label,centavos,proof_source,proof_reference,proof,description,payment_method) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$6,$8)",
      [
        ctx.firm,
        m.id,
        id,
        kind,
        cat,
        value(b.label, 160),
        b.centavos,
        source,
        safeText(b.proofReference, 300),
        proof ? JSON.stringify(proof) : null,
      ],
    );
  } else {
    await check(db, ctx, ["lawyer", "associate"]);
    let u = safeText(b.url, 1500);
    if (u) {
      let url;
      try {
        url = new URL(u);
      } catch {}
      requireThat(
        url?.protocol === "https:" &&
          !url.username &&
          !url.password &&
          !url.port &&
          [
            "lawphil.net",
            "www.lawphil.net",
            "elibrary.judiciary.gov.ph",
            "sc.judiciary.gov.ph",
          ].includes(url.hostname),
        400,
        "Choose an HTTPS link to Lawphil or the Supreme Court.",
      );
      u = url.href;
    }
    await db.query(
      "INSERT INTO practice_research(firm,matter,id,title,url,note) VALUES($1,$2,$3,$4,$5,$6)",
      [ctx.firm, m.id, id, value(b.title, 160), u, safeText(b.note, 2400)],
    );
  }
  await audit(db, ctx, op, id);
  return { id };
}

export async function privateProof(db, ctx, id) {
  requireThat(
    ctx.plane === "office" && ctx.verified,
    403,
    "Office access is required.",
  );
  const row = await one(
    db,
    "SELECT proof FROM practice_ledger WHERE firm=$1 AND id=$2",
    [ctx.firm, uuid(id)],
  );
  requireThat(row?.proof, 404, "Private supporting proof unavailable.");
  return row.proof;
}
export async function releaseProjection(db, ctx) {
  const rows = await many(
    db,
    `SELECT id,matter,kind,title,body,release_kind,snapshot,matter_label AS "matterLabel",stage_label AS stage,release_date::text AS date,created_at FROM releases WHERE firm=$1 AND recipient=$2 AND audience='client' AND revoked IS FALSE AND kind IN ('update','document','milestone','fee') ORDER BY created_at DESC`,
    [ctx.firm, ctx.email],
  );
  return rows.map(({ release_kind, snapshot, ...row }) => {
    if (row.kind === "fee" && Array.isArray(snapshot?.rows)) {
      const allow = legacyClientProjection({
        release_kind: "statement",
        snapshot,
      }).rows;
      return { ...row, rows: allow };
    }
    return row;
  });
}
export async function downloadRelease(db, ctx, id) {
  requireThat(
    ctx.plane === "office" && ctx.verified && ctx.actor === "client",
    403,
    "Open the authorized client preview.",
  );
  const d = await one(
    db,
    "SELECT title,body,binary_snapshot FROM releases WHERE firm=$1 AND id=$2 AND recipient=$3 AND audience='client' AND kind='document' AND (source_id IS NOT NULL OR binary_snapshot) AND revoked IS FALSE",
    [ctx.firm, uuid(id), ctx.email],
  );
  requireThat(d, 404, "This document is not available to this recipient.");
  if (d.binary_snapshot) {
    const file = await one(
      db,
      "SELECT name,mime,content,encoding FROM released_documents WHERE firm=$1 AND release_id=$2",
      [ctx.firm, uuid(id)],
    );
    requireThat(file, 404, "The approved file is unavailable.");
    const suffix = {
      "text/plain": "txt",
      "application/pdf": "pdf",
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/webp": "webp",
    }[file.mime];
    requireThat(suffix, 404, "The approved file type is not available.");
    const stem =
      file.name
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
        .replace(/\.[^.]+$/, "")
        .replace(/^\.+|\.+$/g, "")
        .slice(0, 110) || "Approved document";
    const name = stem + "." + suffix;
    return file.encoding === "text"
      ? { name, mime: file.mime, text: file.content }
      : { ...file, name };
  }
  const base =
    (d.title || "Shared document")
      .replace(/[^\p{L}\p{N} _.-]+/gu, "")
      .replace(/^\.+|\.+$/g, "")
      .slice(0, 90) || "Shared document";
  return {
    name: base.replace(/\.txt$/i, "") + ".txt",
    mime: "text/plain;charset=utf-8",
    text: d.body,
  };
}
export async function addRelease(db, ctx, m, b) {
  const kind = choice(b.kind === "statement" ? "fee" : (b.kind ?? "update"), [
      "update",
      "document",
      "milestone",
      "fee",
    ]),
    audience = choice(b.audience, ["client", "finance"]),
    recipient = fixtureEmail(b.email);
  requireThat(
    audience === "client" || kind === "update",
    400,
    "Use a client recipient for that kind of release.",
  );
  if (b.kind !== undefined)
    requireThat(
      b.approved === true,
      400,
      "Approve exactly the content that this recipient will see.",
    );
  if (audience === "finance")
    requireThat(
      await one(
        db,
        "SELECT 1 FROM memberships WHERE firm=$1 AND email=$2 AND active AND 'finance'=ANY(roles)",
        [ctx.firm, recipient],
      ),
      400,
      "Choose an active finance recipient.",
    );
  let source = null,
    date = null,
    title = safeText(b.title, 180),
    body = value(
      b.body ?? "",
      kind === "document" ? 16000 : 2400,
      kind === "milestone" ? 0 : 1,
    );
  let file = null,
    snapshot = {};
  if (kind === "document" && b.attachment) {
    const a = b.attachment,
      expected = {
        "application/pdf": "JVBERi0",
        "image/png": "iVBORw0KGgo",
        "image/jpeg": "/9j/",
        "image/webp": "UklGR",
      };
    requireThat(
      Object.hasOwn(expected, a.mime) &&
        typeof a.content === "string" &&
        a.content.length > 0 &&
        a.content.length <= 13981016 &&
        a.content.length % 4 === 0 &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(a.content) &&
        a.content.startsWith(expected[a.mime]),
      400,
      "Choose an approved PDF, PNG, JPEG or WebP under 10 MB.",
    );
    const name = value(a.name, 160).replace(/[\\/]/g, "_");
    file = { name, mime: a.mime, content: a.content };
    title = title || name;
  } else if (kind === "document") {
    source = uuid(b.sourceId || b.source_id);
    const d = await one(
      db,
      "SELECT id FROM working_documents WHERE firm=$1 AND matter=$2 AND id=$3",
      [ctx.firm, m.id, source],
    );
    requireThat(d, 404, "The document is not available in this matter.");
    title = title || "Approved document";
    // Snapshot ONLY the attorney-approved text. Neither draft body nor review notes are joined on client reads.
  } else if (kind === "milestone") {
    source = uuid(b.sourceId || b.source_id);
    const w = await one(
      db,
      "SELECT due::text AS date FROM work_items WHERE firm=$1 AND matter=$2 AND id=$3 AND kind IN('deadline','hearing','appointment') AND status='confirmed' AND due IS NOT NULL FOR SHARE",
      [ctx.firm, m.id, source],
    );
    requireThat(w?.date, 409, "Only an attorney-confirmed date can be shared.");
    date = w.date;
    title = title || "Confirmed milestone";
  } else {
    requireThat(
      !b.sourceId && !b.source_id,
      400,
      "Write a separate client-facing summary.",
    );
    if (
      kind === "fee" &&
      (b.includeApprovedRows === true || b.kind === "statement")
    ) {
      const lines = await many(
        db,
        "SELECT kind,category,centavos::float8 AS centavos,state FROM practice_ledger WHERE firm=$1 AND matter=$2 AND state IN ('approved','paid') ORDER BY created_at,id",
        [ctx.firm, m.id],
      );
      requireThat(
        lines.length > 0,
        409,
        "Approve an entry before including it in the client statement.",
      );
      snapshot.rows = lines;
    }
    title = title || (kind === "fee" ? "Fee summary" : "Counsel update");
  }
  const id = randomUUID();
  await db.query(
    "INSERT INTO releases(firm,matter,id,audience,recipient,body,kind,title,source_id,release_date,matter_label,stage_label,release_kind,binary_snapshot,snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)",
    [
      ctx.firm,
      m.id,
      id,
      audience,
      recipient,
      body,
      kind,
      title,
      source,
      date,
      safeText(b.matterLabel, 140),
      safeText(b.stage, 100),
      kind === "fee" ? "statement" : kind,
      !!file,
      JSON.stringify(snapshot),
    ],
  );
  if (file)
    await db.query(
      "INSERT INTO released_documents(firm,release_id,name,mime,content,encoding) VALUES($1,$2,$3,$4,$5,'base64')",
      [ctx.firm, id, file.name, file.mime, file.content],
    );
  await audit(db, ctx, "release.add", id);
  return { id, ok: true };
}
