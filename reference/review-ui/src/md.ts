import { Marked, Renderer, Tokenizer, type Tokens } from "marked";
import DOMPurify from "dompurify";
import { revealHidden } from "./hidden";
import { esc, Raw } from "./html";

/**
 * Plan text is untrusted. Raw HTML in it is never HTML: it is drawn as the text it is, so the owner reads `<reason>` and `<script>` as written and
 * nothing the author types becomes an element. The page is also lossless: what the builder agent reads from the markdown source is on the
 * screen. Markdown keeps four things for the machine and drops them from the screen, so each is written out here: a table cell past the
 * header, the words after a code fence's language, a link's destination, and an image's source and alt text. A link or image title is
 * written after the element, so it is read too.
 */
const withTitle = (base: string, title: string | null | undefined): string => (title ? `${base} (${esc(title)})` : base);

/** The cells of one table row, split on pipes that are not escaped. Unlike the parser's own split, it never cuts a row to the header's width. */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  const s = line.trim().replace(/^\|/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i] ?? "";
    if (c === "\\" && s[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (c === "|") {
      cells.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  if (cell.trim()) cells.push(cell.trim());
  return cells;
}

/** The parser cuts every row to the header's width. A longer row is the owner's to read, so the table grows to the widest row, header included. */
function widenTable(this: Tokenizer, src: string): Tokens.Table | undefined {
  const table = Tokenizer.prototype.table.call(this, src);
  if (!table) return table;
  const rows = table.raw.replace(/\n+$/, "").split("\n").slice(2).filter((l) => l.trim()).map(splitRow);
  const width = Math.max(table.header.length, ...rows.map((r) => r.length));
  if (width === table.header.length) return table;
  while (table.align.length < width) table.align.push(null);
  while (table.header.length < width) table.header.push({ text: "", tokens: [], header: true, align: null });
  table.rows = rows.map((r) => Array.from({ length: width }, (_, i) => ({ text: r[i] ?? "", tokens: this.lexer.inline(r[i] ?? ""), header: false, align: table.align[i] ?? null })));
  return table;
}

/** Everything after a code fence's backticks or tildes: the language and whatever else the author wrote there. */
const fenceInfo = (raw: string): string => /^ {0,3}(?:`{3,}|~{3,})[ \t]*([^\n]*)/.exec(raw)?.[1]?.trim() ?? "";
/** A link whose visible text already is its destination needs no second copy of it. */
const showsItsDestination = (t: Tokens.Link): boolean => t.text.trim() === t.href || `mailto:${t.text.trim()}` === t.href;
const marked = new Marked({
  gfm: true,
  tokenizer: { table: widenTable },
  renderer: {
    def: ({ raw }: Tokens.Def) => `<pre>${esc(raw.trimEnd())}</pre>\n`,
    html: ({ text, block }: Tokens.HTML | Tokens.Tag) => (block ? `<p>${esc(text.trim())}</p>\n` : esc(text)),
    code(this: Renderer, t: Tokens.Code) {
      const info = t.codeBlockStyle === "indented" ? "" : fenceInfo(t.raw);
      const body = Renderer.prototype.code.call(this, t);
      return info ? `<p><strong>Code block:</strong> <code>${esc(info)}</code></p>\n${body}` : body;
    },
    link(this: Renderer, t: Tokens.Link) {
      const anchor = Renderer.prototype.link.call(this, { ...t, title: null });
      return withTitle(showsItsDestination(t) ? anchor : `${anchor} (${esc(t.href)})`, t.title);
    },
    image(this: Renderer, t: Tokens.Image) {
      return withTitle(`${Renderer.prototype.image.call(this, { ...t, title: null })}${esc(`[image: ${t.text}, ${t.href}]`)}`, t.title);
    },
  },
});
/**
 * The only markup that survives, by allowlist: what markdown itself writes. `class`, `id`, `style`, `title`, `srcset`, `data-*` and `aria-*` cannot
 * survive by construction, so the next attribute an author tries needs no new entry. The page adds its own classes after sanitising.
 */
const SANITISE = {
  ALLOWED_TAGS: ["a", "p", "br", "hr", "strong", "em", "del", "code", "pre", "blockquote", "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tr", "th", "td", "img", "input"],
  ALLOWED_ATTR: ["href", "src", "alt", "type", "checked", "disabled"],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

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

/** Anything markdown would turn into more than text: emphasis, code, headings, lists, quotes, tables, links, html, escapes. */
const MARKDOWN = /[`*_#\[\]<>|~\\]|^\s*(?:[-+]|\d+[.)])\s|https?:\/\/|www\.|&\w+;/m;

/**
 * An owner's comment: most are plain words, which need neither the markdown parser nor the sanitiser (about 0.5 ms each on a slow phone, for
 * every open question on the Review page). Plain text is escaped and kept in paragraphs; text with any markdown goes through renderMarkdown.
 */
export function renderComment(src: string): Raw {
  if (MARKDOWN.test(src)) return renderMarkdown(src);
  return new Raw(src.trim().split(/\n\s*\n/).map((p) => `<p>${esc(p)}</p>`).join("\n"));
}

/** GitHub-flavoured markdown to sanitised HTML. Checkboxes stay disabled. */
export function renderMarkdown(src: string): Raw {
  const hit = cache.get(src);
  if (hit) return hit;
  hook();
  // Invisible characters are written out as code points first, and raw HTML (a comment included) is drawn as text by the renderer: the owner sees what the agent reads.
  let dirty: string;
  try {
    dirty = marked.parse(revealHidden(src), { async: false });
  } catch {
    // Text nested too deeply for the parser (thousands of quote levels) is shown as written, and the page says why.
    dirty = `<p>This text could not be drawn as formatted text because it is nested too deeply. It is shown as written.</p><pre>${esc(src)}</pre>`;
  }
  const clean = DOMPurify.sanitize(dirty, SANITISE);
  const tpl = document.createElement("template");
  tpl.innerHTML = clean;
  // A remote image is a request to another host that a plan author chose: it is not loaded, and the text written after it says what it was.
  for (const img of tpl.content.querySelectorAll("img")) if (!localImage(img.getAttribute("src") ?? "")) img.remove();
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
