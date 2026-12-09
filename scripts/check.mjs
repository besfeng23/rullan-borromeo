import { readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
async function walk(dir) {
  const files = [];
  for (const f of await readdir(dir, { withFileTypes: true })) {
    const path = dir + "/" + f.name;
    if (f.isDirectory()) files.push(...(await walk(path)));
    else if (/\.(js|mjs)$/.test(f.name)) files.push(path);
  }
  return files;
}
const paths = (
  await Promise.all(
    ["api", "app", "preview", "demo", "scripts", "services", "src", "web", "test"].map(walk),
  )
)
  .flat()
  .sort();
for (const p of paths) {
  const result = spawnSync(process.execPath, ["--check", p], {
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log("Syntax checked " + paths.length + " JavaScript files.");
