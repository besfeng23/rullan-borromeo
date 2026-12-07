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
    "INSERT INTO decisions(firm,inquiry,id,stage,outcome,rationale,actor,clearance) VALUES($1,$2,$3,'conflict','clear','Fictional party check completed.','lawyer',null),($1,$2,$4,'engagement','approved','Fictional engagement letter received.','lawyer',$3)",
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
    "INSERT INTO work_items(firm,matter,id,kind,label,source,due,responsible,status,actor) VALUES($1,$2,$3,'deadline',$4,'Fictional engagement letter',(now() at time zone 'Asia/Manila')::date+2,'lawyer','confirmed','lawyer'),($1,$2,$5,'callback',$6,'Fictional intake notes',(now() at time zone 'Asia/Manila')::date,'coordinator','open','coordinator')",
    [firm, matter, randomUUID(), deadline, randomUUID(), callback],
  );
  if (slug === "laurel")
    await db.query(
      "INSERT INTO releases(firm,matter,id,audience,recipient,body) VALUES($1,$2,$3,'client','client@example.test','The inventory review is under way. Please bring the property schedule to the next meeting.')",
      [firm, matter, randomUUID()],
    );
}


async function seedChambers(db,firm){
  const samples=[
    {name:"Mika Sample",email:"mika@example.test",other:"Sample Studio",title:"Agreement review — Sample Studio",task:"Review the revised agreement",kind:"task",due:1,status:"open",source:"Fictional review note"},
    {name:"Jordan Example",email:"jordan@example.test",other:"Example Holdings",title:"Document preparation — Example file",task:"Confirm document submission date",kind:"deadline",due:4,status:"unconfirmed",source:"Fictional written notice"}
  ];
  for(const s of samples){
    const inquiry=randomUUID(),matter=randomUUID(),clearance=randomUUID();
    await db.query("INSERT INTO inquiries(firm,id,request_id,name,email,other_party,summary,notice,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,'demo-v1',now()-interval '2 days')",[firm,inquiry,randomUUID(),s.name,s.email,s.other,s.title]);
    await db.query("INSERT INTO decisions(firm,inquiry,id,stage,outcome,rationale,actor,clearance) VALUES($1,$2,$3,'conflict','clear','Fictional sample party review.','lawyer',null),($1,$2,$4,'engagement','approved','Fictional sample engagement approval.','lawyer',$3)",[firm,inquiry,clearance,randomUUID()]);
    await db.query("INSERT INTO matters(firm,id,inquiry,title,lawyer) VALUES($1,$2,$3,$4,'lawyer')",[firm,matter,inquiry,s.title]);
    await db.query("INSERT INTO assignments VALUES($1,$2,'lawyer'),($1,$2,'coordinator'),($1,$2,'associate')",[firm,matter]);
    await db.query("INSERT INTO work_items(firm,matter,id,kind,label,source,due,responsible,status,actor) VALUES($1,$2,$3,$4,$5,$6,(now() at time zone 'Asia/Manila')::date+$7::int,'lawyer',$8,'lawyer')",[firm,matter,randomUUID(),s.kind,s.task,s.source,s.due,s.status]);
  }
  const inquiry=randomUUID(),clearance=randomUUID();
  await db.query("INSERT INTO inquiries(firm,id,request_id,name,email,other_party,summary,notice) VALUES($1,$2,$3,'Sam Example','sam@example.test','Sample Services','Fictional request to review engagement terms.','demo-v1')",[firm,inquiry,randomUUID()]);
  await db.query("INSERT INTO decisions(firm,inquiry,id,stage,outcome,rationale,actor,clearance) VALUES($1,$2,$3,'conflict','clear','Fictional sample party review.','lawyer',null)",[firm,inquiry,clearance]);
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
          "Alex River",
          "alex@example.test",
          "Harbor Studio",
          "Request for an initial consultation about a fictional agreement.",
          "demo-v1",
        ],
      );
      await seedDaybook(db, f, x.slug);
      if(x.slug === "laurel") await seedChambers(db,f);
    }
  });
  return firms;
}
