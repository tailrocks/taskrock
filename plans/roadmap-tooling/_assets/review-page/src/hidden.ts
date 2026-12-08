// Text the owner cannot see but a builder agent reads. The review hashes the raw text, so what an issue says to the agent is what the owner
// approves; a line the screen hides is a line approved unread. This finds such text so the page can show it and say so.
// The rule is the contract `_spec/hidden-text.md` of the taskrock plan, shared with the `taskrock check` rule `hidden-text` (task T-QUALITY).
// Both read one vectors file (test/data/hidden-text-vectors.json), so a changed rule is a changed row in both.

export type HitClass = "invisible-character" | "html-comment" | "link-reference-definition";

export interface Hit {
  readonly class: HitClass;
  /** `U+200B zero-width character`, the opener `<!--`, `<!` or `<?`, or the definition's label with its colon: `[//]:`. */
  readonly what: string;
  /** 1-based; a line break is LF, CRLF or a lone CR. */
  readonly line: number;
}

/** The fields of an issue that the scan reads. Only `body` is Markdown; the others are plain text that every page shows as written. */
const HIDDEN_FIELDS = ["title", "key", "repo", "project", "milestone", "agent", "runtime", "model", "effort", "review_agent", "review_runtime", "review_model", "review_effort"] as const;

/** Any default-ignorable code point, format character or control character, except the layout controls (tab, line feed, carriage return). */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/u;
const INVISIBLE_ALL = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/gu;
const LAYOUT = new Set([0x09, 0x0a, 0x0d]);
/** The comment the tool itself writes when it applies a plan. */
const MARKER = /^<!-- taskrock:[A-Za-z0-9._-]+:[A-Za-z0-9._-]+ -->/;
const DEFINITION = /^ {0,3}(\[[^\]\n]+\]):[ \t]*\S/;
const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

const hex = (cp: number): string => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;

function kindOf(cp: number): string {
  if (cp >= 0xe0000 && cp <= 0xe007f) return "Unicode tag character";
  if ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0x200e || cp === 0x200f || cp === 0x061c) return "bidirectional control";
  if ((cp >= 0x200b && cp <= 0x200d) || cp === 0x2060 || cp === 0xfeff) return "zero-width character";
  return "invisible character";
}

const isInvisible = (ch: string): boolean => !LAYOUT.has(ch.codePointAt(0) ?? 0) && INVISIBLE.test(ch);

function firstInvisible(text: string): Hit | null {
  if (!INVISIBLE.test(text)) return null;
  let line = 1;
  const chars = [...text];
  for (const [i, ch] of chars.entries()) {
    if (ch === "\n" || (ch === "\r" && chars[i + 1] !== "\n")) line++;
    if (!isInvisible(ch)) continue;
    const cp = ch.codePointAt(0) ?? 0;
    return { class: "invisible-character", what: `${hex(cp)} ${kindOf(cp)}`, line };
  }
  return null;
}

/** A block is a run of lines that are neither blank nor inside a fenced block: a code span cannot cross its ends. */
interface Block {
  readonly first: number;
  readonly lines: string[];
}

/** Splits Markdown into blocks, and reports the first link reference definition outside fenced blocks. */
function blocksOf(body: string): { blocks: Block[]; definition: Hit | null } {
  const out: Block[] = [];
  let definition: Hit | null = null;
  let cur: Block | null = null;
  let fence: { ch: string; len: number } | null = null;
  const flush = (): void => {
    if (cur) out.push(cur);
    cur = null;
  };
  for (const [idx, raw] of body.split(/\r\n|\n|\r/).entries()) {
    const line = idx + 1;
    if (fence) {
      if (new RegExp(`^ {0,3}${fence.ch}{${fence.len},}[ \\t]*$`).test(raw)) fence = null;
      continue;
    }
    const open = OPEN_FENCE.exec(raw);
    const mark = open?.[1] ?? "";
    if (open && !(mark.startsWith("`") && (open[2] ?? "").includes("`"))) {
      flush();
      fence = { ch: mark.slice(0, 1), len: mark.length };
      continue;
    }
    if (raw.trim() === "") {
      flush();
      continue;
    }
    const def = DEFINITION.exec(raw);
    if (def && !definition) definition = { class: "link-reference-definition", what: `${def[1]}:`, line };
    cur ??= { first: line, lines: [] };
    cur.lines.push(raw);
  }
  flush();
  return { blocks: out, definition };
}

/** The first `<!--`, `<!` or `<?` of a block that is outside an inline code span, not backslash-escaped and not the apply marker. */
function firstComment(block: Block): Hit | null {
  const text = block.lines.join("\n");
  const lineAt = (at: number): number => block.first + (text.slice(0, at).match(/\n/g)?.length ?? 0);
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length && /[!-/:-@[-`{-~]/.test(text[i + 1] ?? "")) {
      i += 2;
      continue;
    }
    if (c === "`") {
      // A run of N backticks opens a span that closes at the next run of exactly N; with none, the backticks are text.
      let n = 0;
      while (text[i + n] === "`") n++;
      let j = i + n;
      let closed = -1;
      while (j < text.length) {
        if (text[j] !== "`") {
          j++;
          continue;
        }
        let m = 0;
        while (text[j + m] === "`") m++;
        if (m === n) {
          closed = j + m;
          break;
        }
        j += m;
      }
      i = closed === -1 ? i + n : closed;
      continue;
    }
    if (c === "<") {
      if (text.startsWith("<!--", i)) {
        if (!MARKER.test(text.slice(i))) return { class: "html-comment", what: "<!--", line: lineAt(i) };
        i += 4;
        continue;
      }
      if (text.startsWith("<!", i)) return { class: "html-comment", what: "<!", line: lineAt(i) };
      if (text.startsWith("<?", i)) return { class: "html-comment", what: "<?", line: lineAt(i) };
    }
    i++;
  }
  return null;
}

/**
 * What `text` of `field` holds that the screen would hide: at most one hit per class, the first, in the order invisible-character, html-comment,
 * link-reference-definition. Only the field `body` is Markdown, so only it can hold the second and third class.
 */
export function hiddenIn(field: string, text: string): Hit[] {
  const hits: Hit[] = [];
  const invisible = firstInvisible(text);
  if (invisible) hits.push(invisible);
  if (field !== "body") return hits;
  const { blocks, definition } = blocksOf(text);
  const comments = blocks.map(firstComment).filter((h): h is Hit => h !== null);
  const comment = comments.reduce<Hit | null>((a, b) => (a && a.line <= b.line ? a : b), null);
  if (comment) hits.push(comment);
  if (definition) hits.push(definition);
  return hits;
}

/** A hit in one field of an issue. */
export interface FieldHit extends Hit {
  readonly field: string;
}

/** What the plain-text fields of an issue (`record`: the issue as the plan holds it) hold that the screen would hide, in the order of HIDDEN_FIELDS. */
export function hiddenInFields(record: object): FieldHit[] {
  const out: FieldHit[] = [];
  for (const field of HIDDEN_FIELDS) {
    const value: unknown = Reflect.get(record, field);
    if (typeof value === "string") for (const h of hiddenIn(field, value)) out.push({ ...h, field });
  }
  return out;
}

/** A hit in words, for a list under the red badge. */
export function describeHit(h: Hit): string {
  const where = h.line > 1 ? `, line ${h.line}` : "";
  if (h.class === "html-comment") return `HTML comment or declaration ${h.what}${where}`;
  if (h.class === "link-reference-definition") return `Link definition ${h.what}${where}`;
  return `${h.what}${where}`;
}

/**
 * The text with every invisible character written out as its code point where it stands, so the owner reads what the agent reads. A comment is
 * not rewritten here: the renderer draws raw HTML as the text it is.
 */
export function revealHidden(text: string): string {
  return text.replace(INVISIBLE_ALL, (ch) => (LAYOUT.has(ch.codePointAt(0) ?? 0) ? ch : `‹${hex(ch.codePointAt(0) ?? 0)}›`));
}
