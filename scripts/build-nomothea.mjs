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
  if (entry.isFile() && entry.name !== "analytics.js" && /\.(html|js|css)$/.test(entry.name))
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
console.log("Nomothea built in dist/.");

// Permit only the protected production domain or the exact generated preview.
if (hosted) {
  const path = "dist/app.js", marker = 'const protectedPreviewHost = "";';
  const js = await readFile(path, "utf8");
  if (!js.includes(marker)) throw new Error("Missing Nomothea host marker.");
  await writeFile(path, js.replace(marker, 'const protectedPreviewHost = ' + JSON.stringify(protectedHost) + ';'));
}

// Inject public analytics configuration at build time. Personal or malformed
// PostHog credentials must never be written to a browser-accessible asset.
{
  const ga4Input = (process.env.GA4_MEASUREMENT_ID || "").trim();
  const keyInput = (process.env.POSTHOG_PROJECT_KEY || "").trim();
  const hostInput = (process.env.POSTHOG_API_HOST || "").trim();
  const ga4 = /^G-[A-Z0-9]+$/.test(ga4Input) ? ga4Input : "";
  let posthogHost = "";
  const posthogKey = /^phc_[A-Za-z0-9_-]+$/.test(keyInput) && hostInput ? keyInput : "";
  if (keyInput && !/^phc_[A-Za-z0-9_-]+$/.test(keyInput))
    console.warn("PostHog disabled: POSTHOG_PROJECT_KEY must be a public project API key (phc_).");
  if (posthogKey) {
    try {
      const url = new URL(hostInput);
      if (url.protocol === "https:" && !url.username && !url.password &&
          url.pathname === "/" && !url.search && !url.hash) posthogHost = url.origin;
    } catch { /* Invalid host disables PostHog. */ }
  }
  const config = { ga4, posthogKey: posthogHost ? posthogKey : "", posthogHost };
  const template = await readFile("preview/analytics.js", "utf8");
  const marker = 'const config = { ga4: "", posthogKey: "", posthogHost: "" }; // analytics-config';
  if (!template.includes(marker)) throw new Error("Missing analytics build marker.");
  const serialized = JSON.stringify(config).replace(/</g, "\\u003c");
  await writeFile("dist/analytics.js", template.replace(marker, () => "const config = " + serialized + "; // analytics-config"));

  const tag = '<script defer src="/analytics.js?v=28"></script>';
  async function addAnalytics(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = dir + "/" + entry.name;
      if (entry.isDirectory()) {
        await addAnalytics(path);
      } else if (entry.isFile() && entry.name.endsWith(".html")) {
        const html = await readFile(path, "utf8");
        if (html.includes(tag)) continue;
        // Run after the page's existing deferred scripts, which remove
        // invitation and authentication tokens from the address bar.
        if (!/<\/body>/i.test(html)) throw new Error("Missing body closing tag in " + path);
        const at = html.toLowerCase().lastIndexOf("</body>");
        await writeFile(path, html.slice(0, at) + tag + html.slice(at));
      }
    }
  }
  await addAnalytics("dist");
}
