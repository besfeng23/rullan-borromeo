import { examples } from "./design.mjs";
export const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const doc = (title, body, attr = "") =>
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f6f3ec"><title>' +
  esc(title) +
  '</title><link rel="stylesheet" href="/assets/main.css"><script type="module" src="/assets/client.js"></script></head><body ' +
  attr +
  '><a class="skip" href="#main">Skip to content</a>' +
  body +
  "</body></html>";
const mark =
  '<span class="mark" aria-hidden="true"><i></i><i></i><i></i></span>';
const logo = '<a class="logo" href="/">' + mark + " Legal Platform</a>";
const brand = (x) => '<span class="firm-wordmark">' + esc(x) + "</span>";
const catalog = [
  [
    "The firm office",
    "/platform",
    "Intake, assigned matters and the working diary.",
  ],
  [
    "Website studio",
    "/website-design",
    "A public website with its own identity and inquiry route.",
  ],
  [
    "Client access",
    "/security",
    "A separate view of updates released by the firm.",
  ],
];
const pageLinks = (items) =>
  '<div class="link-list">' +
  items
    .map(
      ([name, href, detail]) =>
        '<a href="' +
        esc(href) +
        '"><div><strong>' +
        esc(name) +
        "</strong><span>" +
        esc(detail) +
        '</span></div><i class="arrow" aria-hidden="true"></i></a>',
    )
    .join("") +
  "</div>";
const coverMeta = {
  laurel: ["Family & estate", "Sunlight on a limestone courtyard"],
  northline: ["Commercial law", "Shadow across a modernist office facade"],
  isla: ["Land & environment", "A green coastline at the edge of an estuary"],
};
function collection() {
  return (
    '<section class="showcase" id="collection"><div class="section-title"><div><p class="eyebrow">Website studio</p><h2>Three practices, three identities.</h2></div><span>Fictional portfolio</span></div><div class="folios">' +
    examples
      .map(
        (x) =>
          '<a class="folio ' +
          esc(x.design.layout) +
          '-cover" href="/example/' +
          x.slug +
          '"><div class="folio-plate"><img loading="lazy" src="/assets/' +
          x.slug +
          '.webp" alt="' +
          esc(coverMeta[x.slug][1]) +
          '"><strong>' +
          esc(x.name) +
          '</strong></div><div class="folio-caption"><span>' +
          coverMeta[x.slug][0] +
          '</span><i class="arrow" aria-hidden="true"></i></div></a>',
      )
      .join("") +
    "</div></section>"
  );
}
const guides = {
  "/platform": [
    "Firm workspace",
    "Inside the firm office.",
    "Follow an inquiry through review, engagement and matter work.",
    "Open the firm desk",
    [
      [
        "Intake",
        "Read the inquiry and check the parties before recording a conflict decision.",
      ],
      [
        "Matters",
        "Review assigned files and decide who can work on each matter.",
      ],
      [
        "Work diary",
        "Track callbacks, folder custody, tasks and confirmed deadlines.",
      ],
    ],
  ],
  "/features": [
    "Daily work",
    "The work on your desk.",
    "Choose the record you need, then act from its place in the matter.",
    "Try the working desk",
    [
      [
        "Review an inquiry",
        "Check for conflicts and record the engagement decision.",
      ],
      [
        "Confirm a deadline",
        "Check the source and due date before confirming the entry.",
      ],
      [
        "Release an update",
        "Choose the recipient and the information they may see.",
      ],
    ],
  ],
  "/security": [
    "Access & privacy",
    "Who can see the file?",
    "Firm records follow membership, matter assignments and explicit releases.",
    "Explore the role views",
    [
      ["Firm staff", "The firm assigns roles and controls access to matters."],
      ["Clients", "Clients see the updates the firm releases to them."],
      [
        "Platform owner",
        "The provider manages firms, websites and domains through a separate control center.",
      ],
    ],
  ],
  "/integrations/google-workspace": [
    "Google Workspace",
    "Files that stay in Google.",
    "An enabled firm workspace can link selected Drive files to a matter. Live Google consent is pending for the pilot.",
    "Explore the documents view",
    [
      [
        "Choose a file",
        "The firm member authorizes a Google account and chooses a file in Drive.",
      ],
      [
        "Work in Docs or Sheets",
        "Open an authorized file in its native editor.",
      ],
      [
        "Manage access",
        "The platform checks permissions when opening a file. Linking a file does not grant Google sharing access.",
      ],
    ],
  ],
};
function endpoint(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password
      ? u.origin
      : null;
  } catch {
    return null;
  }
}
export function commercialPage(path, cfg) {
  const demo = esc(cfg.demoUrl || "/demo"),
    office = endpoint(cfg.workspaceUrl),
    owner = endpoint(cfg.ownerUrl);
  const nav =
    '<header class="mast">' +
    logo +
    '<nav aria-label="Main"><a href="/platform">Workspace</a><a href="/website-design">Firm websites</a><a href="/login" class="sign-link">Sign in <i class="arrow" aria-hidden="true"></i></a></nav></header>';
  const action =
    '<a class="btn" href="' +
    demo +
    '">Explore the demo <i class="arrow" aria-hidden="true"></i></a>';
  let body, title;
  if (path === "/") {
    title = "Legal Platform";
    body =
      '<section class="cover"><div class="cover-copy"><p class="eyebrow">Practice management</p><h1>The law office,<br><em>in one place.</em></h1><p class="lede">Review new inquiries, open matters and keep deadlines in view. Give the public side of your practice a website of its own.</p><div class="cover-actions">' +
      action +
      '<a class="underlink" href="/login">Sign in to your office</a></div></div><figure class="cover-image"><img src="/assets/chambers.webp" alt="Sunlight falls across the desk in an imagined Philippine law office" fetchpriority="high"></figure></section>' +
      '<section class="desk-story"><div><p class="eyebrow">Inside the workspace</p><h2>A day at the firm.</h2><p class="lede">Start at the decision queue. Open an inquiry, check the parties and record the next step.</p><a class="underlink" href="' +
      demo +
      '">Try the working desk <i class="arrow" aria-hidden="true"></i></a></div><figure><img loading="lazy" src="/assets/office.webp" alt="The fictional Laurel &amp; Vale office showing its decision queue and work diary"></figure></section>' +
      collection();
  } else if (path === "/portfolio" || path === "/website-design") {
    title = "Firm websites";
    body =
      collection() +
      '<section class="guide-panel"><h2>From brief to publication.</h2>' +
      pageLinks([
        [
          "Preview a design",
          demo,
          "Open the demonstration and select Website studio.",
        ],
        [
          "Explore the office",
          "/platform",
          "See where website inquiries arrive.",
        ],
      ]) +
      "</section>";
  } else if (path === "/login" || path === "/contact") {
    const sign = path === "/login";
    title = sign ? "Sign in" : "Contact";
    const choices = sign
      ? [
          ...(office
            ? [
                [
                  "Pilot firm workspace",
                  office,
                  "For invited members of the Legal Platform pilot.",
                ],
              ]
            : []),
          ...(owner
            ? [["Owner Control Center", owner, "For the platform owner."]]
            : []),
          ["Demo office", demo, "Explore a fictional practice."],
        ]
      : [
          [
            "Find a firm website",
            "/portfolio",
            "The portfolio contains fictional examples.",
          ],
          [
            "Open the workspace",
            "/login",
            "Existing members can use their firm’s workspace address.",
          ],
        ];
    body =
      '<section class="route-desk"><div><p class="eyebrow">' +
      (sign ? "Private access" : "Firm directory") +
      "</p><h1>" +
      (sign ? "Choose your workspace." : "Contact your firm.") +
      '</h1><p class="lede">' +
      (sign
        ? "Use the private address in your invitation, or choose an office below."
        : "For legal advice, use the inquiry form or contact information on your own firm’s public website.") +
      "</p></div>" +
      pageLinks(choices) +
      "</section>";
  } else {
    const [section, heading, detail, cta, rows] =
      guides[path] || guides["/platform"];
    title = section;
    body =
      '<section class="route-desk"><div><p class="eyebrow">' +
      esc(section) +
      "</p><h1>" +
      esc(heading) +
      '</h1><p class="lede">' +
      esc(detail) +
      '</p><a href="' +
      demo +
      '" class="btn">' +
      esc(cta) +
      ' <i class="arrow" aria-hidden="true"></i></a></div><dl class="guide-notes">' +
      rows
        .map(
          ([label, copy]) =>
            "<div><dt>" + esc(label) + "</dt><dd>" + esc(copy) + "</dd></div>",
        )
        .join("") +
      '</dl></section><section class="guide-panel"><h2>Explore the platform</h2>' +
      pageLinks(catalog.filter((x) => x[1] !== path)) +
      "</section>";
  }
  return doc(
    title,
    nav +
      '<main id="main" class="market">' +
      body +
      '</main><footer class="foot">' +
      logo +
      '<nav aria-label="Footer"><a href="/security">Access &amp; privacy</a><a href="/integrations/google-workspace">Google Workspace</a><a href="/contact">Contact</a><a href="/login">Sign in</a></nav></footer>',
    'class="commercial"',
  );
}

export function publicPage(site, mode) {
  const d = site.design,
    e = esc;
  const links = d.order
    .map(
      (s) =>
        '<a href="#' +
        s +
        '">' +
        {
          services: "Practice",
          people: "People",
          approach: "Approach",
          contact: "Contact",
        }[s] +
        "</a>",
    )
    .join("");
  const sample = mode === "sample";
  const banner =
    mode === "preview"
      ? '<aside class="demo-strip">Website draft</aside>'
      : mode === "live"
        ? ""
        : '<aside class="demo-strip">Fictional firm <a href="' +
          (sample ? "/" : "/demo") +
          '">← ' +
          (sample ? "Legal Platform" : "Demo office") +
          "</a></aside>";
  const groups = {
    services:
      '<h2>Practice areas</h2><ul class="practice-list">' +
      d.services.map((s) => "<li>" + e(s) + "</li>").join("") +
      "</ul>",
    people: "<h2>People</h2><p>" + e(d.people) + "</p>",
    approach: "<h2>Our approach</h2><p>" + e(d.approach) + "</p>",
    contact:
      "<h2>Initial inquiries</h2><p>" +
      e(d.contact) +
      "</p>" +
      (sample
        ? '<p><a class="btn" href="' +
          esc(site.demoUrl || "/demo") +
          '">Try the private demo <i class="arrow" aria-hidden="true"></i></a></p>'
        : '<form id="inquiry" data-notice="' +
          e(d.noticeVersion) +
          '"><label>Name<input name="name" required maxlength="120" autocomplete="name"></label><label>Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label><label>Other party, if known<input name="otherParty" maxlength="180"></label><label>Reason for contact<textarea name="summary" required maxlength="600" placeholder="A brief description is enough."></textarea></label><p>' +
          e(d.privacy) +
          '</p><label class="check"><input type="checkbox" name="consent" required>I acknowledge the privacy notice.</label><button>Submit inquiry</button><output role="status"></output></form>'),
  };
  const illustration =
    ["sample", "demo"].includes(mode) &&
    examples.find((x) => x.name === site.name && x.design.layout === d.layout);
  const plate = illustration
    ? '<figure class="practice-plate"><img src="/assets/' +
      illustration.slug +
      '.webp" alt="' +
      esc(coverMeta[illustration.slug][1]) +
      '"></figure>'
    : "";
  const first =
    d.layout === "directory"
      ? '<p class="eyebrow">Practice directory</p><div class="index-links">' +
        d.services
          .map((s) => '<a href="#services">' + e(s) + " ↘</a>")
          .join("") +
        "</div>"
      : '<p class="eyebrow">' + e(d.introduction) + "</p>";
  return doc(
    site.name,
    banner +
      '<div class="firm ' +
      e(d.layout) +
      '"><header class="firm-nav">' +
      brand(site.name) +
      "<nav>" +
      links +
      '</nav></header><main id="main"><div class="firm-hero">' +
      '<div class="firm-heading">' +
      first +
      "<h1>" +
      e(d.headline) +
      '</h1><a class="textlink" href="#contact">Request a conversation ↘</a></div>' +
      plate +
      "</div>" +
      d.order
        .map(
          (s) =>
            '<section id="' +
            s +
            '" class="firm-block">' +
            groups[s] +
            "</section>",
        )
        .join("") +
      "</main><footer><p>" +
      e(d.disclaimer) +
      "</p><p>" +
      e(d.privacy) +
      "</p>" +
      (site.credit ? "<small>" + e(site.credit) + "</small>" : "") +
      "</footer></div>",
    'data-mode="' + mode + '"',
  );
}
export function appPage(mode, view) {
  return doc(
    view === "owner" ? "Provider control center" : "Firm workspace",
    '<header class="app-head">' +
      logo +
      '<button type="button" id="nav-toggle" aria-controls="workspace-rail" aria-expanded="false" hidden>Menu</button><span id="identity">' +
      (mode === "demo" ? "Demonstration" : "Private workspace") +
      '</span></header><main id="main" class="app"><aside class="rail" id="workspace-rail"><span class="eyebrow" id="firm-label">Legal Platform</span><nav id="app-nav" aria-label="Workspace navigation"></nav><div id="session"></div></aside><section id="desk" tabindex="-1"><p>Opening workspace…</p></section></main><dialog id="dialog" aria-labelledby="dialog-title"><button id="close-dialog" class="quiet close" aria-label="Close">×</button><div id="dialog-body"></div></dialog><div id="feedback" role="status" aria-live="polite"></div>',
    'data-app="' + mode + '" data-view="' + view + '"',
  );
}
