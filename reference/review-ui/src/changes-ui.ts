// "What changed since you approved": for a mark whose issue changed after the owner reviewed it, the text the owner read against the
// text now. The server keeps what the owner read with each mark; the diff is drawn here, on demand, so the review lists stay light.
import type { Ctx } from "./ctx";
import { diffCounts, diffLines, firstChange, withContext, type DiffLine } from "./diff";
import { html, join, plural, raw, type Raw } from "./html";
import { revealHidden } from "./hidden";
import { icon } from "./icons";
import { renderMarkdown } from "./md";
import type { ChangesT, ReplyT } from "./schema";

/** The heading's verb follows what the owner said: "approved", or "reviewed" for a change or a question. */
const sinceWord = (ctx: Ctx, id: string): string => {
  const m = ctx.reviews.get(id);
  const status = m?.kind === "saved" ? m.mark.status : null;
  return status === "approved" ? "approved" : "reviewed it";
};

/** The button that opens the diff of an out-of-date mark, with an empty body the diff is drawn into. Nothing for a mark that is up to date. */
export function changesBlock(ctx: Ctx, id: string, o: { readonly open?: boolean } = {}): Raw {
  const m = ctx.reviews.get(id);
  if (!m || m.kind !== "saved" || !m.mark.outdated) return html``;
  return html`<div class="chg" data-changes-for="${id}" ${o.open ? html`data-auto="1"` : ""}>
    <button type="button" class="btn sm" data-act="r-changes" data-id="${id}" data-key="${id}|changes" aria-expanded="false">${icon("clock", 14)}What changed since you ${sinceWord(ctx, id)}</button>
    <div class="chg-body" role="region" aria-label="What changed since you ${sinceWord(ctx, id)}" aria-live="polite" hidden></div></div>`;
}

/** A changed line's text, with the words that changed in their own element: the words are marked as well as coloured, and the line's own mark stays. */
const lineText = (l: DiffLine): Raw => (l.words ? join(l.words.map((w) => (w.changed ? html`<mark class="chg-w">${w.text}</mark>` : html`${w.text}`))) : html`${l.text === "" ? "\u00a0" : l.text}`);

/** The diff of two texts as lines (`first`: only the one line a list says about it): removed in one colour, added in another, a few unchanged lines around each change. Colour is never the only sign: each line starts with a mark. */
export function diffHtml(c: ChangesT, o: { readonly first?: boolean } = {}): Raw {
  if (o.first) return firstChangeHtml(c);
  if (c.seen === null) {
    return html`<p class="muted">This review did not keep the text you read, so there is nothing to compare with. It was made before the review kept it. The issue now reads:</p><pre class="chg-pre">${revealHidden(c.now)}</pre>`;
  }
  const lines = diffLines(c.seen, c.now);
  const n = diffCounts(lines);
  if (n.added + n.removed === 0) return html`<p class="muted">No visible change in the text. Something the page does not show may have changed; look at the issue again.</p>`;
  const shown = withContext(lines, 2);
  return html`<p class="chg-sum"><strong>${plural(n.removed, "line")} removed</strong>, <strong>${plural(n.added, "line")} added</strong> since you read it.</p>
    <ol class="chg-lines" aria-label="Changed lines">${join(shown.map((l) => {
      if (l.kind === "gap") return html`<li class="chg-gap"><span class="chg-mark" aria-hidden="true">…</span><span class="muted">${plural(l.hidden, "unchanged line")}</span></li>`;
      const word = l.kind === "add" ? "Added" : l.kind === "del" ? "Removed" : "";
      return html`<li class="chg-${l.kind}"><span class="chg-mark" aria-hidden="true">${l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}</span>${word ? html`<span class="visually-hidden">${word}: </span>` : ""}<span class="chg-text">${lineText(l)}</span></li>`;
    }))}</ol>`;
}

const SHOWN = 200;
/** A line for a list: the words as they are, cut once at `SHOWN` characters. */
function shortLine(l: DiffLine): Raw {
  const words = l.words ?? [{ text: l.text, changed: false }];
  let left = SHOWN;
  const out: Raw[] = [];
  for (const w of words) {
    if (left <= 0) break;
    const text = w.text.length > left ? `${w.text.slice(0, left).trimEnd()}…` : w.text;
    left -= w.text.length;
    out.push(w.changed ? html`<mark class="chg-w">${text}</mark>` : html`${text}`);
  }
  return join(out);
}

/** The one line a list says about a change: the first changed line as it reads now (or what was removed), its new words marked. */
function firstChangeHtml(c: ChangesT): Raw {
  if (c.seen === null) return html`The text you read was not kept, so what changed cannot be shown here. Open the issue to read it.`;
  const first = firstChange(diffLines(c.seen, c.now));
  const add = first.find((l) => l.kind === "add");
  const del = first.find((l) => l.kind === "del");
  if (add) return html`<span class="visually-hidden">Added: </span>Now reads: ${shortLine(add)}`;
  if (del) return html`<span class="visually-hidden">Removed: </span>Removed: ${shortLine(del)}`;
  return html`No visible change in the text. Open the issue to look again.`;
}

const seenLines = new Map<string, string>();
const loading = new Set<string>();
/** The line is the same for as long as the mark and the plan are: one per mark version, so a list drawn again never asks the server again. */
const lineKey = (ctx: Ctx, id: string): string => {
  const m = ctx.reviews.get(id);
  return m?.kind === "saved" ? `${ctx.generated}|${id}|${m.mark.updatedAt}|${m.mark.contentHash}` : "";
};

/** The place in a list row where the first changed line goes; it holds the line once it is known. */
export function firstChangeSlot(ctx: Ctx, id: string): Raw {
  return html`<p class="rv-first-change muted sm" data-first-change="${id}">${raw(seenLines.get(lineKey(ctx, id)) ?? "")}</p>`;
}

/** Fetch the first changed line of every empty slot under `root` and draw it there. A failed fetch leaves the slot empty: the row still opens the whole diff. */
export function fillFirstChanges(ctx: Ctx, root: ParentNode): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-first-change]")) {
    const id = el.dataset["firstChange"] ?? "";
    const key = lineKey(ctx, id);
    const m = ctx.reviews.get(id);
    if (key === "" || seenLines.has(key) || loading.has(key) || m?.kind !== "saved") continue;
    const paint = (markup: string): void => {
      seenLines.set(key, markup);
      for (const slot of document.querySelectorAll<HTMLElement>("[data-first-change]")) if (slot.dataset["firstChange"] === id) slot.innerHTML = markup;
    };
    if (!m.mark.hasSeen) {
      paint(firstChangeHtml({ seen: null, now: "" }).value);
      continue;
    }
    loading.add(key);
    void ctx.reviews.changes(id).then((c) => paint(firstChangeHtml(c).value)).catch(() => undefined).finally(() => loading.delete(key));
  }
}

/** Fetch and draw the diff for the block `el` sits in. */
export async function openChanges(ctx: Ctx, el: HTMLElement): Promise<void> {
  const block = el.closest<HTMLElement>("[data-changes-for]");
  const body = block?.querySelector<HTMLElement>(".chg-body");
  const id = block?.dataset["changesFor"];
  if (!block || !body || !id) return;
  const open = body.hidden;
  const btn = block.querySelector<HTMLElement>('[data-act="r-changes"]');
  btn?.setAttribute("aria-expanded", open ? "true" : "false");
  if (!open) {
    body.hidden = true;
    return;
  }
  body.hidden = false;
  body.innerHTML = '<p class="muted loading">Loading what changed…</p>';
  try {
    body.innerHTML = diffHtml(await ctx.reviews.changes(id)).value;
  } catch (e) {
    body.innerHTML = html`<p class="sv bad" role="alert">The change could not be loaded: ${e instanceof Error ? e.message : String(e)} <button type="button" class="btn-link" data-act="r-changes" data-id="${id}">Try again</button></p>`.value;
    body.dataset["failed"] = "1";
  }
}

/** The agent's answer under a question: shown only when the mark carries one. */
export function replyBlock(reply: ReplyT | null | undefined, status: string): Raw {
  if (!reply || status !== "question") return html``;
  const when = new Date(reply.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  return html`<div class="comment-box slim rv-reply${reply.stale ? " is-stale" : ""}" data-reply><div class="comment-head"><span class="rv-reply-by">${icon("chat", 14)}<strong>${reply.stale ? "Agent reply to an earlier wording" : "Agent reply"}</strong></span><span class="muted">${reply.by} · ${when}</span></div><div class="comment-body markdown">${renderMarkdown(reply.text)}</div></div>`;
}

