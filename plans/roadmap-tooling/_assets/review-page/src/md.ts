import { Marked } from "marked";
import DOMPurify from "dompurify";
import { Raw } from "./html";

const marked = new Marked({ gfm: true });
const cache = new Map<string, Raw>();

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node instanceof HTMLAnchorElement && node.hasAttribute("href")) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
  if (node instanceof HTMLInputElement) {
    node.setAttribute("disabled", "");
    node.setAttribute("tabindex", "-1");
  }
});

/** GitHub-flavoured markdown to sanitised HTML. Checkboxes stay disabled. */
export function renderMarkdown(src: string): Raw {
  const hit = cache.get(src);
  if (hit) return hit;
  const dirty = marked.parse(src, { async: false });
  const clean = DOMPurify.sanitize(dirty, { USE_PROFILES: { html: true } });
  const tpl = document.createElement("template");
  tpl.innerHTML = clean;
  for (const cb of tpl.content.querySelectorAll("input[type=checkbox]")) {
    cb.setAttribute("aria-label", "Checklist item");
    cb.closest("li")?.classList.add("task-list-item");
    cb.closest("ul,ol")?.classList.add("contains-task-list");
  }
  const out = new Raw(tpl.innerHTML);
  if (cache.size > 400) cache.clear();
  cache.set(src, out);
  return out;
}
