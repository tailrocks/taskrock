// A small CSS reader for the tests: the rules of a stylesheet, the @media or @container context each sits in, and the classes its selectors name.
export interface CssRule {
  /** The selector list as written, comments removed. */
  readonly selector: string;
  /** The @-rule prelude around the rule (`@media (max-width: 700px)`), or "" at the top level. */
  readonly context: string;
  /** The declarations as written. */
  readonly body: string;
}

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Every style rule of `css`, with @media / @supports / @container blocks flattened into the `context` of the rules inside. @keyframes and @font-face are skipped. */
export function parseCss(css: string): CssRule[] {
  const text = stripComments(css);
  const rules: CssRule[] = [];
  const walk = (from: number, to: number, context: string): void => {
    let i = from;
    while (i < to) {
      const open = text.indexOf("{", i);
      if (open < 0 || open >= to) return;
      const prelude = text.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < to && depth > 0) {
        const c = text[j];
        if (c === "{") depth++;
        else if (c === "}") depth--;
        j++;
      }
      const inner = text.slice(open + 1, j - 1);
      if (prelude.startsWith("@media") || prelude.startsWith("@supports") || prelude.startsWith("@container")) walk(open + 1, j - 1, context ? `${context} ${prelude}` : prelude);
      else if (!prelude.startsWith("@")) rules.push({ selector: prelude.replace(/\s+/g, " "), context, body: inner.trim() });
      i = j;
    }
  };
  walk(0, text.length, "");
  return rules;
}

/** Class names a selector list mentions (`.a`, `.b-c`), not those in attribute strings. */
export function classesOf(selector: string): string[] {
  const bare = selector.replace(/"[^"]*"|'[^']*'/g, "").replace(/\[[^\]]*\]/g, "");
  return [...bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1] ?? "");
}
