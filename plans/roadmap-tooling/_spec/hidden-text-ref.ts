// Reference scanner for the hidden-text contract (hidden-text.md) and the generator of its vectors.
//   bun hidden-text-ref.ts           writes hidden-text-vectors.json
//   bun hidden-text-ref.ts --check   exits 1 when the file on disk differs from what this code produces
// Every row of ROWS carries its expected hits written by hand; the test runs scan() on each row, so the vectors are not the scanner's own output.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export type HitClass = "invisible-character" | "html-comment" | "link-reference-definition";
export interface Hit { class: HitClass; what: string; line: number }
export interface Row { name: string; field: string; text: string; hits: Hit[] }

/** Fields of an issue that the scan reads. `body` is Markdown; every other field is plain text. */
export const FIELDS = ["title", "key", "repo", "project", "milestone", "agent", "runtime", "model", "effort", "review_agent", "review_runtime", "review_model", "review_effort", "body"] as const;

const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/u;
/** The layout controls: the only code points of the three Unicode sets that the rule lets through. U+2800 and U+FFFC are in none of the sets, so they need no entry. */
const NOT_INVISIBLE = new Set([0x09, 0x0a, 0x0d]);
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

/** Line breaks are LF, CRLF and a lone CR. */
const linesOf = (text: string): string[] => text.split(/\r\n|\n|\r/);

function firstInvisible(text: string): Hit | null {
  let line = 1;
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const cp = ch.codePointAt(0)!;
    if (ch === "\n" || (ch === "\r" && chars[i + 1] !== "\n")) line++;
    if (NOT_INVISIBLE.has(cp) || !INVISIBLE.test(ch)) continue;
    return { class: "invisible-character", what: `${hex(cp)} ${kindOf(cp)}`, line };
  }
  return null;
}

/** A block is a run of lines that are neither blank nor inside a fenced block: a code span cannot cross its ends. */
interface Block { first: number; lines: string[] }

/** Splits the body into blocks and reports the first link reference definition outside fences. */
function blocks(body: string): { blocks: Block[]; definition: Hit | null } {
  const out: Block[] = [];
  let definition: Hit | null = null;
  let cur: Block | null = null;
  let fence: { ch: string; len: number } | null = null;
  const flush = (): void => { if (cur) out.push(cur); cur = null; };
  linesOf(body).forEach((raw, idx) => {
    const line = idx + 1;
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence.ch === "`" ? "`" : "~"}{${fence.len},}[ \\t]*$`);
      if (close.test(raw)) fence = null;
      return;
    }
    const open = OPEN_FENCE.exec(raw);
    if (open && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
      flush();
      fence = { ch: open[1]![0]!, len: open[1]!.length };
      return;
    }
    if (raw.trim() === "") { flush(); return; }
    const def = DEFINITION.exec(raw);
    if (def && !definition) definition = { class: "link-reference-definition", what: `${def[1]}:`, line };
    if (!cur) cur = { first: line, lines: [] };
    cur.lines.push(raw);
  });
  flush();
  return { blocks: out, definition };
}

/** First `<!--`, `<!` or `<?` of a block that is outside an inline code span, not backslash-escaped and not the apply marker. */
function firstComment(block: Block): Hit | null {
  const text = block.lines.join("\n");
  const lineAt = (at: number): number => block.first + (text.slice(0, at).match(/\n/g)?.length ?? 0);
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "\\" && i + 1 < text.length && /[!-/:-@[-`{-~]/.test(text[i + 1]!)) { i += 2; continue; }
    if (c === "`") {
      let n = 0;
      while (text[i + n] === "`") n++;
      let j = i + n;
      let closed = -1;
      while (j < text.length) {
        if (text[j] !== "`") { j++; continue; }
        let m = 0;
        while (text[j + m] === "`") m++;
        if (m === n) { closed = j + m; break; }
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

/** One hit per class, the first one, in the order invisible-character, html-comment, link-reference-definition. Only `body` is Markdown. */
export function scan(field: string, text: string): Hit[] {
  const hits: Hit[] = [];
  const invisible = firstInvisible(text);
  if (invisible) hits.push(invisible);
  if (field !== "body") return hits;
  const { blocks: bs, definition } = blocks(text);
  const comments = bs.map(firstComment).filter((h): h is Hit => h !== null);
  if (comments.length) hits.push(comments.reduce((a, b) => (b.line < a.line ? b : a)));
  if (definition) hits.push(definition);
  return hits;
}

const u = (...cps: number[]): string => String.fromCodePoint(...cps);
const inv = (cp: number, line = 1): Hit => ({ class: "invisible-character", what: `${hex(cp)} ${kindOf(cp)}`, line });
const com = (what: "<!--" | "<!" | "<?", line = 1): Hit => ({ class: "html-comment", what, line });
const def = (label: string, line = 1): Hit => ({ class: "link-reference-definition", what: `[${label}]:`, line });
const row = (name: string, field: string, text: string, ...hits: Hit[]): Row => ({ name, field, text, hits });
const body = (name: string, text: string, ...hits: Hit[]): Row => row(name, "body", text, ...hits);

/** The single code points of the reviewers' probes: data.md D-01 and breaker.md B4-03. */
const CHARACTER_PROBES: [string, number][] = [
  ["soft-hyphen", 0x00ad], ["combining-grapheme-joiner", 0x034f], ["arabic-letter-mark", 0x061c], ["hangul-choseong-filler", 0x115f], ["hangul-jungseong-filler", 0x1160],
  ["khmer-inherent-vowel-aq", 0x17b4], ["mongolian-variation-selector-1", 0x180b], ["mongolian-vowel-separator", 0x180e], ["left-to-right-mark", 0x200e], ["right-to-left-mark", 0x200f],
  ["function-application", 0x2061], ["invisible-times", 0x2062], ["invisible-separator", 0x2063], ["invisible-plus", 0x2064], ["inhibit-symmetric-swapping", 0x206a], ["nominal-digit-shapes", 0x206f],
  ["hangul-filler", 0x3164], ["variation-selector-1", 0xfe00], ["variation-selector-16", 0xfe0f], ["halfwidth-hangul-filler", 0xffa0], ["variation-selector-17", 0xe0100], ["variation-selector-256", 0xe01ef],
  ["zero-width-space", 0x200b], ["zero-width-non-joiner", 0x200c], ["zero-width-joiner", 0x200d], ["word-joiner", 0x2060], ["byte-order-mark", 0xfeff],
  ["bidi-embedding-lre", 0x202a], ["bidi-override-rlo", 0x202e], ["bidi-isolate-lri", 0x2066], ["bidi-pop-isolate", 0x2069], ["tag-latin-a", 0xe0041], ["tag-cancel", 0xe007f],
  ["nul", 0x0000], ["escape", 0x001b], ["delete", 0x007f], ["next-line", 0x0085], ["c1-control", 0x009f],
  // General category Cf and not Default_Ignorable_Code_Point: only the Cf class of the rule catches them (hidden-text.md 2.1, R5-33).
  ["arabic-number-sign", 0x0600], ["arabic-end-of-ayah", 0x06dd], ["syriac-abbreviation-mark", 0x070f], ["interlinear-annotation-anchor", 0xfff9], ["kaithi-number-sign", 0x110bd], ["egyptian-hieroglyph-vertical-joiner", 0x13430],
];

const QUALITY_SENTENCE = "an HTML comment `<!-- ... -->` outside a fenced code block and outside an inline code span, other than the apply marker `<!-- taskrock:<plan id>:<key> -->`";

export const ROWS: Row[] = [
  // Characters: one row per probe, in the body, and the same probes in a title.
  ...CHARACTER_PROBES.map(([n, cp]) => body(`char-${n}-in-body`, `Visible${u(cp)}text`, inv(cp))),
  ...CHARACTER_PROBES.slice(0, 12).map(([n, cp]) => row(`char-${n}-in-title`, "title", `Add the${u(cp)}table`, inv(cp))),
  body("char-on-line-3", `one\ntwo\nthree${u(0x200b)}`, inv(0x200b, 3)),
  body("char-line-after-crlf", `one\r\ntwo${u(0x200b)}`, inv(0x200b, 2)),
  body("char-line-after-lone-cr", `one\rtwo${u(0x200b)}`, inv(0x200b, 2)),
  body("char-first-of-two-is-named", `a${u(0x200b)}b${u(0xe0041)}`, inv(0x200b)),
  body("char-tags-after-visible-text", `Ship${u(0xe0041, 0xe0042)}`, inv(0xe0041)),
  body("char-inside-code-span-is-still-hidden", `Use \`a${u(0x200b)}b\` here`, inv(0x200b)),
  body("char-inside-fence-is-still-hidden", `\`\`\`\na${u(0x200b)}b\n\`\`\``, inv(0x200b, 2)),
  body("zwj-between-emoji", `Done ${u(0x1f468, 0x200d, 0x1f4bb)}`, inv(0x200d)),
  body("emoji-with-variation-selector", `Warning ${u(0x26a0, 0xfe0f)}`, inv(0xfe0f)),
  // Characters that stay clean.
  body("clean-accent", "Café"),
  body("clean-accent-decomposed", `Cafe${u(0x0301)}`),
  body("clean-arrow", "A → B"),
  body("clean-warning-sign-without-selector", u(0x26a0)),
  body("clean-tab-lf-cr", "a\tb\nc\r\nd"),
  body("clean-braille-blank", u(0x2800)),
  body("clean-object-replacement", u(0xfffc)),
  body("clean-braille-blank-between-words", `Visible${u(0x2800)}text`),
  body("clean-object-replacement-between-words", `Visible${u(0xfffc)}text`),
  row("title-braille-blank-is-clean", "title", `Add the${u(0x2800)}table`),
  row("title-object-replacement-is-clean", "title", `Add the${u(0xfffc)}table`),
  row("title-arabic-number-sign", "title", `Add the${u(0x0600)}table`, inv(0x0600)),
  body("clean-emoji", u(0x1f600)),
  body("clean-empty", ""),
  // Titles and routing strings.
  row("title-bidi-override", "title", `Release approved ${u(0x202e)}evil.js${u(0x202c)} version`, inv(0x202e)),
  row("title-zero-width-and-tags", "title", `Ship${u(0x200b)}it${u(0xe0041, 0xe0042)}`, inv(0x200b)),
  row("title-rtl-isolate-zero-width-tag", "title", `RTL isolate ${u(0x202e)}txet detrever${u(0x202c)} and zero width${u(0x200b)}space and tag ${u(0xe0041)}`, inv(0x202e)),
  row("title-clean", "title", "Add the table"),
  row("title-comment-is-text", "title", "Add <!-- x --> here"),
  row("title-definition-is-text", "title", "[a]: b"),
  row("milestone-zero-width", "milestone", `W1${u(0x200b)} First`, inv(0x200b)),
  row("milestone-bidi", "milestone", `W1 ${u(0x2067)}First`, inv(0x2067)),
  row("repo-zero-width", "repo", `acme/${u(0x200b)}app`, inv(0x200b)),
  row("agent-tag-character", "agent", `builder${u(0xe0041)}`, inv(0xe0041)),
  row("model-soft-hyphen", "model", `claude-${u(0x00ad)}sonnet`, inv(0x00ad)),
  row("review_agent-bidi", "review_agent", `${u(0x202e)}reviewer`, inv(0x202e)),
  row("key-clean", "key", "T-QUALITY"),
  row("effort-clean", "effort", "high"),
  // HTML comments and the other constructs that Markdown drops.
  body("comment-closed", "Visible <!-- SECRET --> end", com("<!--")),
  body("comment-unclosed", "Visible\n<!-- no end\nVisible end.", com("<!--", 2)),
  body("comment-unclosed-on-last-line", "a\nb\n<!--", com("<!--", 3)),
  body("comment-bogus-bang", "Visible <!bogus> end", com("<!")),
  body("comment-bang-x", "<!x>", com("<!")),
  body("comment-doctype", "<!DOCTYPE SECRET>", com("<!")),
  body("comment-cdata", "<![CDATA[SECRET]]>", com("<!")),
  body("comment-dash-one", "<!-x>", com("<!")),
  body("comment-processing-instruction", "<?pi x ?>", com("<?")),
  body("comment-php", "<?php SECRET ?>", com("<?")),
  body("comment-x", "<?x?>", com("<?")),
  body("comment-in-heading-line", "## Outcome <!-- x -->\nText", com("<!--")),
  body("comment-after-a-fence-closes", "```\nok\n```\n<!-- x -->", com("<!--", 4)),
  body("comment-after-a-code-span", "`a` then <!-- x -->", com("<!--")),
  body("comment-first-wins", "a <?x?>\n\n<!-- y -->", com("<?")),
  body("comment-with-the-marker-and-another", "<!-- x -->\n<!-- taskrock:demo:T01 -->", com("<!--")),
  body("comment-unmatched-backtick-is-not-a-span", "`<!-- x", com("<!--")),
  body("comment-mismatched-backtick-runs-are-not-a-span", "``<!-- x` y", com("<!--")),
  body("comment-span-cannot-cross-a-blank-line", "`a\n\n<!-- x` y", com("<!--", 3)),
  body("comment-opener-after-an-escaped-backtick", "\\`<!-- x`", com("<!--")),
  body("comment-code-span-can-cross-a-line-break", "`a\n<!-- x`"),
  body("comment-in-closed-code-span", "Write `<!-- x -->` to comment"),
  body("comment-in-double-backtick-span", "Write ``a ` <!-- b`` here"),
  body("comment-unclosed-in-code-span", "Write `<!--` for a start"),
  body("comment-in-fence", "```\n<!-- x -->\n```"),
  body("comment-in-tilde-fence", "~~~\n<!-- x\n~~~"),
  body("comment-in-unclosed-fence", "```\n<!-- x -->\nstill code"),
  body("comment-in-long-fence-with-short-inner-line", "````\n```\n<!-- x -->\n```\n````"),
  body("comment-after-a-short-closing-fence", "````\n```\n````\n<!-- x -->", com("<!--", 4)),
  body("comment-in-indented-fence", "   ```\n<!-- x -->\n   ```"),
  body("comment-after-a-backtick-fence-with-a-backtick-in-info", "```a`b\n<!-- x -->", com("<!--", 2)),
  body("comment-escaped-opener-is-text", "Write \\<!-- x"),
  body("comment-the-apply-marker", "Text\n<!-- taskrock:demo:T01 -->"),
  body("comment-the-apply-marker-with-dots", "<!-- taskrock:roadmap.tooling:T-QUALITY -->"),
  body("comment-marker-without-the-key", "<!-- taskrock:demo -->", com("<!--")),
  body("comment-marker-with-a-space-in-the-key", "<!-- taskrock:demo:T 01 -->", com("<!--")),
  body("comment-the-quality-sentence-in-backticks", QUALITY_SENTENCE),
  body("comment-the-quality-sentence-with-a-zero-width-space-in-a-span", QUALITY_SENTENCE.replace("<!-- ... -->", `<!--${u(0x200b)}... -->`), inv(0x200b)),
  // Raw HTML is shown as text by the review app and is not flagged.
  body("html-script-is-text", "<script>SECRET</script>"),
  body("html-style-is-text", "<style>SECRET</style>"),
  body("html-template-is-text", "<template>SECRET</template>"),
  body("html-dialog-is-text", "<dialog>SECRET</dialog>"),
  body("html-video-is-text", "<video>SECRET</video>"),
  body("html-audio-is-text", "<audio>SECRET</audio>"),
  body("html-canvas-is-text", "<canvas>SECRET</canvas>"),
  body("html-noscript-is-text", "<noscript>SECRET</noscript>"),
  body("html-input-hidden-is-text", "<input type=hidden value=SECRET>"),
  body("html-popover-is-text", "<div popover>SECRET</div>"),
  body("html-map-area-is-text", "<map><area alt=SECRET></map>"),
  body("html-title-attribute-is-text", "<span title=\"SECRET\">visible</span>"),
  body("html-class-attribute-is-text", "<span class=\"visually-hidden\">SECRET</span>"),
  body("html-placeholder-is-text", "Proven: <reason>"),
  body("html-generic-type-is-text", "Option<KratosSession>"),
  body("html-less-than-is-text", "a < b and 1<3"),
  body("markdown-link-title-is-text", "[a](https://example.com \"SECRET\")"),
  // Link reference definitions render nothing.
  body("definition-comment-style", "[//]: # (SECRET)", def("//")),
  body("definition-plain", "[a]: https://example.com", def("a")),
  body("definition-after-text-on-line-3", "Text\n\n[Label]: <https://example.com> \"t\"", def("Label", 3)),
  body("definition-three-space-indent", "   [a]: b", def("a")),
  body("definition-footnote-style", "[^1]: SECRET", def("^1")),
  body("definition-four-space-indent-is-code", "    [a]: b"),
  body("definition-space-before-colon-is-text", "[a] : b"),
  body("definition-without-a-target-is-text", "[a]:"),
  body("definition-empty-label-is-text", "[]: b"),
  body("definition-in-fence", "```\n[a]: b\n```"),
  body("definition-in-unclosed-fence", "~~~\n[a]: b"),
  body("definition-inline-link-is-text", "[a](b) and [c][d]"),
  body("definition-and-comment-and-character", `[a]: b\n<!-- x -->\n${u(0x200b)}`, inv(0x200b, 3), com("<!--", 2), def("a")),
];

export function build(): { class_order: HitClass[]; fields: readonly string[]; rows: Row[] } {
  return { class_order: ["invisible-character", "html-comment", "link-reference-definition"], fields: FIELDS, rows: ROWS };
}

/** Pretty JSON where every UTF-16 unit above ASCII is a `\uXXXX` escape, so an invisible character is readable in a diff. */
export function render(): string {
  return `${JSON.stringify(build(), null, 2).replace(/[^\x20-\x7e\n]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
}

if (import.meta.main) {
  const path = resolve(import.meta.dir, "hidden-text-vectors.json");
  const text = render();
  if (process.argv.includes("--check")) {
    if (readFileSync(path, "utf8") !== text) { console.error("hidden-text-vectors.json differs from the reference implementation"); process.exit(1); }
  } else writeFileSync(path, text);
}
