import type { Ctx } from "./ctx";
import { html, join, plural, raw, type Raw, num } from "./html";
import { icon, type IconName } from "./icons";
import { renderMarkdown } from "./md";
import { advanced } from "./mode";
import type { BulkOutcome } from "./reviews";
import { OUTDATED_TEXT, STATUS_LABEL, STATUS_VERB } from "./reviews";
import { isStatus, STATUSES, type ReviewStatus } from "./schema";
import { markPill } from "./ui";

// The one review component. Every place that reviews (issue pages, part pages, the map, the task card, the drawer)
// renders these controls on the same store and the same ids, and every change is patched in place by `patchReview`.
// Buttons carry words. A verdict shows as a word. A mark whose content changed shows "Out of date" and is easy to confirm.

const VERDICT_ICON: Record<ReviewStatus, IconName> = { approved: "check", change: "comment-edit", question: "question" };
const off = (ctx: Ctx): Raw => raw(ctx.reviews.online ? "" : "disabled");

function verdictButton(ctx: Ctx, id: string, s: ReviewStatus, what: string, cls: string): Raw {
  return html`<button type="button" class="btn ${cls} v-${s}" data-act="r-verdict" data-id="${id}" data-status="${s}" data-what="${what}" data-key="${id}|${s}" aria-pressed="${ctx.reviews.status(id) === s ? "true" : "false"}" aria-label="${STATUS_VERB[s]}: ${what}" ${off(ctx)}>${icon(VERDICT_ICON[s], 14)}${STATUS_VERB[s]}</button>`;
}

/** What the mark says now, in words. Never claims "not reviewed" when the marks could not be loaded. */
export function verdictLine(ctx: Ctx, id: string): Raw {
  const r = ctx.reviews;
  if (r.load.kind === "failed") return html`<span class="sv bad">Your earlier verdicts could not be loaded.</span>`;
  if (r.load.kind === "loading") return html`<span class="muted">Loading your verdict…</span>`;
  const s = r.saveState(id);
  const m = r.get(id);
  if (s.state === "failed") return html`<span class="sv bad" role="alert">${m ? `Not saved: ${STATUS_LABEL[m.status]}` : "Not removed"}. ${s.error}.</span><button type="button" class="btn sm" data-act="r-retry" data-id="${id}" data-key="${id}|retry">Retry</button>`;
  if (r.unsavedDraft(id) && (!m || !m.outdated)) return html`<span class="sv warn">Not saved yet. Choose Approve, Ask for change or Ask a question to save this comment.</span>`;
  if (!m) return html`<span class="rv-none muted">Not reviewed yet</span>`;
  if (!m.outdated) return markPill(r, id);
  return html`<span class="rv-stale-line"><span class="rv-stale-note">${OUTDATED_TEXT}. You said: ${STATUS_LABEL[m.status]}.</span><button type="button" class="btn sm" data-act="r-confirm" data-id="${id}" data-key="${id}|confirm" ${off(ctx)}>${icon("check", 14)}Still true: ${STATUS_LABEL[m.status]}</button></span>`;
}

/** Saving, Saved, or why not. */
function saveLine(ctx: Ctx, id: string): Raw {
  const r = ctx.reviews;
  if (r.load.kind === "failed") return html`<span class="sv bad">Your reviews could not be loaded, so nothing can be saved right now.</span>`;
  const s = r.saveState(id);
  switch (s.state) {
    case "typing":
    case "queued":
    case "saving":
      return html`<span class="sv">Saving…</span>`;
    case "saved":
      return html`<span class="sv ok">${icon("check", 12)}Saved</span>`;
    case "failed":
      return html`<span class="sv bad">Not saved: ${s.error}.</span>`;
    case "idle":
      return r.unsavedDraft(id) ? html`<span class="sv warn">Not saved yet. Choose a verdict to save this comment.</span>` : raw("");
  }
}

/** Full controls for one task group or task: three verdict buttons, a comment button and the verdict in words. */
export function reviewActions(ctx: Ctx, id: string, what: string): Raw {
  const has = (ctx.reviews.get(id)?.comment ?? "").trim() !== "";
  return html`<div class="rv" role="group" aria-label="Review: ${what}">
    <div class="rv-btns">${join(STATUSES.map((s) => verdictButton(ctx, id, s, what, "sm")))}<button type="button" class="btn sm" data-act="r-comment" data-id="${id}" data-what="${what}" data-key="${id}|comment" aria-label="Comment on ${what}">${icon("comment", 14)}Comment${has ? html`<span class="rv-dot" title="Has a comment"></span>` : ""}</button></div>
    <div class="rv-state" data-for="${id}" aria-live="polite">${verdictLine(ctx, id)}</div>
  </div>`;
}

export interface PartScope {
  readonly ids: readonly string[];
  readonly groups: number;
  readonly tasks: number;
}

/**
 * A part's (wave's) verdict. Simple mode: Approve (the part and everything in it, with Undo), Ask for change and
 * Ask a question, side by side; the heading names the part. Advanced mode adds "approve the wave only" and a comment.
 */
export function partActions(ctx: Ctx, o: { readonly id: string; readonly wave: string; readonly name: string; readonly scope: PartScope; readonly progress: string }): Raw {
  const busy = ctx.reviews.isBulkBusy();
  const all = html`<button type="button" class="btn btn-primary" data-act="r-approve-all" data-wave="${o.wave}" data-name="${o.name}" data-key="${o.id}|all" title="Approves ${o.name} and everything in it (${plural(o.scope.tasks, "task")}). You can undo it." ${busy ? raw('disabled aria-busy="true"') : off(ctx)}>${icon("check", 14)}<span class="btn-t">${advanced() ? `Approve all in ${o.name}` : "Approve"}</span></button>`;
  const ask = (s: ReviewStatus): Raw => verdictButton(ctx, o.id, s, o.name, "");
  const more = advanced()
    ? html`<details class="dd rv-more"><summary class="btn" data-key="${o.id}|more">More${icon("chevron-down", 12)}</summary>
        <div class="dd-menu rv-menu">
          <button type="button" class="dd-item" data-act="r-verdict" data-id="${o.id}" data-status="approved" data-what="${o.name}" aria-pressed="${ctx.reviews.status(o.id) === "approved" ? "true" : "false"}" ${off(ctx)}>${icon("check", 14)}Approve ${o.name} only, not its tasks</button>
          <button type="button" class="dd-item" data-act="r-comment" data-id="${o.id}" data-what="${o.name}">${icon("comment", 14)}Comment on ${o.name}</button>
        </div></details>`
    : "";
  return html`<div class="rv rv-main" role="group" aria-label="Review: ${o.name}">
    <div class="rv-btns">${all}${ask("change")}${ask("question")}${more}</div>
    <div class="rv-state" data-for="${o.id}" aria-live="polite">${verdictLine(ctx, o.id)}</div>
    ${o.progress ? html`<p class="rv-progress muted">${o.progress}</p>` : ""}
  </div>`;
}

/** The comment box: autosaves after a verdict exists; before that the text is a draft and says so. */
export function commentBox(ctx: Ctx, id: string, o: { readonly label: string; readonly preview: boolean }): Raw {
  const text = ctx.reviews.draft(id) ?? ctx.reviews.get(id)?.comment ?? "";
  return html`<div class="composer">
    ${o.preview ? html`<div class="composer-bar"><span class="seg-btns" role="group" aria-label="Comment mode"><button type="button" class="btn-seg" data-act="r-mode" data-id="${id}" data-mode="write" aria-pressed="true">Write</button><button type="button" class="btn-seg" data-act="r-mode" data-id="${id}" data-mode="preview" aria-pressed="false">Preview</button></span></div>` : ""}
    <label class="visually-hidden" for="rc-${id}">${o.label}</label>
    <textarea id="rc-${id}" class="composer-text rv-comment" rows="5" data-id="${id}" placeholder="Write it here. Markdown is supported." ${off(ctx)}>${text}</textarea>
    <div class="markdown composer-preview" data-preview-for="${id}" hidden></div>
    <div class="composer-foot"><span class="muted hint">Choose a verdict to save. After that, your words save as you type.</span>
      <button type="button" class="btn sm" data-act="r-clear" data-id="${id}" data-key="${id}|clear" ${ctx.reviews.get(id) ? "" : raw("hidden")} ${off(ctx)}>Remove review</button></div>
    <div class="save-line" data-for="${id}" aria-live="polite">${saveLine(ctx, id)}</div>
  </div>`;
}

// ---- the comment drawer: one native dialog in the page shell
function reviewDrawer(ctx: Ctx, id: string, what: string): Raw {
  return html`<h3 class="pd-h">${what}</h3>
    ${ctx.reviews.isStale(id) ? html`<p class="rv-stale-note">${OUTDATED_TEXT}.</p>` : ""}
    <div class="pd-verdicts" role="group" aria-label="Review verdict">${join(STATUSES.map((s) => verdictButton(ctx, id, s, what, "")))}</div>
    <div class="rv-state" data-for="${id}" aria-live="polite">${verdictLine(ctx, id)}</div>
    <p class="pd-label" id="pd-l">What should change, or what is your question?</p>
    ${commentBox(ctx, id, { label: "What should change, or what is your question?", preview: false })}`;
}

const drawer = (): HTMLDialogElement | null => {
  const d = document.getElementById("pdrawer");
  return d instanceof HTMLDialogElement ? d : null;
};
/** Where focus goes back to when the drawer closes: the control that opened it, found again by its key. */
let opener: { act: string; key: string } | null = null;

/** Open the drawer with any body (a review, or a task's full text). */
export function openDrawer(title: string, body: Raw, reviewId: string | null): void {
  const d = drawer();
  const t = document.getElementById("pd-title");
  const b = document.getElementById("pd-body");
  if (!d || !t || !b) return;
  const a = document.activeElement;
  if (!d.open) opener = a instanceof HTMLElement && a.dataset["key"] ? { act: a.dataset["act"] ?? "", key: a.dataset["key"] } : null;
  t.textContent = title;
  b.innerHTML = body.value;
  if (reviewId) d.dataset["review"] = reviewId;
  else delete d.dataset["review"];
  b.scrollTop = 0;
  if (!d.open) d.showModal();
}

export const DRAWER = html`<dialog id="pdrawer" class="drawer" aria-labelledby="pd-title"><div class="pd-head"><h2 id="pd-title"></h2><button type="button" class="icon-btn" data-act="r-close" aria-label="Close">${icon("x", 16)}</button></div><div class="pd-body" id="pd-body"></div><div id="pd-toast" class="pd-toast" role="status" aria-live="polite"></div></dialog>`;

export function wireDrawer(): void {
  const d = drawer();
  d?.addEventListener("click", (e) => {
    if (e.target === d) d.close();
  });
  d?.addEventListener("close", () => {
    const back = opener;
    opener = null;
    if (!back) return;
    for (const el of document.querySelectorAll<HTMLElement>("[data-key]")) {
      if (el.dataset["key"] !== back.key) continue;
      // The opener may sit in a menu that has closed: focus the menu's button instead.
      const menu = el.closest("details");
      const target = menu && !menu.open ? menu.querySelector<HTMLElement>("summary") : el;
      target?.focus();
      return;
    }
  });
}

/** Update every review control for `id` (or all, for null) in place, without touching what is being typed. */
export function patchReview(ctx: Ctx, id: string | null): void {
  const sel = (base: string): string => (id === null ? base : `${base}[data-id="${CSS.escape(id)}"], ${base}[data-for="${CSS.escape(id)}"]`);
  for (const b of document.querySelectorAll<HTMLButtonElement>(sel("[data-act=r-verdict]"))) {
    const bid = b.dataset["id"] ?? "";
    b.setAttribute("aria-pressed", ctx.reviews.status(bid) === b.dataset["status"] ? "true" : "false");
    b.disabled = !ctx.reviews.online;
  }
  for (const e of document.querySelectorAll<HTMLElement>(sel(".rv-state"))) e.innerHTML = verdictLine(ctx, e.dataset["for"] ?? "").value;
  for (const e of document.querySelectorAll<HTMLElement>(sel(".save-line"))) e.innerHTML = saveLine(ctx, e.dataset["for"] ?? "").value;
  for (const b of document.querySelectorAll<HTMLButtonElement>(sel("[data-act=r-clear]"))) {
    b.hidden = ctx.reviews.get(b.dataset["id"] ?? "") === null;
    b.disabled = !ctx.reviews.online;
  }
  for (const t of document.querySelectorAll<HTMLTextAreaElement>(sel("textarea.rv-comment"))) t.disabled = !ctx.reviews.online;
  const busy = ctx.reviews.isBulkBusy();
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-act=r-approve-all]")) {
    b.disabled = busy || !ctx.reviews.online;
    if (busy) b.setAttribute("aria-busy", "true");
    else b.removeAttribute("aria-busy");
  }
}

// ---- "Approve all" and its Undo, in one banner
let last: BulkOutcome | null = null;
const banner = (): HTMLElement | null => document.getElementById("undo");

function showBanner(kind: "ok" | "busy" | "bad", inner: Raw, focus: "text" | "button" | null): void {
  const b = banner();
  if (!b) return;
  b.className = `toast undo ${kind}`;
  b.innerHTML = inner.value;
  b.hidden = false;
  if (focus === "text") b.querySelector<HTMLElement>(".undo-text")?.focus();
  if (focus === "button") b.querySelector<HTMLElement>(".undo .btn")?.focus();
}
const dismiss = html`<button type="button" class="icon-btn sm" data-act="r-undo-close" aria-label="Dismiss">${icon("x", 14)}</button>`;
/** A mark that "Approve all" set changed on its own: Undo would no longer put things back exactly, so it goes. */
export function markTouched(id: string): void {
  if (last?.ids.includes(id)) hideBanner();
}
function hideBanner(): void {
  last = null;
  const b = banner();
  if (b) {
    b.hidden = true;
    b.innerHTML = "";
  }
}

function summaryOf(o: BulkOutcome, name: string, scope: PartScope, noun: string): string {
  const replaced = [o.replacedChange > 0 ? plural(o.replacedChange, "change asked", "changes asked") : "", o.replacedQuestion > 0 ? plural(o.replacedQuestion, "question") : "", o.replacedStale > 0 ? `${o.replacedStale} out of date` : ""].filter(Boolean);
  const what = advanced() ? `the ${noun}, ${plural(scope.groups, "task group")} and ${plural(scope.tasks, "task")}` : plural(scope.tasks, "task");
  const already = o.already === 0 ? "" : ` ${o.already === 1 ? "1 was" : `${num(o.already)} were`} already approved.`;
  return `Approved ${name} and everything in it: ${what}.${already}${replaced.length > 0 ? ` Replaced ${replaced.join(", ")}; comments are kept.` : ""}`;
}

async function approveAll(ctx: Ctx, name: string, wave: string, scope: PartScope, noun: string): Promise<void> {
  showBanner("busy", html`<span class="undo-text" tabindex="-1">Approving ${name}…</span>`, null);
  try {
    const outcome = await ctx.reviews.approveAll(scope.ids);
    last = outcome;
    showBanner("ok", html`${icon("check", 16)}<span class="undo-text" tabindex="-1">${summaryOf(outcome, name, scope, noun)}</span><button type="button" class="btn sm" data-act="r-undo">Undo</button>${dismiss}`, "button");
  } catch (e) {
    last = null;
    showBanner("bad", html`${icon("x", 16)}<span class="undo-text" tabindex="-1">Nothing was changed: ${e instanceof Error ? e.message : String(e)}.</span><button type="button" class="btn sm" data-act="r-approve-all" data-wave="${wave}" data-name="${name}">Try again</button>${dismiss}`, "button");
  }
}

async function undo(ctx: Ctx): Promise<void> {
  const done = last;
  if (!done) return;
  try {
    await ctx.reviews.undo(done);
    last = null;
    showBanner("ok", html`${icon("check", 16)}<span class="undo-text" tabindex="-1">Undone. Every mark is back as it was.</span>${dismiss}`, "text");
  } catch (e) {
    showBanner("bad", html`${icon("x", 16)}<span class="undo-text" tabindex="-1">Could not undo: ${e instanceof Error ? e.message : String(e)}.</span><button type="button" class="btn sm" data-act="r-undo">Try again</button>${dismiss}`, "button");
  }
}

/** Open the comment drawer for `id`. */
export function openReview(ctx: Ctx, id: string, what: string): void {
  openDrawer(`Review: ${what}`, reviewDrawer(ctx, id, what), id);
  document.getElementById(`rc-${id}`)?.focus();
}

/** Actions with data-act="r-…". `scopeOf` says what "Approve all" marks for a wave. */
export function reviewAction(ctx: Ctx, act: string, el: HTMLElement, scopeOf: (wave: string) => PartScope | null): void {
  const id = el.dataset["id"] ?? "";
  const what = el.dataset["what"] ?? id;
  switch (act) {
    case "r-verdict": {
      const s = el.dataset["status"];
      if (!id || !isStatus(s)) return;
      el.closest("details")?.removeAttribute("open");
      ctx.reviews.setVerdict(id, s);
      // A change or a question needs words: open the comment box, unless one for this id is already on screen.
      if (s !== "approved" && ctx.reviews.online && !document.querySelector(`textarea.rv-comment[data-id="${CSS.escape(id)}"]`)) openReview(ctx, id, what);
      else if (s !== "approved") document.querySelector<HTMLElement>(`textarea.rv-comment[data-id="${CSS.escape(id)}"]`)?.focus();
      return;
    }
    case "r-confirm":
      return ctx.reviews.confirm(id);
    case "r-retry":
      return ctx.reviews.retry(id);
    case "r-comment":
      return openReview(ctx, id, what);
    case "r-clear": {
      ctx.reviews.clear(id);
      for (const t of document.querySelectorAll<HTMLTextAreaElement>(`textarea.rv-comment[data-id="${CSS.escape(id)}"]`)) t.value = "";
      return;
    }
    case "r-mode": {
      const preview = el.dataset["mode"] === "preview";
      const ta = document.querySelector<HTMLTextAreaElement>(`textarea.rv-comment[data-id="${CSS.escape(id)}"]`);
      const pv = document.querySelector<HTMLElement>(`[data-preview-for="${CSS.escape(id)}"]`);
      if (!ta || !pv) return;
      ta.hidden = preview;
      pv.hidden = !preview;
      if (preview) pv.innerHTML = ta.value.trim() ? renderMarkdown(ta.value).value : '<p class="muted">Nothing to preview.</p>';
      for (const b of document.querySelectorAll<HTMLElement>(`[data-act=r-mode][data-id="${CSS.escape(id)}"]`)) b.setAttribute("aria-pressed", b.dataset["mode"] === el.dataset["mode"] ? "true" : "false");
      return;
    }
    case "r-close":
      return drawer()?.close();
    case "r-approve-all": {
      const wave = el.dataset["wave"] ?? "";
      const scope = scopeOf(wave);
      if (scope && scope.ids.length > 0 && !ctx.reviews.isBulkBusy()) void approveAll(ctx, el.dataset["name"] ?? wave, wave, scope, advanced() ? "wave" : "part");
      return;
    }
    case "r-undo":
      return void undo(ctx);
    case "r-undo-close":
      return hideBanner();
  }
}

/** The text box for `id` changed. */
export function onCommentInput(ctx: Ctx, ta: HTMLTextAreaElement): void {
  const id = ta.dataset["id"];
  if (!id) return;
  ta.style.height = "auto";
  ta.style.height = `${Math.min(ta.scrollHeight + 2, 420)}px`;
  ctx.reviews.setComment(id, ta.value);
}
