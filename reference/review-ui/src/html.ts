// Auto-escaping HTML templates: every interpolated string is escaped unless wrapped in Raw.
export class Raw {
  constructor(readonly value: string) {}
}

const ENTITIES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
export const raw = (s: string): Raw => new Raw(s);

export type Part = string | number | Raw | null | undefined | false | readonly Part[];

function part(p: Part): string {
  if (p === null || p === undefined || p === false) return "";
  if (typeof p === "string") return esc(p);
  if (typeof p === "number") return String(p);
  if (p instanceof Raw) return p.value;
  return p.map(part).join("");
}

export function html(strings: TemplateStringsArray, ...vals: readonly Part[]): Raw {
  let out = strings[0] ?? "";
  vals.forEach((v, i) => {
    out += part(v) + (strings[i + 1] ?? "");
  });
  return new Raw(out);
}

export const join = (items: readonly Raw[], sep = ""): Raw => new Raw(items.map((r) => r.value).join(sep));
const numbers = new Intl.NumberFormat("en-US");
/** "1,065": one shared formatter, since toLocaleString builds a new one per call. */
export const num = (n: number): string => (n < 1000 && n > -1000 ? String(n) : numbers.format(n));
export const plural = (n: number, one: string, many = `${one}s`): string => `${num(n)} ${n === 1 ? one : many}`;

/** Title with `code` spans, escaped; matched words highlighted. */
export function titleHtml(title: string, words: readonly string[] = []): Raw {
  const mark = (s: string): string => {
    if (words.length === 0) return esc(s);
    const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
    return s
      .split(re)
      .map((seg, n) => (n % 2 === 1 ? `<mark>${esc(seg)}</mark>` : esc(seg)))
      .join("");
  };
  return raw(
    title
      .split("`")
      .map((seg, n) => (n % 2 === 1 ? `<code>${mark(seg)}</code>` : mark(seg)))
      .join(""),
  );
}
