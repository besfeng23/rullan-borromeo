// Real browser engines against the built, public product page. Fictional page
// examples only: no authenticated records, provider calls, or data mutations.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const { chromium, webkit } = await import(process.env.RULLAN_BORROMEO_PLAYWRIGHT_MODULE || "playwright");
const engine = process.env.RULLAN_BORROMEO_QA_BROWSER || "chromium";
assert.ok(["chromium", "webkit"].includes(engine));
const root = resolve("dist"), output = process.env.RULLAN_BORROMEO_QA_OUTPUT || "screenshots";
const config = JSON.parse(await readFile("vercel.json", "utf8"));
const aliases = new Set(["/product", "/product/", "/product.html"]);
const globalHeaders = Object.fromEntries(config.headers.find(rule => rule.source === "/(.*)").headers.map(({ key, value }) => [key, value]));
const productRules = config.headers.filter(rule => rule.source.startsWith("/product"));
assert.ok(productRules.length, "Product security headers are configured");
const policies = productRules.flatMap(rule => rule.headers.filter(header => header.key === "Content-Security-Policy").map(header => header.value));
assert.equal(new Set(policies).size, 1, "Product route variants use one security policy");
const productHeaders = Object.fromEntries(productRules[0].headers.map(({ key, value }) => [key, value]));
const analyticsConnections = ["https://www.googletagmanager.com","https://www.google-analytics.com","https://*.google-analytics.com","https://region1.google-analytics.com","https://us.i.posthog.com","https://us-assets.i.posthog.com"];
const productDirectives = new Map(productHeaders["Content-Security-Policy"].split(";").map(directive => {
  const [name, ...sources] = directive.trim().split(/\s+/);
  return [name, sources];
}));
assert.deepEqual(productDirectives.get("connect-src"), analyticsConnections, "Product page can connect only to analytics, not account APIs");
assert.deepEqual(productDirectives.get("script-src"), ["'self'", "https://www.googletagmanager.com", "https://us-assets.i.posthog.com"]);
assert.deepEqual(productDirectives.get("img-src"), ["'self'", "data:", ...["https://www.googletagmanager.com","https://www.google-analytics.com","https://*.google-analytics.com","https://region1.google-analytics.com"]]);
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2" };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const route = pathname === "/" ? "/index.html" : aliases.has(pathname) ? "/product.html" : pathname;
    const path = resolve(root, "." + route);
    if (!path.startsWith(root + sep)) throw Error("Invalid path");
    const body = await readFile(path);
    response.writeHead(200, { ...globalHeaders, ...(aliases.has(pathname) ? productHeaders : {}), "Content-Type": mime[extname(path)] || "application/octet-stream" });
    response.end(body);
  } catch { response.writeHead(404); response.end("Not found"); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await ({ chromium, webkit }[engine]).launch({
  headless: true,
  ...(engine === "chromium" ? { args: ["--no-sandbox"], ...(process.env.RULLAN_BORROMEO_CHROMIUM ? { executablePath: process.env.RULLAN_BORROMEO_CHROMIUM } : {}) } : {}),
});
const receipts = [], errors = [], forbiddenRequests = [], failedResponses = [];
await mkdir(output, { recursive: true });

async function contextFor(options = {}) {
  const context = await browser.newContext({ serviceWorkers: "block", ...options });
  // Block unexpected network effects before they could leave the loopback host.
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith("/api/")) {
      forbiddenRequests.push({ origin: url.origin, path: url.pathname });
      return route.abort("blockedbyclient");
    }
    await route.continue();
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => { if (response.status() >= 400) failedResponses.push({ url: response.url(), status: response.status() }); });
  await page.addInitScript(() => {
    window.productPolicyViolations = [];
    document.addEventListener("securitypolicyviolation", event => window.productPolicyViolations.push({ directive: event.violatedDirective, blocked: event.blockedURI }));
  });
  return { context, page };
}
async function noOverflow(page, label) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${label}: no horizontal overflow`);
}
async function selected(page, stage) {
  assert.equal(await page.locator(`[data-stage="${stage}"]`).getAttribute("aria-selected"), "true");
  assert.equal(await page.locator('[role="tab"][aria-selected="true"]').count(), 1);
  assert.equal(await page.locator('[role="tab"][tabindex="0"]').count(), 1);
  assert.equal(await page.locator('[role="tabpanel"]:visible').count(), 1);
  assert.equal(await page.locator(`[data-panel="${stage}"]`).isVisible(), true);
}
async function clearPolicy(page) {
  assert.deepEqual(await page.evaluate(() => window.productPolicyViolations || []), [], "No product CSP violations");
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0, "No application storage on product page");
}
async function currentSection(page, href) {
  await page.waitForFunction(expected => {
    const current = [...document.querySelectorAll('.desktop-nav a[aria-current]')];
    return expected === null ? current.length === 0 :
      current.length === 1 && current[0].getAttribute('href') === expected &&
      current[0].getAttribute('aria-current') === 'location';
  }, href);
}
async function anchorSettled(page, href) {
  await page.waitForFunction(target => {
    const section = document.querySelector(target).getBoundingClientRect();
    return section.top >= document.querySelector('.site-header').getBoundingClientRect().bottom - 1 && section.top < 160;
  }, href);
}

try {
  for (const [width, height] of [[320, 740], [390, 844], [768, 1024], [1440, 1000]]) {
    const { context, page } = await contextFor({ viewport: { width, height } });
    const response = await page.goto(origin + "/product", { waitUntil: "networkidle" });
    assert.equal(response.status(), 200);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator("main").count(), 1);
    assert.equal(await page.locator("h1").count(), 1);
    await selected(page, "intake");
    await noOverflow(page, `Initial ${width}px`);

    await page.locator('.hero-actions a[href="#workflow"]').click();
    await page.waitForFunction(() => {
      const target = document.querySelector("#workflow").getBoundingClientRect();
      const header = document.querySelector(".site-header").getBoundingClientRect();
      return target.top >= header.bottom - 1 && target.top < 160;
    });
    await currentSection(page, '#workflow');
    const tabs = page.locator('[role="tab"]');
    const stages = await tabs.evaluateAll(nodes => nodes.map(node => node.dataset.stage));
    assert.deepEqual(stages, ["intake", "matter", "client", "close"]);
    for (const stage of stages) {
      const tab = page.locator(`[data-stage="${stage}"]`);
      assert.ok((await tab.boundingBox()).height >= 44, "Workflow controls have adequate touch height");
      await tab.click();
      await selected(page, stage);
      await noOverflow(page, `${stage} ${width}px`);
    }
    const forward = width <= 700 ? "ArrowRight" : "ArrowDown";
    const backward = width <= 700 ? "ArrowLeft" : "ArrowUp";
    assert.equal(await page.locator('[role="tablist"]').getAttribute("aria-orientation"), width <= 700 ? "horizontal" : "vertical");
    await tabs.last().focus();
    // Enter through actual sequential keyboard focus. A programmatic focus
    // following pointer activation does not imply :focus-visible in WebKit.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press(forward);
    await selected(page, "intake");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.stage), "intake");
    await page.keyboard.press(backward);
    await selected(page, "close");
    await page.keyboard.press("Home");
    await selected(page, "intake");
    await page.keyboard.press("End");
    await selected(page, "close");
    assert.ok(await tabs.last().evaluate(node => getComputedStyle(node).outlineStyle !== "none"), "Keyboard tab focus is visible");
    // Modified Home belongs to native document navigation, not the tab widget.
    // Observe the event after the tab handler and prove the browser still scrolls.
    await page.evaluate(() => {
      window.productModifiedHome = null;
      function record(event) {
        if (event.key !== 'Home' || !event.ctrlKey) return;
        window.productModifiedHome = { defaultPrevented: event.defaultPrevented };
        document.removeEventListener('keydown', record);
      }
      document.addEventListener('keydown', record);
    });
    assert.ok(await page.evaluate(() => scrollY > 0), "Modified Home starts away from the document top");
    await page.keyboard.press('Control+Home');
    await selected(page, 'close');
    assert.deepEqual(await page.evaluate(() => window.productModifiedHome), { defaultPrevented: false }, "Tab widget preserves modified native key handling");
    if (engine === 'chromium') {
      await page.waitForFunction(() => scrollY < 2);
      await currentSection(page, null);
    }
    // WebKit/Linux natively treats Ctrl+Home as a no-op, also reproduced on
    // plain HTML without app code. Its pass-through proof above is exact;
    // native document movement is verified through the real anchor links below.
    await tabs.last().focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.panel), "close", "Tab enters the selected panel, not hidden panels");

    for (const details of await page.locator(".faq-list details").all()) {
      const summary = details.locator("summary");
      await summary.focus(); await page.keyboard.press("Enter");
      assert.equal(await details.getAttribute("open"), "");
      assert.equal(await details.locator(".faq-answer").isVisible(), true);
      await noOverflow(page, `Expanded FAQ ${width}px`);
      await page.keyboard.press("Enter");
      assert.equal(await details.getAttribute("open"), null);
    }
    if (width <= 700) {
      const menu = page.locator(".mobile-menu"), trigger = menu.locator("summary");
      await trigger.click();
      assert.equal(await menu.getAttribute("open"), "");
      assert.equal(await menu.locator("nav").isVisible(), true);
      await trigger.press("Escape");
      assert.equal(await menu.getAttribute("open"), null);
      assert.equal(await trigger.evaluate(node => document.activeElement === node), true);
      await trigger.click(); await trigger.click();
      assert.equal(await menu.getAttribute("open"), null, "Menu also closes through its disclosure control");
      await trigger.click();
      await menu.locator('a[href="#client-access"]').click();
      assert.equal(await menu.getAttribute("open"), null, "Navigation closes the mobile menu");
      await page.waitForFunction(() => {
        const section = document.querySelector("#client-access").getBoundingClientRect();
        return section.top >= document.querySelector(".site-header").getBoundingClientRect().bottom - 1 && section.top < 160;
      });
      await noOverflow(page, `Menu navigation ${width}px`);
    }
    for (const href of ['#workflow', '#client-access', '#capabilities']) {
      if (width <= 700) {
        await page.locator('.mobile-menu summary').click();
        await page.locator(`.mobile-menu a[href="${href}"]`).click();
      } else await page.locator(`.desktop-nav a[href="${href}"]`).click();
      await anchorSettled(page, href);
      await currentSection(page, href);
    }
    await page.locator('.footer-bottom a[href="#main"]').click();
    await page.waitForFunction(() => scrollY < 2);
    await currentSection(page, null);
    await clearPolicy(page);
    receipts.push({ scenario: "responsive interactions", viewport: { width, height }, nativeDocumentTopShortcut: engine === 'webkit' ? 'Ctrl+Home passes through unchanged; native WebKit/Linux treats it as a no-op. Actual native navigation is verified through the page anchors.' : 'Control+Home reaches the document top', checks: ["readable structure", "no horizontal overflow", "all four workflow stages", "touch target height", "arrow/Home/End keys and roving focus", "Ctrl+Home leaves the selected stage unchanged and is not prevented", ...(engine === 'chromium' ? ["Ctrl+Home preserves native document-top scrolling"] : []), "focus enters selected panel", "native FAQ disclosure by keyboard", ...(width <= 700 ? ["mobile menu toggle/Escape/link", "anchor visible below sticky header"] : ["anchor visible below sticky header"]), "current navigation follows settled section anchors", "native Back-to-top returns to hero and clears current navigation", "no storage", "no CSP violations"] });
    await context.close();
  }

  {
    const { context, page } = await contextFor({ viewport: { width: 1440, height: 1000 } });
    await page.goto(origin + "/product#stage-client", { waitUntil: "networkidle" });
    await selected(page, "client");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector('[role="tablist"]').getAttribute("aria-orientation") === "horizontal");
    await selected(page, "client");
    await page.locator('[data-stage="client"]').focus(); await page.keyboard.press("ArrowRight");
    await selected(page, "close");
    await noOverflow(page, "Resize preserves state");
    await page.evaluate(() => { location.hash = "stage-matter"; });
    await page.waitForFunction(() => document.querySelector('[data-stage="matter"]').getAttribute("aria-selected") === "true");
    await selected(page, "matter");
    await clearPolicy(page);
    receipts.push({ scenario: "deep links and viewport change", checks: ["direct stage hash selects correct panel", "desktop-to-mobile resize preserves selected stage", "keyboard orientation follows resize", "hash change selects matching panel"] });
    await context.close();
  }

  {
    // The no-script proof concerns native content and controls. Disable smooth
    // scrolling here so successive long native-anchor jumps settle in WebKit.
    const { context, page } = await contextFor({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false, reducedMotion: "reduce" });
    await page.goto(origin + "/product", { waitUntil: "networkidle" });
    assert.equal(await page.locator("[data-panel]:visible").count(), 4, "All workflow content is available without JavaScript");
    assert.equal(await page.locator('[data-workflow][data-enhanced="true"]').count(), 0);
    await page.locator('a[data-stage="close"]').click();
    assert.equal(new URL(page.url()).hash, "#stage-close");
    assert.equal(await page.locator("#stage-close").isVisible(), true);
    const faq = page.locator(".faq-list details").first();
    await faq.locator("summary").click();
    assert.equal(await faq.locator(".faq-answer").isVisible(), true, "FAQ disclosure works without JavaScript");
    const menu = page.locator(".mobile-menu");
    await menu.locator("summary").click();
    assert.equal(await menu.locator("nav").isVisible(), true, "Native mobile menu works without JavaScript");
    await noOverflow(page, "No JavaScript");
    receipts.push({ scenario: "JavaScript disabled", viewport: { width: 390, height: 844 }, reducedMotion: true, checks: ["all workflow stages visible", "native stage links", "native FAQ disclosure", "native navigation menu", "no horizontal overflow"] });
    await context.close();
  }

  {
    const { context, page } = await contextFor({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await page.goto(origin + "/product", { waitUntil: "networkidle" });
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), "auto");
    const button = page.locator(".hero-actions .button");
    assert.equal(await button.evaluate(node => getComputedStyle(node).transitionDuration), "0s");
    await page.locator('[data-stage="client"]').click(); await selected(page, "client");
    await clearPolicy(page);
    receipts.push({ scenario: "reduced motion", checks: ["smooth scrolling disabled", "control transitions disabled", "workflow remains operable"] });
    await context.close();
  }

  {
    const { context, page } = await contextFor({ viewport: { width: 1440, height: 1000 } });
    const canonical = await context.request.get(origin + "/product");
    const bytes = await canonical.body();
    for (const alias of aliases) {
      const response = await context.request.get(origin + alias);
      assert.equal(response.status(), 200);
      assert.deepEqual(await response.body(), bytes, "Local product aliases serve identical bytes");
      assert.equal(response.headers()["content-security-policy"], productHeaders["Content-Security-Policy"]);
    }
    await page.goto(origin + "/product", { waitUntil: "networkidle" });
    const links = await page.locator("a[href]").evaluateAll(nodes => nodes.map(node => ({ href: node.getAttribute("href"), url: node.href })));
    const destinations = new Set();
    for (const link of links) {
      const url = new URL(link.url);
      assert.equal(url.origin, origin, "Every product-page navigation stays on the practice site");
      if (link.href.startsWith("#")) {
        assert.equal(await page.locator(link.href).count(), 1, "In-page link resolves to one target");
      } else destinations.add(url.pathname + url.search);
    }
    for (const target of destinations) {
      const response = await context.request.get(origin + target);
      assert.equal(response.status(), 200, `Existing navigation target resolves: ${target}`);
      assert.match(response.headers()["content-type"], /text\/html/);
    }
    assert.ok(links.some(link => link.href === "/?workspace=reference#today"), "Sample destination retains its explicit reference mode");
    assert.ok(links.some(link => link.href === "/portal.html#office"));
    assert.ok(links.some(link => link.href === "/portal.html#client"));
    await clearPolicy(page);
    receipts.push({ scenario: "routes and destinations", checks: ["three local product routes identical", "configured product CSP applied", "native anchor targets exist", "sample and sign-in destinations return HTML", "same-origin links only"], limitation: "Local route proof; real Vercel routing, headers, alias and commit are verified separately at release." });
    await context.close();
  }

  {
    // Exercise the actual browser policy with fulfilled mocks; never contact providers.
    const context = await browser.newContext({ serviceWorkers: "block" });
    const allowed = [], unexpected = [];
    await context.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === origin && !url.pathname.startsWith("/api/")) return route.continue();
      const analyticsOrigin = url.origin === "https://region1.google-analytics.com" ||
        url.origin === "https://region2.google-analytics.com" || analyticsConnections.includes(url.origin);
      if (analyticsOrigin && url.pathname === "/__csp_probe") {
        allowed.push(url.origin);
        return route.fulfill({ status: 204, headers: { "Access-Control-Allow-Origin": origin } });
      }
      unexpected.push({ origin: url.origin, path: url.pathname });
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.probeViolations = [];
      document.addEventListener("securitypolicyviolation", event => {
        if (event.violatedDirective.startsWith("connect-src")) window.probeViolations.push(event.blockedURI);
      });
    });
    await page.goto(origin + "/product", { waitUntil: "networkidle" });
    const analytics = await page.locator('script[src="/analytics.js?v=28"]').count();
    assert.equal(analytics, 1, "Product page includes the analytics loader once");
    const probes = [...analyticsConnections.filter(host => !host.includes("*")), "https://region2.google-analytics.com"].map(host => host + "/__csp_probe");
    const denied = [origin + "/api/client-portal", "https://unapproved.example/__csp_probe"];
    await page.evaluate(async urls => {
      await Promise.all(urls.map(url => fetch(url).catch(() => null)));
    }, [...probes, ...denied]);
    await page.waitForFunction(() => window.probeViolations.length >= 2);
    assert.deepEqual([...new Set(allowed)].sort(), probes.map(url => new URL(url).origin).sort(), "All configured analytics connections are permitted");
    const violations = await page.evaluate(() => window.probeViolations);
    assert.equal(violations.length, denied.length, "Only unapproved connections violate the product CSP");
    for (const url of denied) assert.ok(violations.some(blocked => blocked === url || blocked === new URL(url).origin || blocked.startsWith(new URL(url).origin)), "Account API and unapproved connections remain blocked");
    assert.deepEqual(unexpected, [], "No blocked connection reached the network");
    receipts.push({ scenario: "analytics content security policy", checks: ["mocked analytics connections allowed", "account API and unapproved connections blocked"] });
    await context.close();
  }
  assert.deepEqual(errors, [], "No browser JavaScript errors");
  assert.deepEqual(forbiddenRequests, [], "No account/API or third-party network request attempted");
  assert.deepEqual(failedResponses, [], "No failed document or asset responses");
  // Keep screenshots out of the functional/CSP sessions. Playwright WebKit
  // injects an inline `body {}` stylesheet solely to sync screenshot animations;
  // the page correctly rejects it. That tooling artifact is not a page violation.
  for (const [width, height] of [[320, 740], [390, 844], [768, 1024], [1440, 1000]]) {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
    const page = await context.newPage();
    await page.goto(origin + "/product", { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${output}/product-${engine}-${width}.png`, fullPage: true });
    await page.screenshot({ path: `${output}/product-${engine}-${width}-hero.png` });
    if (width === 1440) for (const stage of ["intake", "matter", "client", "close"]) {
      await page.locator(`[data-stage="${stage}"]`).click();
      await page.locator("#workflow").screenshot({ path: `${output}/product-${engine}-workflow-${stage}.png` });
    }
    await context.close();
  }
  const proof = { engine, browserVersion: browser.version(), chromiumExecutable: engine === "chromium" ? process.env.RULLAN_BORROMEO_CHROMIUM || "Playwright pinned browser" : undefined, evidence: "Real desktop browser engine with emulated viewports, built public page and fictional examples only. No physical-device, hosted account, provider or production claim.", screenshots: "Separate visual capture sessions after functional/CSP proof; known Playwright WebKit screenshot stylesheet injection is excluded from application policy diagnostics.", scenarios: receipts.length, receipts, errors, forbiddenRequests, failedResponses };
  await writeFile(`${output}/product-${engine}-acceptance.json`, JSON.stringify(proof, null, 2) + "\n");
  console.log(`${receipts.length} public product scenarios passed (${engine} ${browser.version()}); no API, third-party, storage or CSP effects.`);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
