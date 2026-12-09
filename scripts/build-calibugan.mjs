import { mkdir, copyFile, cp, readdir, readFile, writeFile } from "node:fs/promises";
import { buildDemo } from "./build-demo.mjs";
import { buildSample } from "./build-sample.mjs";
import { publicPage } from "../preview/ui/pages.js";
import { portalHosts } from "../app/portal-host.mjs";
const hosted = ["production", "preview"].includes(process.env.VERCEL_ENV);
const protectedHost = hosted ? portalHosts(process.env)[0] : "";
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
// The shared renderer uses native links, including before JS initialization.
const index = await readFile("dist/index.html", "utf8");
const initialLanding = publicPage();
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
// Load the PDF reader only on a protected user's extraction request. Both
// modules are unmodified, same-origin assets. No viewer or scripting sandbox.
for (const [source, asset] of [
  ["build/pdf.min.mjs", "assets/pdf-reader.js"],
  ["build/pdf.worker.min.mjs", "assets/pdf-worker.js"],
  ["LICENSE", "notices/PDFjs-Apache-2.0.txt"],
]) await copyFile("node_modules/pdfjs-dist/" + source, "dist/" + asset);
console.log("Calibugan built in dist/.");

// Permit only the protected production domain or the exact generated preview.
if (hosted) {
  const path = "dist/app.js", marker = 'const protectedPreviewHost = "";';
  const js = await readFile(path, "utf8");
  if (!js.includes(marker)) throw new Error("Missing Calibugan host marker.");
  await writeFile(path, js.replace(marker, 'const protectedPreviewHost = ' + JSON.stringify(protectedHost) + ';'));
}
