import assert from "node:assert/strict";
import { test, after } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cp, mkdtemp, readFile, rm, symlink, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const run = promisify(execFile);
const repo = fileURLToPath(new URL("..", import.meta.url));
const dirs = [];
const personal = "ph" + "x_" + "syntheticPersonalCredential";
const publicConfig = {
  GA4_MEASUREMENT_ID: "G-LJPX06BNSD",
  POSTHOG_PROJECT_KEY: "phc_syntheticProjectKey",
  POSTHOG_API_HOST: "https://us.i.posthog.com",
};

async function build(values) {
  const dir = await mkdtemp(join(tmpdir(), "rullan-analytics-"));
  dirs.push(dir);
  for (const name of ["scripts", "preview", "app", "db", "demo", "src", "web", "notices", "package.json"])
    await cp(join(repo, name), join(dir, name), { recursive: true });
  await symlink(join(repo, "node_modules"), join(dir, "node_modules"), "dir");
  const env = { ...process.env };
  for (const key of ["VERCEL_ENV", "GA4_MEASUREMENT_ID", "POSTHOG_PROJECT_KEY", "POSTHOG_API_HOST"]) delete env[key];
  Object.assign(env, values);
  const output = await run(process.execPath, ["scripts/build-nomothea.mjs"], { cwd: dir, env });
  return { dir, js: await readFile(join(dir, "dist/analytics.js"), "utf8"), output };
}

function execute(js, pathname = "/portal.html") {
  const scripts = [], initialized = [];
  const window = { posthog: { init: (...args) => initialized.push(args) } };
  const document = {
    title: "Test page",
    referrer: "https://referrer.example/private?token=secret#secret",
    createElement: () => ({}),
    head: { appendChild: script => scripts.push(script) },
  };
  window.window = window;
  const context = vm.createContext({
    window, document, URL,
    location: { origin: "https://site.example", pathname, search: "?code=secret", hash: "#activate/secret" },
  });
  vm.runInContext(js, context);
  for (const script of scripts) script.onload?.();
  return { window, scripts, initialized };
}

after(async () => {
  await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true })));
});

test("analytics configuration reaches every built page without exposing personal keys", async () => {
  const [enabled, rejected, missing] = await Promise.all([
    build(publicConfig),
    build({ ...publicConfig, POSTHOG_PROJECT_KEY: personal }),
    build({}),
  ]);
  for (const result of [enabled, rejected, missing]) {
    const pages = (await readdir(join(result.dir, "dist"))).filter(name => name.endsWith(".html")).sort();
    assert.deepEqual(pages, ["consultation.html", "index.html", "portal.html", "privacy.html", "product.html"]);
    for (const page of pages) {
      const html = await readFile(join(result.dir, "dist", page), "utf8");
      assert.equal(html.split('<script defer src="/analytics.js?v=28"></script>').length - 1, 1, page);
    }
  }

  const active = execute(enabled.js);
  assert.deepEqual(active.scripts.map(script => script.src), [
    "https://www.googletagmanager.com/gtag/js?id=G-LJPX06BNSD",
    "https://us-assets.i.posthog.com/static/array.js",
  ]);
  const commands = active.window.dataLayer.map(args => Array.from(args));
  const ga = commands.find(args => args[0] === "config");
  assert.equal(ga[1], "G-LJPX06BNSD");
  assert.equal(ga[2].page_location, "https://site.example/portal.html");
  assert.equal(ga[2].page_referrer, "https://referrer.example/");
  assert.equal(active.initialized.length, 1);
  const [key, options] = active.initialized[0];
  assert.equal(key, publicConfig.POSTHOG_PROJECT_KEY);
  assert.equal(options.api_host, publicConfig.POSTHOG_API_HOST);
  assert.equal(options.disable_session_recording, true);
  assert.equal(options.mask_all_text, true);
  assert.equal(options.mask_all_element_attributes, true);
  assert.equal(options.autocapture, false);
  const event = options.before_send({
    event: "$pageview",
    properties: { $current_url: "https://site.example/portal.html?code=secret", nested: { href: "https://site.example/#secret" } },
    $set_once: { $initial_current_url: "https://site.example/portal.html#activate/secret" },
  });
  assert.equal(JSON.stringify(event).includes("secret"), false);
  assert.equal(execute(enabled.js, "/product").initialized[0][1].autocapture, true);

  assert.equal(rejected.js.includes(personal), false);
  assert.equal((rejected.output.stdout + rejected.output.stderr).includes(personal), false);
  assert.deepEqual(execute(rejected.js).scripts.map(script => script.src), [
    "https://www.googletagmanager.com/gtag/js?id=G-LJPX06BNSD",
  ]);
  const injected = enabled.js.replace(publicConfig.POSTHOG_PROJECT_KEY, personal);
  assert.equal(execute(injected).initialized.length, 0);

  const disabled = execute(missing.js);
  assert.equal(disabled.scripts.length, 0);
  assert.equal(disabled.window.dataLayer, undefined);
});
