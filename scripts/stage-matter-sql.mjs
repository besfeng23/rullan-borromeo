// Emit a single reviewable SQL transaction. This utility never connects to a
// database. Only the staging lock belongs here. Unlock is a separate operation.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const source = name => readFile(new URL("../supabase/" + name, import.meta.url), "utf8");
export async function stagedMatterSql({upgrade=false}={}){
 // An upgrade must start from the complete, reviewed team + research + review
 // installation. Never rename a partial export or replay the team grant setup.
 const migrations = upgrade
   ? ["matter_review","matter_research","review_recovery"]
   : ["matter_team","matter_research","matter_review","review_recovery"];
 const sections = ["BEGIN;"];
 if(upgrade)sections.push(`DO $baseline$
BEGIN
 IF to_regprocedure('calibugan_portal.export_matter_pre_review(text,uuid)') IS NULL
 OR to_regprocedure('calibugan_portal.review_recovery_rows(text,uuid)') IS NULL
 OR to_regprocedure('calibugan_portal.team(text,text,jsonb)') IS NULL
 OR to_regprocedure('calibugan_portal.review_command(text,text,jsonb)') IS NULL
 OR to_regprocedure('calibugan_portal.research(text,text,jsonb)') IS NULL
 OR EXISTS(SELECT FROM unnest(ARRAY['team_grants','team_tasks','team_events','research_items','research_requests',
      'matter_changes','matter_links','matter_findings','matter_log']) AS tab(name)
       WHERE to_regclass('calibugan_portal.' || tab.name) IS NULL)
 THEN RAISE EXCEPTION 'Missing review upgrade baseline' USING ERRCODE='55000'; END IF;
END $baseline$;`);
 for(const name of ["current_sessions","document_sessions",...migrations]){
  const raw=await source("calibugan_"+name+".sql");
  const wrapped=raw.match(/^(?:\s*--[^\n]*\n)*\s*BEGIN;\s*([\s\S]+?)\s*COMMIT;\s*$/);
  if(!wrapped || /^\s*(?:BEGIN|COMMIT|ROLLBACK|END TRANSACTION)\s*;/im.test(wrapped[1]))
   throw Error("Unexpected migration transaction boundaries: "+name);
  sections.push("-- "+name,wrapped[1]);
 }
 sections.push(await source("operations/calibugan_matter_lock.sql"),"COMMIT;","");
 return sections.join("\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const args=process.argv.slice(2);
 if(args.length>1 || (args.length && args[0]!=="--upgrade")) throw Error("Usage: node scripts/stage-matter-sql.mjs [--upgrade]");
 process.stdout.write(await stagedMatterSql({upgrade:args[0]==="--upgrade"}));
}
