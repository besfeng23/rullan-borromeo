import { randomUUID } from "node:crypto";
import { examples } from "../app/design.mjs";
const people = [
  "lawyer",
  "admin",
  "associate",
  "coordinator",
  "finance",
  "client",
  "provider",
];
const daybook = {
  laurel: [
    "Estate inventory review",
    "Prepare the inventory for review",
    "Call the family representative",
  ],
  northline: [
    "Commercial lease review",
    "Review the revised lease",
    "Call the leasing team",
  ],
  isla: [
    "Shoreline access review",
    "Review the site survey",
    "Call the survey coordinator",
  ],
};
async function seedDaybook(db, firm, slug) {
  const [title, deadline, callback] = daybook[slug],
    inquiry = randomUUID(),
    matter = randomUUID(),
    clearance = randomUUID();
  await db.query(
    "INSERT INTO inquiries(firm,id,request_id,name,email,other_party,summary,notice,created_at) VALUES($1,$2,$3,'Robin Reyes','robin@example.test','',$4,'demo-v1',now()-interval '3 days')",
    [firm, inquiry, randomUUID(), title],
  );
  await db.query(
    "INSERT INTO decisions(firm,inquiry,id,stage,outcome,rationale,actor,clearance) VALUES($1,$2,$3,'conflict','clear','Party check completed.','lawyer',null),($1,$2,$4,'engagement','approved','Engagement letter received.','lawyer',$3)",
    [firm, inquiry, clearance, randomUUID()],
  );
  await db.query(
    "INSERT INTO matters(firm,id,inquiry,title,lawyer) VALUES($1,$2,$3,$4,'lawyer')",
    [firm, matter, inquiry, title],
  );
  await db.query(
    "INSERT INTO assignments VALUES($1,$2,'lawyer'),($1,$2,'coordinator'),($1,$2,'associate')",
    [firm, matter],
  );
  await db.query(
    "INSERT INTO work_items(firm,matter,id,kind,label,source,due,responsible,status,actor) VALUES($1,$2,$3,'deadline',$4,'Engagement letter',(now() at time zone 'Asia/Manila')::date+2,'lawyer','confirmed','lawyer'),($1,$2,$5,'callback',$6,'Intake notes',(now() at time zone 'Asia/Manila')::date,'coordinator','open','coordinator')",
    [firm, matter, randomUUID(), deadline, randomUUID(), callback],
  );
  if (slug === "laurel")
    await db.query(
      "INSERT INTO releases(firm,matter,id,audience,recipient,body) VALUES($1,$2,$3,'client','client@example.test','The inventory review is under way. Please bring the property schedule to the next meeting.')",
      [firm, matter, randomUUID()],
    );
}

async function seedChambers(db, firm) {
  const cases = [
    {
      title: "Panglao estate · Transfer of title",
      ref: "MAT-2026-014",
      category: "Estate and property",
      age: 0,
      name: "Elena Reyes-Santos",
      email: "elena@panglao.example",
      other: "Reyes heirs",
      summary:
        "Review the estate inventory, sample settlement agreement, and source records for a proposed transfer of title.",
    },
    {
      title: "Tagbilaran commercial lease",
      ref: "MAT-2026-015",
      category: "Commercial lease",
      age: 1,
      name: "Bohol Coastal Ventures",
      email: "counsel@boholcoastal.example",
      other: "Alona Bay Holdings",
      summary:
        "Bohol Coastal Ventures requests review of its draft Tagbilaran lease with Alona Bay Holdings.",
    },
    {
      title: "Villanueva v. Mendoza · Sum of money",
      ref: "MAT-2026-016",
      category: "Civil litigation · MTCC",
      age: 3,
      name: "Mateo Villanueva",
      email: "mateo@villanueva.example",
      other: "R. Mendoza",
      summary:
        "Prepare the synthetic MTCC sum-of-money file and identify records referenced in the sample order.",
    },
  ];
  const ids = [];
  for (const c of cases) {
    const inquiry = randomUUID(),
      matter = randomUUID(),
      clearance = randomUUID();
    ids.push(matter);
    await db.query(
      "INSERT INTO inquiries(firm,id,request_id,name,email,other_party,summary,notice,created_at) VALUES($1,$2,$3,$4,$5,$8,$6,'local-review',now()-($7::int*interval '1 day'))",
      [firm, inquiry, randomUUID(), c.name, c.email, c.summary, c.age, c.other],
    );
    await db.query(
      "INSERT INTO decisions(firm,inquiry,id,stage,outcome,rationale,actor,clearance) VALUES($1,$2,$3,'conflict','clear','Sample party review recorded.','lawyer',null),($1,$2,$4,'engagement','approved','Sample engagement approval recorded.','lawyer',$3)",
      [firm, inquiry, clearance, randomUUID()],
    );
    await db.query(
      "INSERT INTO matters(firm,id,inquiry,title,lawyer,created_at,file_ref,category) VALUES($1,$2,$3,$4,'lawyer',now()-($5::int*interval '1 day'),$6,$7)",
      [firm, matter, inquiry, c.title, c.age, c.ref, c.category],
    );
    await db.query(
      "INSERT INTO assignments VALUES($1,$2,'lawyer'),($1,$2,'coordinator'),($1,$2,'associate')",
      [firm, matter],
    );
  }
  const jobs = [
    [
      0,
      "task",
      "Prepare succession consultation",
      "Sample property schedule",
      0,
      "09:00",
      "09:30",
      "open",
      ["Read initial inquiry", "Prepare points for discussion"],
      "Prepare questions for the first conversation.",
    ],
    [
      0,
      "task",
      "Review settlement agreement",
      "Sample estate papers",
      0,
      "11:00",
      "11:45",
      "in progress",
      [
        "Read the revised draft",
        "Check the open questions",
        "Record attorney review notes",
      ],
      cases[0].summary,
    ],
    [
      1,
      "callback",
      "Call about the lease exhibits",
      "Sample lease file",
      0,
      "14:00",
      "14:30",
      "open",
      ["Review documents received", "Record missing items"],
      cases[1].summary,
    ],
    [
      2,
      "task",
      "Review MTCC exhibits",
      "Sample order and exhibit index",
      0,
      "16:00",
      "16:30",
      "open",
      ["Compare the inventory", "Record next action"],
      cases[2].summary,
    ],
    [
      0,
      "hearing",
      "Estate inventory conference",
      "Sample written scheduling order",
      5,
      "09:00",
      "09:30",
      "confirmed",
      [],
      "Check the ordered venue before attendance.",
    ],
    [
      0,
      "task",
      "Finalize review checklist",
      "Preparation",
      2,
      "10:00",
      "10:30",
      "open",
      ["Confirm open points"],
      "Record questions for review.",
    ],
    [
      1,
      "task",
      "Review supporting files",
      "Documents",
      3,
      "14:00",
      "14:30",
      "open",
      ["Check document list"],
      "Review supporting records.",
    ],
    [
      2,
      "deadline",
      "Verify response date",
      "Sample MTCC notice · date must be checked against the order",
      4,
      null,
      null,
      "unconfirmed",
      ["Check source record"],
      "Confirm the date against the original source before relying on it.",
    ],
  ];
  for (const [
    i,
    kind,
    label,
    source,
    day,
    start,
    end,
    status,
    checks,
    next,
  ] of jobs) {
    await db.query(
      "INSERT INTO work_items(firm,matter,id,kind,label,source,due,responsible,status,actor,scheduled_start,scheduled_end,checklist,next_step) VALUES($1,$2,$3,$4,$5,$6,(now() at time zone 'Asia/Manila')::date+$7::int,'lawyer',$8,'lawyer',$9,$10,$11::jsonb,$12)",
      [
        firm,
        ids[i],
        randomUUID(),
        kind,
        label,
        source,
        day,
        status,
        start,
        end,
        JSON.stringify(checks.map((label) => ({ label, checked: false }))),
        next,
      ],
    );
  }
  const documents = [
    [
      0,
      "Estate settlement — revised draft",
      "The heirs are reviewing a sample estate settlement agreement. The purpose of this working file is to identify questions, confirm the relevant details and prepare revisions for review.\n\n# 1. Review scope\n\nThe draft should be reviewed alongside the supporting records and the instructions provided by the parties. Any changes to scope, dates or responsibilities must be confirmed before the document is finalized.\n\n# 2. Items for clarification\n\n==Confirm the details and proposed dates against the source records.== Record any questions and the information still required.",
      "Check the details against the sample instructions. Keep attorney review notes in the working file.",
      0,
    ],
    [
      0,
      "Supporting records",
      "This working file contains a list of the supporting records for review.\n\n# Review\n\nCheck that each item is complete and corresponds to the information recorded in the matter. Record any items that require clarification.",
      "Check supporting records before finalizing.",
      1,
    ],
    [
      0,
      "Review checklist",
      "Review the document, identify open questions, and confirm the next steps.\n\n# Review\n\nDo not rely on a proposed date until it has been checked against the relevant source.",
      "Use the matter checklist to record review progress.",
      3,
    ],
    [
      1,
      "Commercial lease exhibits",
      "List the supporting lease exhibits and identify missing items.",
      "Confirm each item before marking it reviewed.",
      1,
    ],
    [
      2,
      "MTCC exhibit register",
      "Review the exhibit list and record missing supporting information.",
      "Keep the inventory and source records together.",
      3,
    ],
  ];
  for (const [i, name, body, note, age] of documents)
    await db.query(
      "INSERT INTO working_documents(firm,matter,id,name,body,review_note,created_by,updated_at,created_at) VALUES($1,$2,$3,$4,$5,$6,'lawyer',now()-($7::int*interval '1 day'),now()-($7::int*interval '1 day'))",
      [firm, ids[i], randomUUID(), name, body, note, age],
    );
  await db.query(
    "INSERT INTO releases(firm,matter,id,audience,recipient,matter_label,stage_label,body) VALUES($1,$2,$3,'client','client@example.test','Panglao estate','Document review','Counsel is checking the estate papers. Please have the sample property schedule ready for the next meeting.')",
    [firm, ids[0], randomUUID()],
  );
  await db.query(
    "INSERT INTO practice_ledger(firm,matter,id,kind,category,label,centavos,proof_source,proof_reference) VALUES($1,$2,$3,'fee','Acceptance','Engagement · estate file',1500000,'BPI','Sample proof F-01'),($1,$2,$4,'expense','Filing fee','Registry filing · sample receipt',185000,'GCash','Sample proof E-02')",
    [firm, ids[0], randomUUID(), randomUUID()],
  );
  await db.query(
    "INSERT INTO practice_research(firm,matter,id,title,url,note) VALUES($1,$2,$3,'Supreme Court E-Library','https://elibrary.judiciary.gov.ph/','Start at the official index. No ruling or procedural deadline is assumed.'),($1,$4,$5,'Lawphil research index','https://lawphil.net/','Check the original text before citing a proposition.')",
    [firm, ids[0], randomUUID(), ids[2], randomUUID()],
  );
}
export async function seedDemo(store) {
  const firms = [];
  await store.transaction(async (db) => {
    await db.query("SET LOCAL search_path TO legal_platform,pg_catalog");
    for (const x of examples) {
      const f = randomUUID(),
        v = randomUUID();
      firms.push({ id: f, slug: x.slug, name: x.name });
      await db.query(
        "INSERT INTO firms(id,name,slug,status) VALUES($1,$2,$3,'active')",
        [f, x.name, x.slug],
      );
      await db.query(
        "INSERT INTO site_versions(firm,id,design,approved_by,approved_at,source) VALUES($1,$2,$3,'synthetic-editor',now(),'Fictional product demonstration')",
        [f, v, JSON.stringify(x.design)],
      );
      await db.query("INSERT INTO published VALUES($1,$2)", [f, v]);
      await db.query(
        "INSERT INTO domains VALUES($1,$2,'website','local-fixture',now()),($3,$2,'workspace','local-fixture',now())",
        [x.slug + ".example.test", f, "office." + x.slug + ".example.test"],
      );
      for (const r of people.filter((r) => !["client", "provider"].includes(r)))
        await db.query(
          "INSERT INTO memberships(firm,actor,email,roles) VALUES($1,$2,$3,$4)",
          [f, r, r + "@example.test", [r]],
        );
      await db.query(
        "INSERT INTO inquiries(firm,id,request_id,name,email,other_party,summary,notice) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
        [
          f,
          randomUUID(),
          randomUUID(),
          x.slug === "laurel" ? "Carlos Bautista" : "Alex River",
          x.slug === "laurel" ? "carlos@dauis.example" : "alex@example.test",
          x.slug === "laurel" ? "Alona Bay Holdings" : "Harbor Studio",
          x.slug === "laurel"
            ? "Dauis property boundary consultation. Check the opposing party before accepting the engagement."
            : "Request for an initial consultation about an agreement.",
          "demo-v1",
        ],
      );
      if (x.slug === "laurel") await seedChambers(db, f);
      else await seedDaybook(db, f, x.slug);
    }
  });
  return firms;
}
