import type { Ctx } from "./ctx";
import { html, join, plural, raw, type Raw } from "./html";
import { icon, type IconName } from "./icons";
import { saveLine } from "./issue";
import type { BulkOutcome } from "./reviews";
import { OUTDATED_TEXT, STATUS_LABEL, STATUS_VERB } from "./reviews";
import { STATUSES, type ReviewStatus } from "./schema";
import { markPill } from "./ui";

// The one review model. Every page that reviews uses these controls and this drawer, on the same store and the same ids.
// Buttons carry words. A verdict shows as a word. A mark whose text has changed shows "Out of date" and is easy to confirm.

const VERDICT_ICON: Record<ReviewStatus, IconName> = { approved: "check", change: "comment-edit", question: "question" };
const off = (ctx: Ctx): Raw => raw(ctx.reviews.online ? "" : "disabled");

function verdictButton(ctx: Ctx, id: string, status: ReviewStatus, what: string): Raw {
  const on = ctx.reviews.status(id) === status;
  return html`<button type="button" class="btn sm v-${status}" data-act="r-verdict" data-id="${id}" data-status="${status}" data-key="${id}|${status}" aria-pressed="${on ? "true" : "false"}" aria-label="${STATUS_VERB[status]}: ${what}" ${off(ctx)}>${icon(VERDICT_ICON[status], 14)}${STATUS_VERB[status]}</button>`;
}

/** The comment button. A dot says a comment exists. */
function commentButton(ctx: Ctx, id: string, what: string): Raw {
  const has = (ctx.reviews.get(id)?.comment ?? "").trim() !== "";
  return html`<button type="button" class="btn sm" data-act="r-comment" data-id="${id}" data-what="${what}" data-key="${id}|comment" aria-label="Comment on ${what}">${icon("comment", 14)}Comment${has ? html`<span class="rv-dot" title="Has a comment"></span>` : ""}</button>`;
}

/** What the mark says now: the verdict word, or the out-of-date notice with its one-click confirm. */
export function verdictLine(ctx: Ctx, id: string): Raw {
  const m = ctx.reviews.get(id);
  if (!m) return html`<span class="rv-none muted">Not reviewed yet</span>`;
  if (!m.outdated) return html`${markPill(ctx.reviews, id)}`;
  return html`<span class="rv-stale-line">${markPill(ctx.reviews, id)}<span class="rv-stale-note">${OUTDATED_TEXT}. You said: ${STATUS_LABEL[m.status]}.</span><button type="button" class="btn sm" data-act="r-confirm" data-id="${id}" data-key="${id}|confirm" ${off(ctx)}>${icon("check", 14)}Still true: ${STATUS_LABEL[m.status]}</button></span>`;
}

/** Full controls for one task group or task: three verdict buttons, a comment button and the verdict word. */
export function reviewActions(ctx: Ctx, id: string, what: string): Raw {
  return html`<div class="rv" data-rv-id="${id}" role="group" aria-label="Review: ${what}">
    <div class="rv-btns">${join(STATUSES.map((s) => verdictButton(ctx, id, s, what)))}${commentButton(ctx, id, what)}</div>
    <div class="rv-state" aria-live="polite">${verdictLine(ctx, id)}</div>
  </div>`;
}

/** The wave's own controls: one main button that approves it and everything inside, and a More menu. */
export function waveActions(ctx: Ctx, id: string, wave: string, what: string, counts: { groups: number; tasks: number }): Raw {
  const approvedAll = ctx.reviews.status(id) === "approved";
  return html`<div class="rv rv-wave" data-rv-id="${id}" role="group" aria-label="Review: ${what}">
    <div class="rv-btns">
      <button type="button" class="btn btn-primary" data-act="r-approve-all" data-wave="${wave}" data-key="${id}|all" title="Marks the wave, its ${plural(counts.groups, "task group")} and its ${plural(counts.tasks, "task")} as approved. You can undo it." ${off(ctx)}>${icon("check", 14)}Approve all in ${wave}</button>
      <details class="dd rv-more"><summary class="btn sm">More${icon("chevron-down", 12)}</summary>
        <div class="dd-menu rv-menu">
          <button type="button" class="dd-item" data-act="r-verdict" data-id="${id}" data-status="approved" aria-pressed="${approvedAll ? "true" : "false"}" ${off(ctx)}>${icon("check", 14)}Approve the wave only</button>
          <button type="button" class="dd-item" data-act="r-verdict" data-id="${id}" data-status="change" aria-pressed="${ctx.reviews.status(id) === "change" ? "true" : "false"}" ${off(ctx)}>${icon("comment-edit", 14)}Ask for change on the wave</button>
          <button type="button" class="dd-item" data-act="r-verdict" data-id="${id}" data-status="question" aria-pressed="${ctx.reviews.status(id) === "question" ? "true" : "false"}" ${off(ctx)}>${icon("question", 14)}Ask a question about the wave</button>
          <button type="button" class="dd-item" data-act="r-comment" data-id="${id}" data-what="${what}">${icon("comment", 14)}Comment on the wave</button>
        </div></details>
    </div>
    <div class="rv-state" aria-live="polite">${verdictLine(ctx, id)}</div>
  </div>`;
}

// ---- the comment drawer: one native dialog in the page shell
function reviewDrawer(ctx: Ctx, id: string, what: string): Raw {
  const cur = ctx.reviews.status(id);
  const text = ctx.reviews.draft(id) ?? ctx.reviews.get(id)?.comment ?? "";
  const btn = (s: ReviewStatus): Raw => html`<button type="button" class="btn v-${s}" data-act="r-verdict" data-id="${id}" data-status="${s}" aria-pressed="${cur === s ? "true" : "false"}" ${off(ctx)}>${STATUS_VERB[s]}</button>`;
  return html`<h3 class="pd-h">${what}</h3>
    <p class="muted sm">Same review as on the issue page. Pick a verdict to save. Typing autosaves.</p>
    ${ctx.reviews.isStale(id) ? html`<p class="rv-stale-note">${OUTDATED_TEXT}.</p>` : ""}
    <div class="pd-verdicts" role="group" aria-label="Review verdict">${join(STATUSES.map(btn))}</div>
    <label class="pd-label" for="pd-comment">What should change, or what is your question?</label>
    <textarea id="pd-comment" class="composer-text pd-comment" rows="6" placeholder="Write it here. Markdown is supported." data-id="${id}" ${off(ctx)}>${text}</textarea>
    <div class="pd-foot"><span class="save-line" id="pd-save" aria-live="polite">${saveLine(ctx, id)}</span>
      <button type="button" class="btn sm" data-act="r-clear" data-id="${id}" ${ctx.reviews.get(id) ? "" : raw("hidden")}>Remove review</button></div>`;
}

const drawer = (): HTMLDialogElement | null => {
  const d = document.getElementById("pdrawer");
  return d instanceof HTMLDialogElement ? d : null;
};

/** Open the drawer with any body (a review, or a task's full text). */
export function openDrawer(title: string, body: Raw, reviewId: string | null): void {
  const d = drawer();
  const t = document.getElementById("pd-title");
  const b = document.getElementById("pd-body");
  if (!d || !t || !b) return;
  t.textContent = title;
  b.innerHTML = body.value;
  if (reviewId) d.dataset["review"] = reviewId;
  else delete d.dataset["review"];
  b.scrollTop = 0;
  if (!d.open) d.showModal();
}

export const DRAWER = html`<dialog id="pdrawer" class="drawer" aria-labelledby="pd-title"><div class="pd-head"><h2 id="pd-title"></h2><button type="button" class="icon-btn" data-act="r-close" aria-label="Close">${icon("x", 16)}</button></div><div class="pd-body" id="pd-body"></div></dialog>`;

let saveTimer: number | undefined;
export function wireDrawer(ctx: Ctx): void {
  const d = drawer();
  d?.addEventListener("click", (e) => {
    if (e.target === d) d.close();
  });
  d?.addEventListener("input", (e) => {
    const ta = e.target;
    if (!(ta instanceof HTMLTextAreaElement) || !ta.classList.contains("pd-comment")) return;
    const id = ta.dataset["id"] ?? "";
    ctx.reviews.setDraft(id, ta.value);
    window.clearTimeout(saveTimer);
    const m = ctx.reviews.get(id);
    if (!m) return;
    const line = document.getElementById("pd-save");
    if (line) line.innerHTML = '<span class="sv">Saving…</span>';
    saveTimer = window.setTimeout(() => ctx.reviews.save(id, m.status, ta.value), 700);
  });
}

/** Save a verdict with the comment typed so far. A change or a question opens the comment box at once. */
export function setVerdict(ctx: Ctx, id: string, status: ReviewStatus, what?: string): void {
  const text = ctx.reviews.draft(id) ?? ctx.reviews.get(id)?.comment ?? "";
  ctx.reviews.setDraft(id, text);
  ctx.reviews.save(id, status, text);
  if (status !== "approved" && ctx.reviews.online) {
    const d = drawer();
    if (d?.open && d.dataset["review"] === id) return;
    openDrawer(`Review: ${what ?? id}`, reviewDrawer(ctx, id, what ?? id), id);
    document.getElementById("pd-comment")?.focus();
  }
}

/** Refresh the open drawer after a mark changed, without touching what is being typed. */
export function patchDrawer(ctx: Ctx, id: string | null): void {
  const d = drawer();
  const open = d?.dataset["review"];
  if (!d || !d.open || !open || (id !== null && id !== open)) return;
  const cur = ctx.reviews.status(open);
  for (const b of d.querySelectorAll<HTMLButtonElement>("[data-act=r-verdict]")) b.setAttribute("aria-pressed", b.dataset["status"] === cur ? "true" : "false");
  const clear = d.querySelector<HTMLElement>("[data-act=r-clear]");
  if (clear) clear.hidden = ctx.reviews.get(open) === null;
  const line = document.getElementById("pd-save");
  if (line) line.innerHTML = saveLine(ctx, open).value;
}

// ---- "Approve all in this wave" and its Undo
interface Done {
  readonly outcome: BulkOutcome;
  readonly text: string;
}
let last: Done | null = null;
const banner = (): HTMLElement | null => document.getElementById("undo");

function showBanner(inner: Raw): void {
  const b = banner();
  if (!b) return;
  b.innerHTML = inner.value;
  b.hidden = false;
}
export function hideBanner(): void {
  last = null;
  const b = banner();
  if (b) {
    b.hidden = true;
    b.innerHTML = "";
  }
}

export interface WaveScope {
  readonly ids: readonly string[];
  readonly groups: number;
  readonly tasks: number;
}

function summaryOf(o: BulkOutcome, wave: string, scope: WaveScope): string {
  const replaced = [o.replacedChange > 0 ? plural(o.replacedChange, "change asked", "changes asked") : "", o.replacedQuestion > 0 ? plural(o.replacedQuestion, "question") : "", o.replacedStale > 0 ? `${o.replacedStale} out of date` : ""].filter(Boolean);
  return `Approved ${wave} and everything in it: the wave, ${plural(scope.groups, "task group")} and ${plural(scope.tasks, "task")}.${o.already > 0 ? ` ${o.already} were already approved.` : ""}${replaced.length > 0 ? ` Replaced ${replaced.join(", ")}.` : ""}`;
}

async function approveAll(ctx: Ctx, wave: string, scope: WaveScope): Promise<void> {
  try {
    const outcome = await ctx.reviews.approveAll(scope.ids);
    last = { outcome, text: summaryOf(outcome, wave, scope) };
    showBanner(html`${icon("check", 16)}<span class="undo-text">${last.text}</span><button type="button" class="btn sm" data-act="r-undo">Undo</button><button type="button" class="icon-btn sm" data-act="r-undo-close" aria-label="Dismiss">${icon("x", 14)}</button>`);
    document.querySelector<HTMLElement>('#undo [data-act="r-undo"]')?.focus();
  } catch (e) {
    last = null;
    showBanner(html`${icon("x", 16)}<span class="undo-text">Nothing was changed: ${e instanceof Error ? e.message : String(e)}</span><button type="button" class="icon-btn sm" data-act="r-undo-close" aria-label="Dismiss">${icon("x", 14)}</button>`);
  }
}

async function undo(ctx: Ctx): Promise<void> {
  const done = last;
  if (!done) return;
  try {
    await ctx.reviews.undo(done.outcome);
    last = null;
    showBanner(html`${icon("check", 16)}<span class="undo-text">Undone. Every mark is back as it was.</span><button type="button" class="icon-btn sm" data-act="r-undo-close" aria-label="Dismiss">${icon("x", 14)}</button>`);
  } catch (e) {
    showBanner(html`${icon("x", 16)}<span class="undo-text">Could not undo: ${e instanceof Error ? e.message : String(e)}</span><button type="button" class="btn sm" data-act="r-undo">Try again</button>`);
  }
}

const isStatus = (v: string | undefined): v is ReviewStatus => STATUSES.some((s) => s === v);

/** Actions with data-act="r-…". `scopeOf` says what "Approve all" marks for a wave. */
export function reviewAction(ctx: Ctx, act: string, el: HTMLElement, scopeOf: (wave: string) => WaveScope | null): void {
  const id = el.dataset["id"] ?? "";
  switch (act) {
    case "r-verdict":
      if (id && isStatus(el.dataset["status"])) {
        el.closest("details")?.removeAttribute("open");
        setVerdict(ctx, id, el.dataset["status"], el.closest<HTMLElement>("[data-rv-id]")?.getAttribute("aria-label")?.replace(/^Review: /, ""));
      }
      return;
    case "r-confirm": {
      const m = ctx.reviews.get(id);
      if (m) ctx.reviews.save(id, m.status, m.comment);
      return;
    }
    case "r-comment":
      openDrawer(`Review: ${el.dataset["what"] ?? id}`, reviewDrawer(ctx, id, el.dataset["what"] ?? id), id);
      document.getElementById("pd-comment")?.focus();
      return;
    case "r-clear":
      ctx.reviews.clear(id);
      return;
    case "r-close":
      drawer()?.close();
      return;
    case "r-approve-all": {
      const wave = el.dataset["wave"] ?? "";
      const scope = scopeOf(wave);
      if (scope && scope.ids.length > 0) void approveAll(ctx, wave, scope);
      return;
    }
    case "r-undo":
      void undo(ctx);
      return;
    case "r-undo-close":
      hideBanner();
      return;
  }
}
