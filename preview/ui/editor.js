import { esc } from "./kit.js";
// Delimited text is the wire format. Escape source before introducing a small fixed allowlist of tags.
const inline = (s) =>
  esc(s)
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/==([^=\n]+)==/g, "<mark>$1</mark>");
export function renderDraft(s) {
  const out = [];
  let list = false;
  for (const ln of String(s ?? "").split(/\r?\n/)) {
    if (/^[-*•] /.test(ln)) {
      if (!list) out.push("<ul>");
      list = true;
      out.push("<li>" + inline(ln.slice(2)) + "</li>");
      continue;
    }
    if (list) {
      out.push("</ul>");
      list = false;
    }
    if (/^# /.test(ln)) out.push("<h3>" + inline(ln.slice(2)) + "</h3>");
    else if (ln.trim()) out.push("<p>" + inline(ln) + "</p>");
  }
  if (list) out.push("</ul>");
  return out.join("");
}
export function editorTools() {
  return (
    '<div class="editor-tools" role="group" aria-label="Text formatting">' +
    [
      ["heading", "Heading"],
      ["bold", "Bold"],
      ["bullet", "Bullet"],
      ["highlight", "Review highlight"],
    ]
      .map(
        ([k, n]) =>
          '<button type="button" data-format="' + k + '">' + n + "</button>",
      )
      .join("") +
    "</div>"
  );
}
// A document is edited as text and four semantic formats; the persisted representation
// stays compatible with pre-upgrade drafts. Raw HTML is never accepted as wire data.
export function editField(value = "") {
  return (
    '<div class="field draft-field"><span id="working-text-label">Working text</span><div id="draft-rich" data-testid="draft-editor" class="draft-rich" role="textbox" aria-multiline="true" aria-required="true" contenteditable="true" aria-labelledby="working-text-label" spellcheck="true">' +
    (renderDraft(value) || "<p><br></p>") +
    '</div><input type="hidden" name="body" value="' +
    esc(value) +
    '"><small>Format your draft in place. Only released text is visible to a client.</small></div>'
  );
}
function lineText(node) {
  if (node.nodeType === Node.TEXT_NODE)
    return (node.textContent || "")
      .replace(/\u200B/g, "")
      .replace(/\u00A0/g, " ");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  if (node.tagName === "BR") return "\n";
  const raw = Array.from(node.childNodes, lineText).join("");
  const bold =
    node.tagName === "B" ||
    node.tagName === "STRONG" ||
    (node.tagName === "SPAN" &&
      ["bold", "600", "700"].includes(node.style.fontWeight));
  const mark =
    node.tagName === "MARK" ||
    (node.tagName === "SPAN" &&
      node.style.backgroundColor === "rgb(248, 231, 160)");
  const wrap = (s, token) =>
    s
      .split("\n")
      .map((v) => (v ? token + v + token : ""))
      .join("\n");
  return mark
    ? wrap(bold ? wrap(raw, "**") : raw, "==")
    : bold
      ? wrap(raw, "**")
      : raw;
}
export function draftToWire(root) {
  const blocks = [];
  const children = (host) => {
    let inlineParts = "";
    const flush = () => {
      if (inlineParts) {
        blocks.push(inlineParts.replace(/\n$/, ""));
        inlineParts = "";
      }
    };
    for (const n of host.childNodes) {
      const name = n.nodeName;
      if (
        [
          "P",
          "DIV",
          "H1",
          "H2",
          "H3",
          "H4",
          "H5",
          "H6",
          "UL",
          "OL",
          "LI",
        ].includes(name)
      ) {
        flush();
        if (name === "UL" || name === "OL") {
          const items = [...n.children].filter((e) => e.tagName === "LI");
          blocks.push(
            items
              .map(
                (li) =>
                  "- " + lineText(li).replace(/\n+$/, "").split("\n").join(" "),
              )
              .join("\n"),
          );
        } else if (
          name === "DIV" &&
          [...n.children].some((ch) =>
            ["P", "DIV", "UL", "OL", "H3"].includes(ch.tagName),
          )
        )
          children(n);
        else {
          const raw = lineText(n).replace(/\n+$/, "");
          blocks.push(
            /^H\d$/.test(name) ? "# " + raw : name === "LI" ? "- " + raw : raw,
          );
        }
      } else inlineParts += lineText(n);
    }
    flush();
  };
  children(root);
  return blocks
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
export function bindEditor(form) {
  const area = form.querySelector("#draft-rich"),
    hidden = form.elements.body,
    tools = [...form.querySelectorAll("[data-format]")];
  let saved = null;
  const sel = () => window.getSelection();
  const range = () => {
    const st = sel();
    if (!st?.rangeCount) return null;
    const r = st.getRangeAt(0);
    return area.contains(r.commonAncestorContainer) ? r : null;
  };
  const remember = () => {
    const r = range();
    if (r) saved = r.cloneRange();
  };
  const restore = () => {
    area.focus({ preventScroll: true });
    const st = sel(),
      r =
        saved && area.contains(saved.commonAncestorContainer)
          ? saved
          : document.createRange();
    if (r !== saved) {
      r.selectNodeContents(area);
      r.collapse(false);
    }
    st.removeAllRanges();
    st.addRange(r);
    return r;
  };
  const sync = () => {
    hidden.value = draftToWire(area);
    remember();
  };
  const setSelection = (r) => {
    sel().removeAllRanges();
    sel().addRange(r);
    remember();
  };
  const insertPlain = (text) => {
    const r = range() || restore();
    r.deleteContents();
    const f = document.createDocumentFragment();
    const parts = String(text).replace(/\r\n?/g, "\n").split("\n");
    parts.forEach((l, i) => {
      if (i) f.append(document.createElement("br"));
      f.append(document.createTextNode(l));
    });
    const last = f.lastChild;
    r.insertNode(f);
    if (last) {
      r.setStartAfter(last);
      r.collapse(true);
      setSelection(r);
    }
    sync();
  };
  const nearest = (r, q) => {
    const n = r?.startContainer,
      e = n?.nodeType === Node.ELEMENT_NODE ? n : n?.parentElement;
    const found = e?.closest(q);
    return found && area.contains(found) ? found : null;
  };
  const fallback = (r, k) => {
    if (k === "bold" || k === "highlight") {
      const e = document.createElement(k === "bold" ? "strong" : "mark");
      if (r.collapsed) {
        e.append(document.createTextNode("\u200b"));
        r.insertNode(e);
        r.setStart(e.firstChild, 1);
        r.collapse(true);
      } else {
        e.append(r.extractContents());
        r.insertNode(e);
        r.selectNodeContents(e);
      }
      setSelection(r);
      return;
    }
    const block = nearest(r, "p,div,h3,li");
    const nodes = block && block !== area ? block : area;
    if (k === "heading") {
      const h = document.createElement("h3");
      if (nodes === area) {
        h.append(r.extractContents());
        if (!h.firstChild) h.append(document.createElement("br"));
        r.insertNode(h);
      } else {
        h.append(...nodes.childNodes);
        nodes.replaceWith(h);
      }
      r.selectNodeContents(h);
      setSelection(r);
      return;
    }
    const ul = document.createElement("ul"),
      li = document.createElement("li");
    ul.append(li);
    if (nodes === area) {
      li.append(r.extractContents());
      r.insertNode(ul);
    } else {
      li.append(...nodes.childNodes);
      nodes.replaceWith(ul);
    }
    r.selectNodeContents(li);
    setSelection(r);
  };
  const format = (k) => {
    const r = restore(),
      native = (cmd, arg) => {
        try {
          return document.execCommand(cmd, false, arg);
        } catch {
          return false;
        }
      };
    let ok = false;
    if (k === "heading")
      ok = native("formatBlock", nearest(r, "h3") ? "p" : "h3");
    if (k === "bullet") ok = native("insertUnorderedList");
    if (k === "bold") ok = native("bold");
    if (k === "highlight") ok = native("hiliteColor", "#f8e7a0");
    if (!ok) fallback(r, k);
    sync();
    updateTools();
  };
  const updateTools = () => {
    const r = range();
    if (!r) return;
    const on = {
      heading: !!nearest(r, "h3"),
      bullet: !!nearest(r, "li"),
      bold: !!nearest(r, "b,strong") || document.queryCommandState("bold"),
      highlight: !!nearest(r, 'mark,span[style*="background-color"]'),
    };
    for (const b of tools)
      b.setAttribute("aria-pressed", String(!!on[b.dataset.format]));
  };
  area.addEventListener("input", () => {
    sync();
    updateTools();
  });
  for (const ev of ["keyup", "pointerup", "focusout"])
    area.addEventListener(ev, () => {
      remember();
      updateTools();
    });
  area.addEventListener("paste", (e) => {
    e.preventDefault();
    insertPlain(e.clipboardData?.getData("text/plain") || "");
  });
  area.addEventListener("drop", (e) => e.preventDefault());
  area.addEventListener("beforeinput", (e) => {
    if (e.inputType === "insertFromDrop") {
      e.preventDefault();
    } else if (e.inputType === "insertFromPaste" && e.dataTransfer) {
      e.preventDefault();
      insertPlain(e.dataTransfer.getData("text/plain"));
    }
  });
  area.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      remember();
      format("bold");
    }
  });
  tools.forEach((b) => {
    b.setAttribute("aria-pressed", "false");
    b.addEventListener("pointerdown", (e) => {
      remember();
      e.preventDefault();
    });
    b.onclick = () => format(b.dataset.format);
  });
}
