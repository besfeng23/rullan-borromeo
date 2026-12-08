import { mkdir, copyFile, cp, readdir, readFile, writeFile } from "node:fs/promises";
import { buildDemo } from "./build-demo.mjs";
import { buildSample } from "./build-sample.mjs";
import { publicPage } from "../preview/ui/pages.js";
await mkdir("dist/assets", { recursive: true });
await buildDemo();
await buildSample();
for (const entry of await readdir("preview", { withFileTypes: true })) {
  if (entry.isDirectory() && ["fonts", "ui"].includes(entry.name))
    await cp("preview/" + entry.name, "dist/" + entry.name, {
      recursive: true,
    });
  if (entry.isFile() && /\.(html|js|css)$/.test(entry.name))
    await copyFile("preview/" + entry.name, "dist/" + entry.name);
}
// Render the public identity at build time: no database or JS startup gate.
// Convert the three access actions to ordinary links for the initial HTML.
const index = await readFile("dist/index.html", "utf8");
const initialLanding = publicPage().replace(/<button type="button" data-act="surface" data-id="(client|today)"([^>]*)>([\s\S]*?)<\/button>/g, '<a href="/#$1" data-act="surface" data-id="$1"$2>$3</a>');
const placeholder = /<main class="loading" id="content" tabindex="-1">[\s\S]*?<\/main>/;
if (!placeholder.test(index)) throw Error("Missing landing build marker");
await writeFile("dist/index.html", index.replace(placeholder, () => initialLanding));
await copyFile("web/demo-transport.js", "dist/assets/demo-transport.js");
await cp("notices", "dist/notices", { recursive: true });
await copyFile(
  "node_modules/@electric-sql/pglite/LICENSE",
  "dist/notices/PGlite-Apache-2.0.txt",
);
await copyFile(
  "node_modules/@noble/hashes/LICENSE",
  "dist/notices/noble-hashes-MIT.txt",
);
console.log("Calibugan built in dist/.");

// Permit only the protected production domain or the exact generated preview.
if (["production", "preview"].includes(process.env.VERCEL_ENV)) {
  const production = process.env.VERCEL_ENV === "production";
  const host = production ? "calibugan.vercel.app" : process.env.VERCEL_URL ?? "";
  if (!production && !/^calibugan-[a-z0-9-]+-barangayoss-projects\.vercel\.app$/.test(host))
    throw new Error("Expected an exact Calibugan preview hostname; refusing to enable the hosted sample workspace.");
  const path = "dist/app.js", marker = 'const protectedPreviewHost = "";';
  const js = await readFile(path, "utf8");
  if (!js.includes(marker)) throw new Error("Missing Calibugan host marker.");
  await writeFile(path, js.replace(marker, 'const protectedPreviewHost = ' + JSON.stringify(host) + ';'));
}
