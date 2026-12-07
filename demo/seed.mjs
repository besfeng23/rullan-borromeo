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


async function seedChambers(db,firm){
 const cases=[
  {title:"Agreement review",ref:"MAT-2026-014",category:"Contract review",age:0,name:"Mika Sample",summary:"Review the revised agreement and prepare a list of points for clarification."},
  {title:"Property documents",ref:"MAT-2026-015",category:"Document preparation",age:1,name:"Jordan Example",summary:"Organize supporting records and confirm the documents that still need review."},
  {title:"Estate inventory",ref:"MAT-2026-016",category:"Records review",age:3,name:"Robin Example",summary:"Review the inventory and identify missing records."}
 ];
 const ids=[];
 for(const c of cases){
  const inquiry=randomUUID(),matter=randomUUID(),clearance=randomUUID();ids.push(matter);
  await db.query("INSERT INTO inquiries(firm,id,request_id,name,email,other_party,summary,notice,created_at) VALUES($1,$2,$3,$4,$5,'',$6,'local-review',now()-($7::int*interval '1 day'))",[firm,inquiry,randomUUID(),c.name,c.name.toLowerCase().replace(/ /g,".")+"@example.test",c.summary,c.age]);
  await db.query("INSERT INTO decisions(firm,inquiry,id,stage,outcome,rationale,actor,clearance) VALUES($1,$2,$3,'conflict','clear','Sample party review recorded.','lawyer',null),($1,$2,$4,'engagement','approved','Sample engagement approval recorded.','lawyer',$3)",[firm,inquiry,clearance,randomUUID()]);
  await db.query("INSERT INTO matters(firm,id,inquiry,title,lawyer,created_at,file_ref,category) VALUES($1,$2,$3,$4,'lawyer',now()-($5::int*interval '1 day'),$6,$7)",[firm,matter,inquiry,c.title,c.age,c.ref,c.category]);
  await db.query("INSERT INTO assignments VALUES($1,$2,'lawyer'),($1,$2,'coordinator'),($1,$2,'associate')",[firm,matter]);
 }
 const jobs=[
  [0,"task","Consultation preparation","Review the initial request",0,"09:00","09:30","open",["Read initial inquiry","Prepare points for discussion"],"Prepare questions for the first conversation."],
  [0,"task","Review revised agreement","Document review",0,"11:00","11:45","in progress",["Read the revised draft","Check the open questions","Record attorney review notes"],cases[0].summary],
  [1,"callback","Confirm document list","Follow-up",0,"14:00","14:30","open",["Review documents received","Record missing items"],cases[1].summary],
  [2,"task","Review inventory records","Working file",0,"16:00","16:30","open",["Compare the inventory","Record next action"],cases[2].summary],
  [0,"task","Finalize review checklist","Preparation",2,"10:00","10:30","open",["Confirm open points"],"Record questions for review."],
  [1,"task","Review supporting files","Documents",3,"14:00","14:30","open",["Check document list"],"Review supporting records."],
  [1,"deadline","Confirm a proposed deadline","Written notice",4,null,null,"unconfirmed",["Check source record"],"Confirm the date against the original source before relying on it."]
 ];
 for(const [i,kind,label,source,day,start,end,status,checks,next] of jobs){
  await db.query("INSERT INTO work_items(firm,matter,id,kind,label,source,due,responsible,status,actor,scheduled_start,scheduled_end,checklist,next_step) VALUES($1,$2,$3,$4,$5,$6,(now() at time zone 'Asia/Manila')::date+$7::int,'lawyer',$8,'lawyer',$9,$10,$11::jsonb,$12)",[firm,ids[i],randomUUID(),kind,label,source,day,status,start,end,JSON.stringify(checks.map(label=>({label,checked:false}))),next]);
 }
 const documents=[
  [0,"Agreement — revised draft","The parties are reviewing the terms of a proposed agreement. The purpose of this working file is to identify questions, confirm the relevant details and prepare revisions for review.\n\n# 1. Review scope\n\nThe draft should be reviewed alongside the supporting records and the instructions provided by the parties. Any changes to scope, dates or responsibilities must be confirmed before the document is finalized.\n\n# 2. Items for clarification\n\n==Confirm the details and proposed dates against the source records.== Record any questions and the information still required.","Check the details against the sample instructions. Keep attorney review notes in the working file.",0],
  [0,"Supporting records","This working file contains a list of the supporting records for review.\n\n# Review\n\nCheck that each item is complete and corresponds to the information recorded in the matter. Record any items that require clarification.","Check supporting records before finalizing.",1],
  [0,"Review checklist","Review the document, identify open questions, and confirm the next steps.\n\n# Review\n\nDo not rely on a proposed date until it has been checked against the relevant source.","Use the matter checklist to record review progress.",3],
  [1,"Property document list","List the supporting records and identify missing items.","Confirm each item before marking it reviewed.",1],
  [2,"Inventory working notes","Review the inventory and record missing supporting information.","Keep the inventory and source records together.",3]
 ];
 for(const [i,name,body,note,age] of documents)await db.query("INSERT INTO working_documents(firm,matter,id,name,body,review_note,created_by,updated_at,created_at) VALUES($1,$2,$3,$4,$5,$6,'lawyer',now()-($7::int*interval '1 day'),now()-($7::int*interval '1 day'))",[firm,ids[i],randomUUID(),name,body,note,age]);
 await db.query("INSERT INTO releases(firm,matter,id,audience,recipient,body) VALUES($1,$2,$3,'client','client@example.test','The inventory review is under way. Please bring the property schedule to the next meeting.')",[firm,ids[2],randomUUID()]);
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
          "Request for an initial consultation about an agreement.",
          "demo-v1",
        ],
      );
      if(x.slug === "laurel") await seedChambers(db,f);
      else await seedDaybook(db, f, x.slug);
    }
  });
  return firms;
}
