import { el, esc, btn, ibtn } from "./kit.js";
const dialog = el("modal");
let origin = null,
  locator = null;
export const close = () => {
  if (dialog.open) dialog.close();
};
export function sheet(
  title,
  body,
  {
    eyebrow = "Legal practice",
    footer = "",
    form = false,
    submit = "",
    handler,
    onMount,
    id = "entry",
  } = {},
) {
  if (!dialog.open) {
    origin = document.activeElement;
    const a = origin?.closest?.("[data-act]");
    locator = a ? { act: a.dataset.act, id: a.dataset.id ?? null } : null;
  }
  dialog.className = "responsive-drawer" + (title === "More" ? " compact" : "");
  document.documentElement.classList.add("drawer-open");
  const formId = esc(id);
  const foot =
    footer ||
    (form
      ? btn("Cancel", "close") +
        '<button class="btn primary" type="submit">' +
        esc(submit || "Save") +
        "</button>"
      : btn("Done", "close"));
  el("modal-content").innerHTML =
    '<div class="modal-inner"><header class="modal-head"><div><p class="eyebrow">' +
    esc(eyebrow) +
    '</p><h2 id="modal-title" tabindex="-1">' +
    esc(title) +
    "</h2></div>" +
    ibtn("Close dialog", "close", "x") +
    "</header>" +
    (form
      ? '<form class="drawer-form form" id="' + formId + '">'
      : '<div class="drawer-form">') +
    '<div class="drawer-body" tabindex="0" role="region" aria-label="' +
    (form ? "Form fields" : "Dialog contents") +
    '">' +
    body +
    (form ? '<output class="error-output" role="status"></output>' : "") +
    '</div><footer class="drawer-footer"><div class="drawer-actions">' +
    foot +
    "</div></footer>" +
    (form ? "</form>" : "</div>") +
    "</div>";
  if (!dialog.open) dialog.showModal();
  el("modal-title").focus({ preventScroll: true });
  if (form) {
    const f = el(id);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const b = f.querySelector('[type="submit"]'),
        o = f.querySelector("output");
      if (b.disabled) return;
      b.disabled = true;
      o.textContent = "";
      try {
        const result = await handler(Object.fromEntries(new FormData(f)), f);
        if (result !== false && f.isConnected) close();
      } catch (err) {
        if (f.isConnected) {
          o.textContent = err.message || "Could not save.";
          o.scrollIntoView({ block: "nearest" });
        }
      } finally {
        b.disabled = false;
      }
    };
  }
  onMount?.(dialog);
}
dialog.addEventListener("cancel", (e) => {
  e.preventDefault();
  close();
});
dialog.addEventListener("close", () => {
  if (dialog.open) return;
  document.documentElement.classList.remove("drawer-open");
  if (origin?.isConnected) origin.focus({ preventScroll: true });
  else {
    const equivalent = locator
      ? [...document.querySelectorAll("[data-act]")].find(
          (a) =>
            a.dataset.act === locator.act &&
            (a.dataset.id ?? null) === locator.id &&
            a.getClientRects().length,
        )
      : null;
    const target = equivalent || el("content") || el("app");
    target?.focus?.({ preventScroll: true });
  }
  origin = null;
  locator = null;
});
export function palette(entries) {
  sheet(
    "Command palette",
    '<label class="field">Find a destination, matter or action<input id="cmd-query" type="search" autocomplete="off" placeholder="Type a command or name…"></label><div class="command-results" id="cmd-results"></div>',
    {
      eyebrow: "Workspace search",
      footer:
        '<span class="key-hint"><kbd>↑</kbd><kbd>↓</kbd> Choose &nbsp; <kbd>↵</kbd> Open &nbsp; <kbd>esc</kbd> Close</span>',
      onMount: (d) => {
        const q = el("cmd-query"),
          r = el("cmd-results");
        const draw = () => {
          const search = q.value.toLowerCase().trim();
          const found = entries
            .filter((x) => (x[0] + " " + x[1]).toLowerCase().includes(search))
            .slice(0, 40);
          r.innerHTML = found.length
            ? found
                .map(
                  ([l, group, a, id = ""]) =>
                    '<button type="button" data-act="' +
                    esc(a) +
                    '" data-id="' +
                    esc(id) +
                    '"><strong>' +
                    esc(l) +
                    "</strong><small>" +
                    esc(group) +
                    "</small></button>",
                )
                .join("")
            : '<p class="empty">No matching commands or records.</p>';
        };
        q.oninput = draw;
        draw();
        q.focus();
        el("cmd-results").parentNode.onkeydown = (e) => {
          const items = [...r.querySelectorAll("button")];
          const i = items.indexOf(document.activeElement);
          if (!items.length) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            items[
              (i +
                (e.key === "ArrowDown" ? 1 : i < 0 ? 0 : -1) +
                items.length) %
                items.length
            ].focus();
          } else if (e.key === "Enter" && e.target === q) {
            e.preventDefault();
            items[0].click();
          }
        };
      },
    },
  );
}
