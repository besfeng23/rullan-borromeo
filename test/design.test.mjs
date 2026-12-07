import test from "node:test";
import assert from "node:assert/strict";
import { commercialPage, publicPage } from "../app/views.mjs";
import { examples } from "../app/design.mjs";

test("the sign-in directory renders only configured HTTPS office destinations", () => {
  const ownerUrl = "https://owner.example.test";
  const workspaceUrl = "https://office.example.test";
  const html = commercialPage("/login", { ownerUrl, workspaceUrl });
  assert.ok(html.includes('href="' + ownerUrl + '"'));
  assert.ok(html.includes('href="' + workspaceUrl + '"'));
  const missing = commercialPage("/login", {
    ownerUrl: "http://owner.example.test",
  });
  assert.ok(!missing.includes("Owner Control Center"));
  assert.ok(!missing.includes("Pilot firm workspace"));
});

test("portfolio artwork is confined to fictional previews", () => {
  for (const site of examples) {
    const artwork = "/assets/" + site.slug + ".webp";
    assert.ok(publicPage(site, "sample").includes(artwork));
    assert.ok(!publicPage(site, "live").includes(artwork));
    assert.ok(
      !publicPage({ ...site, name: "Independent firm" }, "preview").includes(
        artwork,
      ),
    );
  }
});
