import {
  download,
  esc,
  icon,
  btn,
  link,
  tag,
  empty,
  heading,
  group,
  row,
  choice,
  field,
  check,
  note,
  shortDate,
  peso,
  matterLabel,
  tabs,
  fullName,
} from "./kit.js";
import { sheet } from "./overlays.js";
const pending = "[Pending Attorney Confirmation]";
const fees = [
    "Acceptance",
    "Filing / appearance",
    "Retainer",
    "Milestone",
    "Other professional fee",
    "Acceptance Fee",
    "Per-Hearing Appearance Fee",
    "Monthly Retainer",
    "Milestone / Document Fee",
  ],
  expenses = [
    "Filing fee",
    "Service / courier",
    "Transport",
    "Other expense",
    "BIR / ROD receipt",
    "Certified true copy",
  ];
const privateFields = [
  ["roll", "Roll number"],
  ["ibp", "IBP particulars"],
  ["ibpChapter", "IBP chapter"],
  ["ptr", "PTR particulars"],
  ["ptrDate", "PTR issue date"],
  ["ptrPlace", "PTR place issued"],
  ["mcle", "MCLE certificate"],
  ["notarial", "Notarial commission"],
  ["notarialExpiry", "Notarial expiry"],
  ["address", "Office address"],
  ["contact", "Office contact"],
];
const safeSource = (v) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      [
        "lawphil.net",
        "www.lawphil.net",
        "sc.judiciary.gov.ph",
        "elibrary.judiciary.gov.ph",
      ].includes(u.hostname)
      ? u.href
      : "";
  } catch {
    return "";
  }
};
const money = (s) => {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(s).trim());
  if (!match) throw Error("Enter an amount with at most two decimal places.");
  return Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
};
const options = (m) => (m.matters || []).map((x) => [x.id, x.title]);
const firmName = (p) =>
  p.mode === "firm" ? p.firmName || "Local partnership preview" : fullName;
export function practicePage(m, s) {
  const ms = m.matters || [],
    matterName = (id) =>
      ms.find((x) => x.id === id)?.title || "Assigned matter";
  if (s.route === "billing") {
    const ledger = m.ledger || [];
    return (
      heading(
        "Practice operations",
        "Billing",
        btn("Add entry", "ledger", "", true, "plus"),
      ) +
      '<p class="subtitle">Private matter ledger · Philippine pesos</p>' +
      ["fee", "expense"]
        .map((k) => {
          const a = ledger.filter((e) => e.kind === k);
          return group(
            k === "fee" ? "Professional fees" : "Liquidation of expenses",
            a.length
              ? a
                  .map((e) =>
                    row(
                      e.label,
                      [
                        matterName(e.matter),
                        e.category,
                        e.state || "draft",
                        e.proof_source || "",
                        e.proof_reference
                          ? "Private ref: " + e.proof_reference
                          : "",
                        shortDate(e.created_at),
                      ]
                        .filter(Boolean)
                        .join(" · "),
                      '<div class="ledger-actions">' +
                        (e.proof_name
                          ? link("Private proof", "proof", e.id)
                          : "") +
                        (e.state === "approved"
                          ? link("Record payment", "local-pay", e.id)
                          : !e.state || e.state === "draft"
                            ? link("Approve entry", "local-approve", e.id)
                            : "") +
                        "</div>",
                      icon(k === "fee" ? "brief" : "paper"),
                      '<strong class="money">' +
                        esc(peso(e.centavos)) +
                        "</strong>",
                    ),
                  )
                  .join("")
              : empty(
                  k === "fee"
                    ? "No professional fees recorded."
                    : "No expenses recorded.",
                ),
            '<strong class="money total">' +
              esc(peso(a.reduce((o, e) => o + Number(e.centavos), 0))) +
              "</strong>",
          );
        })
        .join("") +
      '<p class="footnote">' +
      icon("lock") +
      "Ledger entries and supporting evidence are private. Prepare a separate fee statement to share with a client.</p>"
    );
  }
  if (s.route === "research") {
    const term = s.researchFilter?.toLowerCase() || "",
      rs = (m.research || []).filter((x) =>
        (x.title + " " + x.note + " " + matterName(x.matter))
          .toLowerCase()
          .includes(term),
      );
    return (
      heading(
        "Practice library",
        "Research",
        btn("Add research", "research-add", "", true, "plus"),
      ) +
      '<label class="search-field collection-search">' +
      icon("search") +
      '<input type="search" id="research-filter" aria-label="Search research" value="' +
      esc(s.researchFilter || "") +
      '" placeholder="Search titles, notes or matters"></label>' +
      group(
        "Saved by matter",
        rs.length
          ? rs
              .map(
                (e) =>
                  '<article class="research-entry"><p class="eyebrow">' +
                  esc(matterName(e.matter)) +
                  "</p><h3>" +
                  esc(e.title) +
                  "</h3><p>" +
                  esc(e.note) +
                  "</p>" +
                  (safeSource(e.url)
                    ? '<p class="source-url"><a href="' +
                      esc(safeSource(e.url)) +
                      '" target="_blank" rel="noopener noreferrer">Open primary source</a></p>'
                    : "") +
                  "</article>",
              )
              .join("")
          : empty(
              "No matching research.",
              "Save a note or a primary-source citation to a matter.",
            ),
      )
    );
  }
  const p = m.practice || {},
    flags = Array.isArray(p.confirmed) ? p.confirmed : [];
  return (
    heading("Practice operations", "Settings") +
    group(
      "Practice identity",
      row(
        firmName(p),
        p.mode === "firm" ? "Partnership preview" : "Individual counsel",
        link("Edit identity", "practice-edit"),
        icon("brief"),
      ) +
        row(
          "Public credentials",
          p.credentialsOptIn
            ? "Opted in · verified public fields only"
            : "Off · hidden on the public page",
          link("Review settings", "practice-edit"),
          icon("shield"),
        ) +
        row(
          "Attorney profile",
          "View the local public surface.",
          link("Preview profile", "surface", "site"),
          icon("globe"),
        ),
    ) +
    group(
      "Attorney particulars",
      '<p class="section-note">Private. Confirmation applies to each field separately.</p><dl class="facts">' +
        privateFields
          .map(
            ([k, l]) =>
              "<div><dt>" +
              l +
              "</dt><dd>" +
              esc(p[k] || pending) +
              (p[k]
                ? " " +
                  tag(
                    flags.includes(k) ? "Confirmed" : "Unconfirmed",
                    flags.includes(k) ? "green" : "warm",
                  )
                : "") +
              "</dd></div>",
          )
          .join("") +
        '</dl><div class="inline-tools">' +
        btn("Edit particulars", "practice-edit") +
        btn("Pleading block", "pleading", "", "", "paper") +
        "</div>",
    ) +
    group(
      "Practice reminders",
      row(
        "January review",
        "Verify current IBP and PTR particulars with the attorney. Local reminder only.",
        "",
        "",
      ) +
        row(
          "Team roles",
          "Associate, coordinator and finance are planned roles. This preview does not invite or authorize anyone.",
          "",
          "",
        ),
    ) +
    group(
      "Workspace records",
      row(
        "Current records",
        "Fictional data in this browser session.",
        link("Workspace info", "sample"),
        icon("lock"),
      ) +
        row(
          "Export records",
          "Authorized local records only; private particulars and payment evidence excluded.",
          link("Export records", "export"),
          icon("export"),
        ) +
        row(
          "Reset workspace",
          "Remove local entries and restore the starting records.",
          link("Reset workspace", "reset"),
          icon("refresh"),
        ),
    )
  );
}
export async function practiceAction(
  act,
  id,
  { m, s, action, call, changed, flash },
) {
  if (act === "local-approve" || act === "local-pay") {
    const item = (m.ledger || []).find((e) => e.id === id);
    if (!item) throw Error("Ledger entry unavailable.");
    const pay = act === "local-pay",
      title = pay ? "Record local payment" : "Approve ledger entry";
    sheet(
      title,
      note(
        pay
          ? "This records a sample payment status. No money moves, and nothing is sent to the client."
          : "This marks the record approved for separately reviewed statements; it does not release the entry to anyone.",
      ) +
        check(
          pay ? "Mark this sample entry paid." : "Approve this sample entry.",
          "ack",
          true,
        ),
      {
        form: true,
        submit: pay ? "Record payment locally" : "Approve entry",
        handler: async () => {
          await action(pay ? "finance.pay" : "finance.approve", {
            matter: item.matter,
            id: item.id,
          });
          await changed(
            pay
              ? "Payment recorded locally."
              : "Ledger entry approved locally.",
          );
        },
      },
    );
    return true;
  }
  if (act === "proof") {
    const proof = await call("proof", { id });
    const bytes = Uint8Array.from(atob(proof.data), (ch) => ch.charCodeAt(0));
    download(proof.name, proof.mime, bytes);
    flash("Private supporting proof downloaded.");
    return true;
  }
  if (act === "ledger") {
    if (!(m.matters || []).length)
      throw Error("Open an assigned matter first.");
    sheet(
      "Add ledger entry",
      choice("Matter", "matter", options(m), id) +
        choice(
          "Entry type",
          "kind",
          [
            ["fee", "Professional fee"],
            ["expense", "Expense"],
          ],
          "fee",
        ) +
        choice("Category", "category", fees, fees[0]) +
        field("Description", "label") +
        field("Amount (PHP)", "amount", {
          type: "number",
          min: "0.01",
          step: "0.01",
        }) +
        choice(
          "Proof source (private)",
          "proofSource",
          [
            ["", "Not recorded"],
            ...["BPI", "UnionBank", "BDO", "Metrobank", "GCash"].map((v) => [
              v,
              v,
            ]),
          ],
          "",
          false,
        ) +
        field("Proof reference (private)", "proofReference", {
          required: false,
          hint: "Fictional reference only. It is never included in a client statement.",
        }) +
        '<label class="field">Private supporting proof<input type="file" name="proof" accept="application/pdf,image/png,image/jpeg"><small>Optional fictional PDF, JPEG or PNG, up to 1 MB. Never shown to clients.</small></label>',
      {
        form: true,
        submit: "Save entry",
        handler: async (b, form) => {
          const centavos = money(b.amount);
          if (centavos <= 0)
            throw Error("The amount must be greater than zero.");
          const file = form.elements.proof.files[0];
          let proof;
          if (file) {
            if (
              file.size < 1 ||
              file.size > 1048576 ||
              !["application/pdf", "image/png", "image/jpeg"].includes(
                file.type,
              )
            )
              throw Error("Choose a fictional PDF, JPEG or PNG up to 1 MB.");
            const xml = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () =>
                reject(Error("Could not read the selected file."));
              reader.readAsDataURL(file);
            });
            proof = {
              name: file.name,
              mime: file.type,
              data: String(xml).split(",").pop(),
            };
          }
          await action("ledger.add", {
            proof,
            matter: b.matter,
            kind: b.kind,
            category: b.category,
            label: b.label,
            centavos,
            proofSource: b.proofSource,
            proofReference: b.proofReference,
          });
          await changed("Ledger entry saved.");
        },
        onMount: (d) => {
          const field = d.querySelector('[name="kind"]'),
            cat = d.querySelector('[name="category"]');
          field.onchange = () => {
            cat.replaceChildren(
              ...(field.value === "expense" ? expenses : fees).map(
                (x) => new Option(x, x),
              ),
            );
          };
        },
      },
    );
    return true;
  }
  if (act === "research-add") {
    if (!(m.matters || []).length)
      throw Error("Open an assigned matter first.");
    sheet(
      "Add matter research",
      choice("Matter", "matter", options(m), id) +
        field("Title", "title") +
        field("Primary source URL", "url", {
          type: "url",
          required: false,
          max: 1000,
          hint: "Optional: Lawphil, Supreme Court, or Supreme Court E-Library.",
        }) +
        field("Private research note", "note", { type: "textarea", max: 1200 }),
      {
        form: true,
        submit: "Save research",
        handler: async (b) => {
          await action("research.add", b);
          await changed("Research saved to the matter.");
        },
      },
    );
    return true;
  }
  if (act === "practice-edit") {
    const p = m.practice || {},
      confirmed = Array.isArray(p.confirmed) ? p.confirmed : [];
    sheet(
      "Edit practice settings",
      choice(
        "Practice mode",
        "mode",
        [
          ["solo", "Individual Counsel"],
          ["firm", "Partnership preview"],
        ],
        p.mode || "solo",
      ) +
        field("Partnership display name", "firmName", {
          val: p.firmName,
          required: false,
          hint: "Leave blank to use a clearly local placeholder.",
        }) +
        check(
          "Attorney confirmed: partnership display name",
          "confirm-firmName",
          false,
          confirmed.includes("firmName"),
        ) +
        check(
          "Show verified public credentials on the attorney profile",
          "credentialsOptIn",
          false,
          p.credentialsOptIn,
        ) +
        note(
          "IBP, PTR, MCLE certificate and notarial particulars are never public. Enter only fictional test particulars in this preview.",
        ) +
        "<h3>Private attorney particulars</h3>" +
        privateFields
          .map(
            ([k, l]) =>
              '<div class="confirmed-field">' +
              field(l, k, {
                val: p[k],
                required: false,
                placeholder: pending,
              }) +
              check(
                "Attorney confirmed: " + l.toLowerCase(),
                "confirm-" + k,
                false,
                confirmed.includes(k),
              ) +
              "</div>",
          )
          .join(""),
      {
        form: true,
        submit: "Save settings",
        handler: async (b) => {
          const keys = privateFields.map(([k]) => k);
          const confirmed = [...keys, "firmName"].filter(
            (k) => b["confirm-" + k] && b[k]?.trim(),
          );
          const data = Object.fromEntries(
            ["mode", "firmName", ...keys].map((k) => [k, b[k] || ""]),
          );
          await action("practice.save", {
            ...data,
            credentialsOptIn: !!b.credentialsOptIn,
            confirmed,
          });
          await changed("Practice settings saved.");
        },
      },
    );
    return true;
  }
  if (act === "pleading") {
    const data = await action("practice.pleading", {});
    sheet(
      "Pleading block",
      "<p>" +
        tag(
          data.complete
            ? "Confirmed particulars"
            : "Incomplete · attorney confirmation required",
          data.complete ? "green" : "warm",
        ) +
        '</p><pre class="pleading-block" id="pleading-text">' +
        esc(data.text) +
        "</pre>",
      {
        footer:
          btn("Close", "close") +
          btn("Copy exact text", "copy-pleading", "", true, "files"),
      },
    );
    return true;
  }
  if (act === "copy-pleading") {
    const area = document.getElementById("pleading-text");
    if (!area) throw Error("Open the pleading block first.");
    try {
      await navigator.clipboard.writeText(area.textContent);
      flash("Pleading block copied.");
    } catch {
      const range = document.createRange();
      range.selectNodeContents(area);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      flash("Text selected. Use the system Copy command.");
    }
    return true;
  }
  return false;
}
