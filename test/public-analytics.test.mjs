import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const preview = new URL("../preview/", import.meta.url);
const bootstrap = await readFile(new URL("public-analytics.js", preview), "utf8");
const homepage = "https://calibugan.vercel.app/";

function render(href, { referrer = "", navigator = {}, doNotTrack, loads = 1 } = {}) {
  const scripts = [];
  const window = { doNotTrack };
  const document = {
    referrer,
    getElementById: id => scripts.find(script => script.id === id),
    createElement(name) { assert.equal(name, "script"); return {}; },
    head: {
      appendChild(script) {
        scripts.push({ ...script, queued: Array.from(window.dataLayer, row => Array.from(row)) });
      },
    },
  };
  const context = { location: new URL(href), window, navigator, document, URL };
  for (let i = 0; i < loads; i++) runInNewContext(bootstrap, context);
  return { scripts, window };
}

test("only the public profile HTML references the measurement bootstrap", async () => {
  const pages = (await readdir(preview)).filter(name => name.endsWith(".html"));
  assert.ok(pages.includes("index.html") && pages.includes("portal.html"));
  for (const name of pages) {
    const html = await readFile(new URL(name, preview), "utf8");
    assert.equal(html.includes("/public-analytics.js"), name === "index.html", name);
    assert.doesNotMatch(html, /googletagmanager\.com|google-analytics\.com/);
  }
});

test("the clean production profile queues privacy settings before a single Google initializer", () => {
  for (const href of [homepage, homepage + "index.html"]) {
    const { scripts } = render(href, { referrer: "https://www.google.com/", loads: 2 });
    assert.equal(scripts.length, 1);
    const [tag] = scripts;
    assert.equal(tag.src, "https://www.googletagmanager.com/gtm.js?id=GTM-MWK3FD6B");
    assert.equal(tag.referrerPolicy, "no-referrer");
    assert.equal(tag.async, true);
    const [consent, settings, initializer] = tag.queued;
    assert.deepEqual(tag.queued.map(row => row[0]), ["consent", "set", "js"]);
    assert.equal(consent[1], "default");
    for (const key of ["ad_storage", "ad_user_data", "ad_personalization"]) {
      assert.equal(consent[2][key], "denied");
    }
    assert.equal(settings[1].allow_google_signals, false);
    assert.equal(settings[1].allow_ad_personalization_signals, false);
    assert.equal(settings[1].ads_data_redaction, true);
    assert.equal(settings[1].page_location, homepage);
    assert.equal(settings[1].page_referrer, "");
    assert.equal(settings[1].page_title, "Rullan-Borromeo Law · Legal Practice");
    assert.ok(Number.isFinite(Number(initializer[1])));
  }
});

test("private routes, previews, link parameters and privacy opt-outs never initialize Google", () => {
  const blocked = [
    "http://calibugan.vercel.app/", "https://calibugan-preview.vercel.app/", "http://localhost/",
    ...["product", "product/", "product.html", "consultation.html", "portal.html#office",
      "discovery.html", "discovery-review.html", "api/client-portal", "?workspace=reference",
      "?token=example", "#matter/example", "#intake-process", "index.html?", "#"].map(path => homepage + path),
  ];
  for (const href of blocked) {
    const { scripts, window } = render(href);
    assert.equal(scripts.length, 0, href);
    assert.equal(window.dataLayer, undefined, href);
  }
  for (const options of [
    { navigator: { globalPrivacyControl: true } },
    { navigator: { doNotTrack: "1" } }, { doNotTrack: "1" }, { navigator: { msDoNotTrack: "1" } },
    { referrer: homepage + "portal.html" }, { referrer: "https://other.example/case" },
    { referrer: "https://other.example/?code=example" }, { referrer: "https://name@other.example/" },
    { referrer: "invalid" },
  ]) {
    const { scripts, window } = render(homepage, options);
    assert.equal(scripts.length, 0, JSON.stringify(options));
    assert.equal(window.dataLayer, undefined);
  }
});
