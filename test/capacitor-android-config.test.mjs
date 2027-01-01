import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Capacitor Android shell stays on the canonical HTTPS portal origin", async () => {
  const config = JSON.parse(await readFile("capacitor.config.json", "utf8"));
  const portal = new URL(config.server.url);
  assert.equal(config.appId, "com.rullanborromeo.nomothea");
  assert.equal(config.appName, "Rullan-Borromeo Law");
  assert.equal(portal.protocol, "https:");
  assert.equal(portal.hostname, "rullan-borromeo.vercel.app");
  assert.equal(portal.pathname, "/portal.html");
  assert.deepEqual(config.server.allowNavigation, ["rullan-borromeo.vercel.app"]);
  assert.equal(config.server.cleartext, false);
  assert.equal(config.server.errorPath, "android-offline.html");
  assert.equal(config.android.allowMixedContent, false);
  assert.equal(config.android.webContentsDebuggingEnabled, false);
  const icon = await readFile("android-shell/res/mipmap-anydpi-v26/ic_launcher.xml", "utf8");
  const colors = await readFile("android-shell/res/values/ic_launcher_colors.xml", "utf8");
  assert.match(icon, /@color\/nomothea_launcher_background/);
  assert.match(colors, /name="nomothea_launcher_background"/);
  const fallback = await readFile("android-shell/android-offline.html", "utf8");
  assert.match(fallback, /secure internet connection/i);
  assert.match(fallback, /https:\/\/rullan-borromeo\.vercel\.app\/portal\.html/);
});

test("Android CI publishes only a verified internal-preview APK", async () => {
  const workflow = await readFile(".github/workflows/android-apk.yml", "utf8");
  const releaseNotes = await readFile("docs/android/RELEASE-NOTES.md", "utf8");
  const buildScript = await readFile("scripts/build-android.mjs", "utf8");
  assert.match(workflow, /android:build/);
  assert.match(buildScript, /assembleDebug/);
  assert.match(workflow, /APKSIGNER=/);
  assert.match(workflow, /verify --verbose/);
  assert.match(workflow, /gh release create/);
  assert.match(workflow, /--prerelease/);
  assert.match(releaseNotes, /debug-signed/i);
  assert.match(releaseNotes, /uninstall/i);
});
