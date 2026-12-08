import { html, type Raw } from "./html";
import { renderMarkdown } from "./md";
import { SectionList, type SectionT } from "./schema";

// An issue's full text loads when a page or drawer shows it, not at boot: the boot data carries no sections.
const cache = new Map<string, readonly SectionT[]>();
const inflight = new Map<string, Promise<readonly SectionT[]>>();
let dataset = "";
export const useDataset = (ds: string): void => {
  dataset = ds;
};

function load(id: string): Promise<readonly SectionT[]> {
  const known = inflight.get(id);
  if (known) return known;
  const p = fetch(`/data/sections.json?ds=${encodeURIComponent(dataset)}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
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

const md = (s: readonly SectionT[]): Raw => renderMarkdown(s.map((x) => `## ${x.heading}\n\n${x.body}`).join("\n\n"));

/** The issue's text as markdown HTML, or a placeholder that fills itself in once the text arrives. */
export function issueText(id: string): Raw {
  const s = cache.get(id);
  if (s) return md(s);
  queueMicrotask(() => {
    load(id).then(
      (list) => {
        for (const e of document.querySelectorAll<HTMLElement>(`[data-text-for="${CSS.escape(id)}"]`)) e.innerHTML = md(list).value;
      },
      (e: unknown) => {
        for (const el of document.querySelectorAll<HTMLElement>(`[data-text-for="${CSS.escape(id)}"]`)) el.innerHTML = html`<p class="sv bad">The text of this issue did not load (${e instanceof Error ? e.message : String(e)}). Reload the page to try again.</p>`.value;
      },
    );
  });
  return html`<p class="muted">Loading the text…</p>`;
}
