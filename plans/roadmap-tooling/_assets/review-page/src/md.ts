import { Marked } from "marked";
import DOMPurify from "dompurify";
import { Raw } from "./html";

const marked = new Marked({ gfm: true });
/** Plan text is untrusted: no style, form or embedded document may survive, and no id or name that could shadow the page's own. */
const FORBID_TAGS = ["style", "form", "iframe", "object", "embed", "meta", "link", "base"];
const FORBID_ATTR = ["style", "id", "name"];

/** True for an image address that cannot reach another host: relative, same-origin or a data: URL. */
function localImage(src: string): boolean {
  if (/^data:/i.test(src)) return true;
  try {
    return new URL(src, location.href).origin === location.origin;
  } catch {
    return false;
  }
}
const cache = new Map<string, Raw>();

/** The sanitiser hook is set on first use, so importing this module needs no DOM. */
let hooked = false;
const hook = (): void => {
  if (hooked) return;
  hooked = true;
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
};

/** GitHub-flavoured markdown to sanitised HTML. Checkboxes stay disabled. */
export function renderMarkdown(src: string): Raw {
  const hit = cache.get(src);
  if (hit) return hit;
  hook();
  const dirty = marked.parse(src, { async: false });
  const clean = DOMPurify.sanitize(dirty, { USE_PROFILES: { html: true }, FORBID_TAGS, FORBID_ATTR });
  const tpl = document.createElement("template");
  tpl.innerHTML = clean;
  // A remote image is a request to another host that a plan author chose: show its text instead.
  for (const img of tpl.content.querySelectorAll("img")) if (!localImage(img.getAttribute("src") ?? "")) img.replaceWith(document.createTextNode(img.getAttribute("alt") || "[image not shown]"));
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
