import { value, choice, requireThat } from "./common.mjs";
const sections = ["services", "people", "approach", "contact"];
export function design(input) {
  const order = input.order;
  requireThat(
    Array.isArray(order) &&
      order.length === 4 &&
      new Set(order).size === 4 &&
      order.every((s) => sections.includes(s)),
    400,
    "Choose each page section once.",
  );
  const rows = input.services;
  requireThat(
    Array.isArray(rows) && rows.length > 0 && rows.length <= 8,
    400,
    "Enter one to eight services.",
  );
  const attribution = choice(input.attribution, [
    "inherit",
    "custom",
    "hidden",
  ]);
  return {
    layout: choice(input.layout, ["editorial", "directory", "chambers"]),
    headline: value(input.headline, 100),
    introduction: value(input.introduction, 480),
    services: rows.map((x) => value(x, 100)),
    people: value(input.people, 900),
    approach: value(input.approach, 900),
    contact: value(input.contact, 400),
    privacy: value(input.privacy, 2000),
    disclaimer: value(input.disclaimer, 1200),
    noticeVersion: value(input.noticeVersion, 60),
    order,
    attribution,
    customCredit:
      attribution === "custom" ? value(input.customCredit, 100) : null,
  };
}
export const examples = [
  [
    "laurel",
    "Laurel & Vale",
    "editorial",
    "Clarity for families in transition.",
    "Family and estate counsel",
    ["Family arrangements", "Estate planning", "Property matters"],
    ["approach", "services", "people", "contact"],
  ],
  [
    "northline",
    "Northline Counsel",
    "directory",
    "Counsel for the life of a business.",
    "Commercial law directory",
    ["Company formation", "Commercial agreements", "Employment matters"],
    ["services", "contact", "approach", "people"],
  ],
  [
    "isla",
    "Isla Chambers",
    "chambers",
    "Land, water and the places between.",
    "Land and environment practice",
    ["Land use", "Environmental review", "Property agreements"],
    ["people", "approach", "services", "contact"],
  ],
].map(([slug, name, layout, headline, focus, services, order]) => ({
  slug,
  name,
  design: design({
    layout,
    headline,
    introduction: focus,
    services,
    order,
    people: "A fictional practice team created for this product demonstration.",
    approach:
      "An initial conversation establishes the parties, the question and the records needed for review.",
    contact: "Use the inquiry form to request an initial conversation.",
    privacy:
      "Demo submissions are synthetic. Use fictional names and contact details only.",
    disclaimer:
      "This is a fictional firm. Submitting an inquiry does not establish a lawyer-client relationship.",
    noticeVersion: "demo-v1",
    attribution: "inherit",
  }),
}));
