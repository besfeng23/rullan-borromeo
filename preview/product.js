// A public explanation only: no account state, storage, analytics or API calls.
const workflow = document.querySelector("[data-workflow]");
if (workflow) {
  const nav = workflow.querySelector(".workflow-nav");
  const tabs = [...nav.querySelectorAll("[data-stage]")];
  const panels = [...workflow.querySelectorAll("[data-panel]")];
  const paired =
    tabs.length === panels.length &&
    tabs.length > 0 &&
    tabs.every((tab) =>
      panels.some((panel) => panel.dataset.panel === tab.dataset.stage),
    );
  if (paired) {
    nav.setAttribute("role", "tablist");
    const orientation = matchMedia("(max-width: 700px)");
    const setOrientation = () =>
      nav.setAttribute(
        "aria-orientation",
        orientation.matches ? "horizontal" : "vertical",
      );
    setOrientation();
    orientation.addEventListener("change", setOrientation);
    tabs.forEach((tab) => {
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", `stage-${tab.dataset.stage}`);
    });
    panels.forEach((panel) => {
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", `tab-${panel.dataset.panel}`);
      panel.tabIndex = 0;
    });
    function select(stage, { focus = false } = {}) {
      if (!tabs.some((tab) => tab.dataset.stage === stage)) return;
      tabs.forEach((tab) => {
        const selected = tab.dataset.stage === stage;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
        if (selected && focus) tab.focus({ preventScroll: true });
      });
      panels.forEach((panel) => {
        panel.hidden = panel.dataset.panel !== stage;
      });
    }
    const hashStage = () =>
      location.hash.startsWith("#stage-") ? location.hash.slice(7) : "";
    const initial = hashStage();
    select(
      tabs.some((tab) => tab.dataset.stage === initial)
        ? initial
        : tabs[0].dataset.stage,
    );
    workflow.dataset.enhanced = "true";
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", (event) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        select(tab.dataset.stage);
      });
      tab.addEventListener("keydown", (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const forward = orientation.matches ? "ArrowRight" : "ArrowDown";
        const backward = orientation.matches ? "ArrowLeft" : "ArrowUp";
        let next;
        if (event.key === forward) next = (index + 1) % tabs.length;
        else if (event.key === backward)
          next = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = tabs.length - 1;
        else if (event.key === " ") next = index;
        if (next !== undefined) {
          event.preventDefault();
          select(tabs[next].dataset.stage, { focus: true });
        }
      });
    });
    window.addEventListener("hashchange", () => select(hashStage()));
  }
}

const menu = document.querySelector(".mobile-menu");
if (menu) {
  menu.querySelectorAll("a").forEach((link) =>
    link.addEventListener("click", () => {
      menu.open = false;
    }),
  );
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
}

const sectionLinks = [
  ...document.querySelectorAll('.desktop-nav a[href^="#"]'),
];
const navigationSections = sectionLinks.map((link) => ({
  link,
  section: document.querySelector(link.hash),
}));
let navigationFramePending = false;
function updateCurrentSection() {
  navigationFramePending = false;
  const readingLine = Math.min(innerHeight * 0.3, 180);
  const current = navigationSections.find(({ section }) => {
    if (!section) return false;
    const bounds = section.getBoundingClientRect();
    return bounds.top <= readingLine && bounds.bottom > readingLine;
  })?.link;
  for (const link of sectionLinks) {
    if (link === current) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}
function scheduleNavigationUpdate() {
  if (navigationFramePending) return;
  navigationFramePending = true;
  requestAnimationFrame(updateCurrentSection);
}
window.addEventListener("scroll", scheduleNavigationUpdate, { passive: true });
window.addEventListener("resize", scheduleNavigationUpdate);
window.addEventListener("load", scheduleNavigationUpdate, { once: true });
updateCurrentSection();
