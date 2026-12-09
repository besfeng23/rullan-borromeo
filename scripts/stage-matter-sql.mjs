// Emit a single reviewable SQL transaction. This utility never connects to a
// database. Only the staging lock belongs here. Unlock is a separate operation.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const source = name => readFile(new URL("../supabase/" + name, import.meta.url), "utf8");
export async function stagedMatterSql(){
 const migrations = ["matter_team","matter_research","matter_review","review_recovery"];
 const sections = ["BEGIN;"];
 for(const name of migrations){
  const raw=await source("calibugan_"+name+".sql");
  const wrapped=raw.match(/^(?:\s*--[^\n]*\n)*\s*BEGIN;\s*([\s\S]+?)\s*COMMIT;\s*$/);
  if(!wrapped || /^\s*(?:BEGIN|COMMIT|ROLLBACK|END TRANSACTION)\s*;/im.test(wrapped[1]))
   throw Error("Unexpected migration transaction boundaries: "+name);
  sections.push("-- "+name,wrapped[1]);
 }
 sections.push(await source("operations/calibugan_matter_lock.sql"),"COMMIT;","");
 return sections.join("\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
 process.stdout.write(await stagedMatterSql());
