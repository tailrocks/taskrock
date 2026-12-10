import { describeHit, hiddenIn, revealHidden, type Hit } from "./hidden";
import { html, Raw } from "./html";
import { renderMarkdown } from "./md";
import { fieldHitsOf } from "./model";
import { SectionList, type SectionT } from "./schema";
import { datasetId } from "./summaries";

// An issue's full text loads when a page or drawer shows it, not at boot: the boot data carries no sections.
const cache = new Map<string, readonly SectionT[]>();
const inflight = new Map<string, Promise<readonly SectionT[]>>();

function load(id: string): Promise<readonly SectionT[]> {
  const known = inflight.get(id);
  if (known) return known;
  const p = fetch(`/data/sections.json?ds=${encodeURIComponent(datasetId())}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
    .then(async (res) => {
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      const s = SectionList.parse(await res.json());
      cache.set(id, s);
      return s;
    })
    .finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

/** True when the issue's text is already here, so a page that shows it can be drawn at its final size. */
export const hasText = (id: string): boolean => cache.has(id);
/** Fetch the issue's text ahead of the page that shows it: the page is then drawn once, with the text in it, and nothing below it moves. */
export const ensureText = (id: string): Promise<void> => (cache.has(id) ? Promise.resolve() : load(id).then(() => undefined));

/** A section longer than this many lines is folded: an owner approves what they read, and a wall of text is approved unread. */
const FOLD_LINES = 40;

/**
 * The converter carries a section of the plan inside a markdown code fence, as transport: a 12,000-character table would otherwise be one
 * tall `pre`. The text inside is the plan's markdown, so it is drawn as markdown, in a closed block under a summary. Only a section named
 * "Embedded from ..." whose whole body is one `markdown` fence counts; anything else is drawn as written. The raw body is what is hashed and
 * scanned: this only changes how the owner reads it.
 */
const EMBEDDED_FENCE = /^(`{3,}|~{3,})(?:markdown|md)[ \t]*\n([\s\S]*)\n\1[ \t]*$/;
const embeddedMarkdown = (x: SectionT): string | null => (x.heading.startsWith("Embedded from ") ? (EMBEDDED_FENCE.exec(x.body.trim())?.[2] ?? null) : null);

function embeddedBlock(x: SectionT, inner: string): string {
  const what = `${x.heading.slice(0, 1).toLowerCase()}${x.heading.slice(1)}`;
  return html`<details class="sec-embedded"><summary>Plan text ${what} (${x.body.length.toLocaleString("en-US")} characters)</summary><div class="sec-embedded-body">${renderMarkdown(inner)}</div></details>`.value;
}

/** What the unwrapped markdown of an embedded section would hide once it is drawn as markdown (the raw body, a code block to the scanner, is scanned as well). */
const embeddedHits = (x: SectionT): Hit[] => {
  const inner = embeddedMarkdown(x);
  // One line down: the opening fence is line 1 of the raw body.
  return inner === null ? [] : hiddenIn("body", inner).filter((h) => h.class !== "invisible-character").map((h) => ({ ...h, line: h.line + 1 }));
};

/** Red badge, the list of what is hidden and where, and the raw text, for an issue that holds something the screen would hide. Nothing when it holds nothing. */
function hiddenNote(id: string, s: readonly SectionT[]): string {
  const where: { at: string; hit: Hit }[] = [
    ...fieldHitsOf(id).map((h) => ({ at: `The ${h.field.replaceAll("_", " ")}`, hit: h })),
    ...s.flatMap((x) => [...hiddenIn("body", x.heading).map((hit) => ({ at: `The heading “${x.heading}”`, hit })), ...[...hiddenIn("body", x.body), ...embeddedHits(x)].map((hit) => ({ at: `The section “${x.heading}”`, hit }))]),
  ];
  if (where.length === 0) return "";
  const list = where.slice(0, 20).map(({ at, hit }) => `<li>${html`${at}: ${describeHit(hit).slice(0, 120)}`.value}</li>`).join("");
  const raw = revealHidden(s.map((x) => `## ${x.heading}\n${x.body}`).join("\n\n"));
  return html`<div class="hidden-note" role="alert"><span class="badge-hidden">Hidden text</span> <span>This issue holds text the screen would not show: ${where.length === 1 ? "1 piece" : `${where.length} pieces`}. A builder agent reads it, so what you approve includes it. It is written out below.</span>
    <ul class="hidden-hits">${new Raw(list)}</ul><details><summary>Show the raw text</summary><pre class="hidden-raw">${raw}</pre></details></div>`.value;
}

const md = (id: string, s: readonly SectionT[]): Raw =>
  new Raw(
    hiddenNote(id, s) + s
      .map((x) => {
        const inner = embeddedMarkdown(x);
        if (inner !== null) return embeddedBlock(x, inner);
        const lines = x.body.split("\n").length;
        const body = renderMarkdown(`## ${x.heading}\n\n${x.body}`).value;
        if (lines <= FOLD_LINES) return body;
        // The heading stays visible; the text opens on a click and says how long it is.
        return `<details class="sec-long"><summary>${renderMarkdown(`## ${x.heading}`).value}<span class="sec-long-n muted">Show the text (${lines} lines)</span></summary>${renderMarkdown(x.body).value}</details>`;
      })
      .join(""),
  );

/** How long a failed load waits before it tries once more by itself. */
const RETRY_MS = 3000;
const targetsOf = (id: string): NodeListOf<HTMLElement> => document.querySelectorAll<HTMLElement>(`[data-text-for="${CSS.escape(id)}"]`);

/** Load the text of `id` into every place that waits for it. A failure says why and offers Try again; the first failure also tries once more after a few seconds. */
function fill(id: string, auto: boolean): void {
  load(id).then(
    (list) => {
      for (const e of targetsOf(id)) e.innerHTML = md(id, list).value;
    },
    (e: unknown) => {
      const reason = e instanceof Error ? e.message : String(e);
      for (const el of targetsOf(id)) {
        el.innerHTML = html`<p class="sv bad" role="alert">The text of this issue did not load (${reason}). <button type="button" class="btn sm">Try again</button></p>`.value;
        // A button of its own, not a data-act: the text containers are inert to the page's click handler.
        el.querySelector("button")?.addEventListener("click", () => {
          for (const t of targetsOf(id)) t.innerHTML = html`<p class="muted">Loading the text…</p>`.value;
          fill(id, false);
        });
      }
      if (auto && targetsOf(id).length > 0) setTimeout(() => (targetsOf(id).length > 0 ? fill(id, false) : undefined), RETRY_MS);
    },
  );
}

/** The issue's text as markdown HTML, or a placeholder that fills itself in once the text arrives. */
export function issueText(id: string): Raw {
  const s = cache.get(id);
  if (s) return md(id, s);
  queueMicrotask(() => fill(id, true));
  return html`<p class="muted">Loading the text…</p>`;
}
