// Editorial reading guide for specific questions. Offsets refer to the normalized
// public section. Review the full passage and limits before updating any pin.
// [edition, section, first character, exclusive end, SHA-256, point for counsel]
import { digest } from "./common.mjs";
const guides = [
  {
    label: "Rule 13-A coverage",
    question: "Which proceedings does Rule 13-A cover?",
    limit:
      "Confirm the forum, case type, publication and operative edition before applying the rule.",
    readings: [
      [
        "amendment",
        1,
        205,
        592,
        "f7ac3db65ab9d71e9565c4c4b1516d6592e31e7f5a333652a8232be5a6ae129e",
        "The 2025 replacement names nullity and annulment proceedings alongside covered civil cases. Other special proceedings are excluded.",
      ],
      [
        "rule13a",
        1,
        204,
        354,
        "e0d1fe5dadc7349ba14a4c5f4925f6245f9b2286b2f82f36f57a3f16ecab8790",
        "Historical comparison only. The 2024 clause confined coverage to civil cases in first- and second-level courts.",
      ],
    ],
  },
  {
    label: "Emailed order",
    question: "What should I check on an emailed final order?",
    limit:
      "Check coverage and the type of order first. A forwarded email, upload time or notification alone cannot resolve service.",
    readings: [
      [
        "rule13a",
        11,
        66,
        416,
        "3c00cbd5239a2181e6187b397962bf10c8b209e98a99960ad644d692a38c6278",
        "For the specified court issuances, inspect the original court message header and addresses of record. Read the rest of section 11 for failed delivery.",
      ],
      [
        "rule13a",
        13,
        39,
        282,
        "62c7fab37f819d2602fb3378117b349853572cf44a7c9a96e50b59d4a21ae72b",
        "The general rule addresses known non-delivery. Do not substitute it for the special rule governing the particular issuance.",
      ],
      [
        "rule13a",
        15,
        32,
        335,
        "8cb2679491f3eea33ce23865589c234b658978be9638bd4c0ee32c501af232e8",
        "Preserve sending and receipt metadata. The court can require additional proof.",
      ],
    ],
  },
  {
    label: "Court portal",
    question: "Does Supreme Court portal filing also settle service?",
    limit:
      "Check the filing date, tribunal, filer, document type, section 2 exclusions and later directions. This transition text concerns the Supreme Court.",
    readings: [
      [
        "portal",
        1,
        1442,
        2013,
        "1e84012e19ab0caffc50b13f4b85edc52252ea3a777e647278ba7c6229936557",
        "The October phase distinguishes initiatory papers and extension motions from later papers in docketed cases.",
      ],
      [
        "portal",
        2,
        29,
        272,
        "5b6aeb179025e389774d215a69ec5fcab0af4afe50dbeba26bc663d842a8e4b4",
        "Check the full excluded-case list before deciding whether the portal provisions apply.",
      ],
      [
        "portal",
        7,
        22,
        163,
        "ca46236ececa3e31e931b68237a56958760a7b1caf8aec98485f4f11836045e8",
        "The service clause preserves the Rules of Court unless the Court authorizes otherwise. Read it alongside the specific filing provision.",
      ],
    ],
  },
  {
    label: "Remote request",
    question: "How should a requested remote appearance be prepared?",
    limit:
      "Check exceptions, current court instructions, place of appearance and any applicable waivers. A request does not establish permission.",
    readings: [
      [
        "video",
        3,
        38,
        253,
        "c61615885a84e7d7a60d6fc97d08d503f4d4567e7c1c79d09c868e358ac0a766",
        "Verify that the tribunal is included before relying on the remote-hearing procedure.",
      ],
      [
        "video",
        5,
        47,
        626,
        "e2075af2a7c178562c6578c734b01b76a6862f5c739393db184d67ed2f76813b",
        "Check written-motion timing, witness and exhibit details, location and email. Inspect the full section for readiness requirements.",
      ],
      [
        "video",
        9,
        384,
        475,
        "c7766958533c3c5a229bb4b360cee1b0c2eee4ed6ffecc73463a0263918c9ad2",
        "When a request is denied, check the direction for the in-person appearance on the existing schedule.",
      ],
    ],
  },
  {
    label: "Online hearing",
    question: "What changes after a hearing moves online?",
    limit:
      "Verify the operative hearing order, exceptions and posting of the guidelines. Check later or special procedures independently.",
    readings: [
      [
        "video",
        18,
        69,
        381,
        "82aaabf319e5650e2db196b04cd1cab5cbb3b7ad7eb2ffce20be028c716c4a2e",
        "Check the court invitation and recipient addresses. Note the small-claims qualification and review the restrictions on sharing links.",
      ],
      [
        "video",
        21,
        46,
        182,
        "a2cb0c8b6f5f9710bf0513318270fb995abd9daf950b42f2c4bb9469520b4c5f",
        "The remote appearance protocol calls for early arrival in the virtual waiting area.",
      ],
      [
        "video",
        12,
        62,
        611,
        "49658ecea6d8e2a0a2f9f5509ea0e6a3e22d6390cb401fcd20a8b5c6e7e8a430",
        "An order during a remote hearing may affect periods as if issued in person. Verify the order and the record of technical issues.",
      ],
    ],
  },
  {
    label: "Electronic exhibit",
    question: "What proof supports an electronic exhibit?",
    limit:
      "These are distinct evidentiary questions. Check the current rules, document type, purpose of offer, exceptions and foundation with counsel.",
    readings: [
      [
        "commerce",
        12,
        100,
        323,
        "242319642d86da114009e2879edf6ae26ffa50714ca9a3d8aa2fb1c3346803a1",
        "Electronic form alone is not a ground for exclusion under this provision. That does not authenticate an exhibit.",
      ],
      [
        "authentication",
        1,
        45,
        203,
        "23003bd43af6ab9210fb7d10c3003634ae33bb81b57ee1f812d8c098fcd8b0fa",
        "Rule 5 as quoted places the authenticity burden on the proponent.",
      ],
      [
        "authentication",
        2,
        39,
        577,
        "cff7b576b35bdf51720a6bcb05808dc22b152038bbbb6bdffea32ad0d376bb27",
        "For a private electronic document offered as authentic, the quoted rule identifies alternative forms of proof, including proof of integrity and reliability.",
      ],
    ],
  },
  {
    label: "Affidavits",
    question: "Does a new hearing date require an affidavit review?",
    limit:
      "The decision quotes partial clauses only. Verify the triggering event, operative orders, applicable filing rules and any earlier default before calculating time.",
    readings: [
      [
        "affidavits",
        2,
        91,
        338,
        "941af2702ae2d526cf662733ec112319b7af3a95c8c460327ec08002e2fcd5fe",
        "The quoted provision links submission and service to specified proceedings. A new hearing date alone does not establish a new deadline.",
      ],
      [
        "affidavits",
        10,
        73,
        489,
        "e9c2ef8521746c6de82d9098118bb5fe37366ed0796bd7c7bfc8a86aef52ab62",
        "The quoted provision addresses waiver and limited discretionary late submission. It does not promise relief.",
      ],
    ],
  },
];
export function questionReadings(verified) {
  return guides.map(({ label, question, limit, readings }) => {
    const results = [],
      missing = [];
    for (const [code, section, start, end, hash, why] of readings) {
      const text = verified
        .find((b) => b.code === code)
        ?.sections.find((s) => s.section === section)?.body;
      const passage = text?.slice(start, end);
      if (!passage || digest(passage) !== hash) {
        missing.push({ code, section });
        continue;
      }
      results.push({ code, section, passage, why });
    }
    return { label, question, limit, results, missing };
  });
}
