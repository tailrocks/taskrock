import type { Ctx } from "./ctx";
import { restoreFocus, focusKeyOf, type FocusKey } from "./focus";
import { openChanges, replyBlock } from "./changes-ui";
import { handoffAction } from "./handoff";
import { hrefs } from "./router";
import { html, join, plural, raw, type Raw } from "./html";
import { icon, type IconName } from "./icons";
import { renderMarkdown } from "./md";
import { mapData, stateOf } from "./mapdata";
import type { BulkOutcome } from "./reviews";
import { BulkError, OUTDATED_TEXT, RESOLVE_FIRST, STATUS_LABEL, STATUS_VERB, UndoExpired } from "./reviews";
import { ASK_STATUSES, isAskStatus, isBlank, isStatus, MAX_COMMENT, STATUSES, type AskStatus, type ReviewStatus } from "./schema";
import { groupPill, issueWords, markPill } from "./ui";

// The one review component. Every place that reviews (issue pages, part pages, the map, the task card, the drawer)
// renders these controls on the same store and the same ids, and every change is patched in place by `patchReview`.
// An issue holds a verdict and words. A part or a task group holds none of its own: its buttons approve every issue in it, or
// ask a change or a question about it, and its state is the one derived from its issues and its ask (groups.ts).

type Kind = "mark" | "ask";
const VERDICT_ICON: Record<ReviewStatus, IconName> = { approved: "check", change: "comment-edit", question: "question" };
const off = (ctx: Ctx): Raw => raw(ctx.reviews.online ? "" : "disabled");
const kindOf = (el: HTMLElement): Kind => (el.dataset["kind"] === "ask" ? "ask" : "mark");
const esc = (id: string): string => CSS.escape(id);
/** The length of a comment as the server counts it and a person does: an emoji is one character. */
const characters = (s: string): number => [...s].length;
/** Why a change request or a question with no words yet is not saved, or "" when there is nothing to say. */
const needSentence = (drafted: ReviewStatus): string => `Write ${drafted === "change" ? "what should change" : "your question"} to send it. Nothing is saved until you do.`;
function needWords(ctx: Ctx, kind: Kind, id: string): string {
  const drafted = ctx.reviews.draftOf(id, kind);
  const words = kind === "ask" ? ctx.reviews.askComment(id) : ctx.reviews.comment(id);
  return drafted !== null && isBlank(words) ? needSentence(drafted) : "";
}

/** The words of a verdict button. An approval that went out of date is given again on the text as it is now: one button, said so. */
export const verbOf = (ctx: Ctx, id: string, s: ReviewStatus): string => (s === "approved" && ctx.reviews.isStale(id) ? "Approve this version" : STATUS_VERB[s]);

function verdictButton(ctx: Ctx, id: string, s: ReviewStatus, what: string, cls: string): Raw {
  return html`<button type="button" class="btn ${cls} v-${s}" data-act="r-verdict" data-id="${id}" data-status="${s}" data-what="${what}" data-key="${id}|${s}" aria-pressed="${ctx.reviews.shownStatus(id) === s ? "true" : "false"}" aria-label="${verbOf(ctx, id, s)}: ${what}" ${off(ctx)}>${icon(VERDICT_ICON[s], 14)}${verbOf(ctx, id, s)}</button>`;
}
function askButton(ctx: Ctx, group: string, s: AskStatus, what: string, cls: string): Raw {
  return html`<button type="button" class="btn ${cls} v-${s}" data-act="r-ask" data-kind="ask" data-id="${group}" data-status="${s}" data-what="${what}" data-key="${group}|ask-${s}" aria-pressed="${ctx.reviews.shownAsk(group) === s ? "true" : "false"}" aria-label="${STATUS_VERB[s]}: ${what}" ${off(ctx)}>${icon(VERDICT_ICON[s], 14)}${STATUS_VERB[s]}</button>`;
}

/** What went wrong with a write, in a sentence with the right way out: Retry for a network failure, nothing for a refusal, two choices for a conflict. */
function trouble(ctx: Ctx, kind: Kind, id: string, what: string, state: string, error: string): Raw {
  const k = kind === "ask" ? ' data-kind="ask"' : "";
  if (state === "failed") return html`<span class="sv bad" role="alert">${what}: ${error}</span><button type="button" class="btn sm" data-act="r-retry" data-id="${id}"${raw(k)} data-key="${id}|retry">Retry</button>`;
  if (state === "conflict") return html`<span class="sv bad" role="alert">${error}</span><button type="button" class="btn sm" data-act="r-retry" data-id="${id}"${raw(k)} data-key="${id}|keep">Keep mine</button><button type="button" class="btn sm" data-act="r-discard" data-id="${id}"${raw(k)} data-key="${id}|theirs">Use theirs</button>`;
  void ctx;
  return html`<span class="sv bad" role="alert">${what}: ${error}</span><button type="button" class="btn sm" data-act="r-discard" data-id="${id}"${raw(k)} data-key="${id}|drop">Discard my words</button>`;
}
const notSaved = (state: string, status: string): string => (state === "conflict" ? "Not saved" : `Not saved: ${status}`);

/** What the mark of issue `id` says now, in words. Never claims "not reviewed" when the marks could not be loaded. */
export function verdictLine(ctx: Ctx, id: string): Raw {
  const r = ctx.reviews;
  if (r.load.kind === "failed") return html`<span class="sv bad">Your earlier verdicts could not be loaded.</span>`;
  if (r.load.kind === "loading") return html`<span class="muted">Loading your verdict…</span>`;
  const m = r.get(id);
  if (m?.kind === "pending" && (m.state === "failed" || m.state === "rejected" || m.state === "conflict")) return trouble(ctx, "mark", id, notSaved(m.state, STATUS_LABEL[m.status]), m.state, m.error);
  const drafted = r.draftOf(id);
  if (drafted) return html`<span class="rv-none muted">${needSentence(drafted)}</span>`;
  if (!m) return html`<span class="rv-none muted">Not reviewed yet</span>`;
  if (m.kind === "pending" || !m.mark.outdated) return html`${markPill(r, id)}${r.savedAsQuestion(id) ? html`<span class="chip muted">Saved as a question. Change it any time.</span>` : ""}`;
  return html`<span class="rv-stale-line"><span class="rv-stale-note">${OUTDATED_TEXT}. You said: ${STATUS_LABEL[m.mark.status]}.</span></span>`;
}

/** The state of part or task group `group`: its derived verdict, what its issues hold, and its ask in two lines. */
export function groupLine(ctx: Ctx, group: string): Raw {
  const r = ctx.reviews;
  if (r.load.kind === "failed") return html`<span class="sv bad">Your earlier verdicts could not be loaded.</span>`;
  if (r.load.kind === "loading") return html`<span class="muted">Loading your verdict…</span>`;
  const st = stateOf(ctx, group);
  if (!st) return raw("");
  const a = r.getAsk(group);
  const bad = a?.kind === "pending" && (a.state === "failed" || a.state === "rejected" || a.state === "conflict") ? trouble(ctx, "ask", group, "Not saved", a.state, a.error) : raw("");
  const words = r.askComment(group).trim();
  const drafted = r.draftOf(group, "ask");
  if (drafted && words === "") return html`${st.verdict === "none" ? "" : groupPill(st)}<span class="rv-none muted">${needSentence(drafted)}</span>${bad}`;
  const counts = st.counts.total > 0 && st.verdict !== "none" ? html`<span class="muted sm">${issueWords(st.counts)}</span>` : "";
  const held = holdsRequest(ctx, group) ? html`<span class="rv-held muted sm">Approve is off. ${RESOLVE_FIRST}</span>` : "";
  return html`${st.verdict === "none" ? html`<span class="rv-none muted">Not reviewed yet</span>` : groupPill(st)}${counts}${bad}${held}
    ${words ? html`<div class="rv-ask-words"><p class="rv-ask-text" dir="auto">${words}</p><button type="button" class="btn-link" data-act="r-comment" data-kind="ask" data-id="${group}" data-what="${group}" data-key="${group}|edit">Edit</button></div>${replyBlock(a?.kind === "saved" ? a.ask.reply : null, a?.kind === "saved" ? a.ask.status : "")}` : ""}`;
}

/** Saving, Saved, or why not. */
function saveLine(ctx: Ctx, kind: Kind, id: string): Raw {
  const r = ctx.reviews;
  if (r.load.kind === "failed") return html`<span class="sv bad">Your reviews could not be loaded, so nothing can be saved right now.</span>`;
  const s = kind === "ask" ? r.askSaveState(id) : r.saveState(id);
  switch (s.state) {
    case "typing":
    case "queued":
    case "saving":
      return html`<span class="sv">Saving…</span>`;
    case "saved":
      return html`<span class="sv ok">${icon("check", 12)}Saved</span>${kind === "mark" && r.savedAsQuestion(id) ? html` <span class="sv">Saved as a question. Change it any time.</span>` : ""}`;
    case "failed":
    case "rejected":
    case "conflict":
      return html`<span class="sv bad">${s.error}</span>`;
    case "idle":
      return raw("");
  }
}

/** Full controls for one issue: three verdict buttons, a comment button and the verdict in words. */
export function reviewActions(ctx: Ctx, id: string, what: string): Raw {
  const has = !isBlank(ctx.reviews.comment(id));
  return html`<div class="rv" role="group" aria-label="Review: ${what}">
    <div class="rv-btns">${join(STATUSES.map((s) => verdictButton(ctx, id, s, what, "sm")))}<button type="button" class="btn sm" data-act="r-comment" data-id="${id}" data-what="${what}" data-key="${id}|comment" aria-label="Comment on ${what}">${icon("comment", 14)}Comment${has ? html`<span class="rv-dot" title="Has a comment"></span>` : ""}</button></div>
    <div class="rv-state" data-for="${id}" aria-live="polite">${verdictLine(ctx, id)}</div>
  </div>`;
}

export interface GroupScope {
  /** The id an ask uses (a part, or a task group). */
  readonly id: string;
  readonly name: string;
  readonly issueIds: readonly string[];
}

/**
 * The verdict controls of a part or a task group. "Approve" names what it approves ("Approve <part name>: 282 issues"), in Simple and
 * Advanced alike. It approves every issue in the group, with an Undo. "Ask for change" and "Ask a question" are about the group
 * itself. Once a verdict exists no button is the primary one.
 */
export function partActions(ctx: Ctx, g: GroupScope): Raw {
  const verdict = stateOf(ctx, g.id)?.verdict ?? "none";
  return html`<div class="rv rv-main" role="group" aria-label="Review: ${g.name}">
    ${trio(ctx, g, verdict, "", html`${icon("check", 14)}<span class="btn-t">Approve ${g.name}: ${plural(g.issueIds.length, "issue")}</span>`, false)}
    <div class="rv-state" data-group="${g.id}" aria-live="polite">${groupLine(ctx, g.id)}</div>
  </div>`;
}

/** The same three controls as `partActions`, small, for a row in a list: no state line, since the row shows it. */
export function partRowActions(ctx: Ctx, g: GroupScope): Raw {
  const verdict = stateOf(ctx, g.id)?.verdict ?? "none";
  return trio(ctx, g, verdict, "sm", html`${icon("check", 14)}Approve ${g.name}: ${plural(g.issueIds.length, "issue")}`, true);
}

/**
 * The three verdict controls of a part, in one fixed shape wherever they are drawn: a `.rv-trio` holding Approve (or its "Approved." line, which
 * takes its cell once the part is approved), Ask for change, Ask a question. Three cells at any time, so the style can lay them out as one grid.
 */
function trio(ctx: Ctx, g: GroupScope, verdict: string, size: string, label: Raw, own: boolean): Raw {
  const labelled = own ? html` role="group" aria-label="Review: ${g.name}"` : "";
  return html`<div class="rv-btns rv-trio"${labelled}>${approveGroup(ctx, g, verdict, size, label)}${join(ASK_STATUSES.map((s) => askButton(ctx, g.id, s, g.name, size)))}</div>`;
}

/** True while the part or task group has a change request or a question of its own: its Approve is off until the owner resolves it. */
const holdsRequest = (ctx: Ctx, group: string): boolean => ctx.reviews.askLookup(group) !== null;

/** A part's Approve. Once the part is approved the button gives way to "Approved." and, while the banner still holds its Undo, an Undo: a button that does nothing is not shown. */
function approveGroup(ctx: Ctx, g: GroupScope, verdict: string, size: string, label: Raw): Raw {
  const busy = ctx.reviews.isBulkBusy();
  const done = verdict === "approved";
  const held = holdsRequest(ctx, g.id);
  const title = `Approves all ${plural(g.issueIds.length, "issue")} in ${g.name}. You can undo it.`;
  return html`<button type="button" class="btn ${size} ${verdict === "none" ? "btn-primary" : ""}" data-act="r-approve-group" data-id="${g.id}" data-name="${g.name}" data-key="${g.id}|all" data-title="${title}" title="${held ? RESOLVE_FIRST : title}" ${done ? raw("hidden") : busy ? raw('disabled aria-busy="true"') : held ? raw("disabled") : off(ctx)}>${label}</button><span class="sv ok" data-done-for="${g.id}" ${done ? "" : raw("hidden")}>${icon("check", 12)}Approved. <button type="button" class="btn-link" data-act="r-undo" data-key="${g.id}|undo-part" ${undoableFor(g.id) ? "" : raw("hidden")}>Undo</button></span>`;
}

/** The comment box. Words save as you type; with no verdict they save as a question, and say so. */
export function commentBox(ctx: Ctx, kind: Kind, id: string, o: { readonly label: string; readonly preview: boolean }): Raw {
  const text = kind === "ask" ? ctx.reviews.askComment(id) : ctx.reviews.comment(id);
  const has = kind === "ask" ? ctx.reviews.getAsk(id) !== null : ctx.reviews.get(id) !== null;
  const need = needWords(ctx, kind, id);
  return html`<div class="composer">
    ${o.preview ? html`<div class="composer-bar"><span class="seg-btns" role="group" aria-label="Comment mode"><button type="button" class="btn-seg" data-act="r-mode" data-id="${id}" data-mode="write" aria-pressed="true">Write</button><button type="button" class="btn-seg" data-act="r-mode" data-id="${id}" data-mode="preview" aria-pressed="false">Preview</button></span></div>` : ""}
    <label class="visually-hidden" for="rc-${id}">${o.label}</label>
    <textarea id="rc-${id}" class="composer-text rv-comment" rows="5" maxlength="${MAX_COMMENT * 2}" dir="auto" data-id="${id}" data-kind="${kind}" aria-describedby="rc-n-${id} rc-need-${id}" ${need ? raw('aria-invalid="true"') : ""} placeholder="Write it here. Markdown is supported." ${off(ctx)}>${text}</textarea>
    <span class="visually-hidden" id="rc-need-${id}">${need}</span>
    <div class="markdown composer-preview" data-preview-for="${id}" hidden></div>
    <div class="composer-foot"><span class="muted hint" id="rc-n-${id}"><span class="rc-count" data-count-for="${id}">${characters(text).toLocaleString("en-US")}</span> of ${MAX_COMMENT.toLocaleString("en-US")} characters</span>
      <button type="button" class="btn sm" data-act="r-clear" data-id="${id}" data-kind="${kind}" data-key="${id}|clear" ${has ? "" : raw("hidden")} ${off(ctx)}>Remove review</button></div>
    <div class="save-line" data-for="${id}" data-kind="${kind}" aria-live="polite">${saveLine(ctx, kind, id)}</div>
  </div>`;
}

// ---- the comment drawer: one native dialog in the page shell
/** The label above the box and the hint follow the verdict: a change asks what should change, a question asks the question. */
function drawerLabel(ctx: Ctx, kind: Kind, id: string): string {
  const s = kind === "ask" ? ctx.reviews.shownAsk(id) : ctx.reviews.shownStatus(id);
  return s === "change" ? "What should change?" : s === "question" ? "What is your question?" : s === "approved" ? "A note to go with your approval (optional)" : "Your words. They save as a question until you choose a verdict.";
}

function reviewDrawer(ctx: Ctx, kind: Kind, id: string, what: string): Raw {
  const verdicts = kind === "ask" ? join(ASK_STATUSES.map((s) => askButton(ctx, id, s, what, ""))) : join(STATUSES.map((s) => verdictButton(ctx, id, s, what, "")));
  return html`<h3 class="pd-h">${what}</h3>
    ${kind === "mark" && ctx.reviews.isStale(id) ? html`<p class="rv-stale-note">${OUTDATED_TEXT}.</p>` : ""}
    <div class="pd-verdicts" role="group" aria-label="Review verdict">${verdicts}</div>
    ${kind === "ask" ? html`<div class="rv-state" data-group="${id}" aria-live="polite">${groupLine(ctx, id)}</div>` : html`<div class="rv-state" data-for="${id}" aria-live="polite">${verdictLine(ctx, id)}</div>`}
    <p class="pd-label" id="pd-l" data-label-for="${id}">${drawerLabel(ctx, kind, id)}</p>
    ${commentBox(ctx, kind, id, { label: drawerLabel(ctx, kind, id), preview: false })}
    <div class="pd-send">${sendButton(ctx, kind, id)}</div>`;
}

/** "Send request": off until there are words, so the owner sees from the start that words are what it waits for. Words save as they are typed; Send sends them now and closes the drawer. */
function sendButton(ctx: Ctx, kind: Kind, id: string): Raw {
  const shown = kind === "ask" ? ctx.reviews.shownAsk(id) : ctx.reviews.shownStatus(id);
  const words = kind === "ask" ? ctx.reviews.askComment(id) : ctx.reviews.comment(id);
  return html`<button type="button" class="btn btn-primary" data-act="r-send" data-id="${id}" data-kind="${kind}" data-key="${id}|send" ${isBlank(words) || !ctx.reviews.online ? raw("disabled") : ""} ${shown === "approved" ? raw("hidden") : ""}>Send request</button>`;
}

const drawer = (): HTMLDialogElement | null => {
  const d = document.getElementById("pdrawer");
  return d instanceof HTMLDialogElement ? d : null;
};
/** Where focus goes back to when the drawer closes: the control that opened it, found again by its key. */
let opener: FocusKey | null = null;
/** The opening control itself, for when it has no key (a shortcut opened the drawer, or a button without one). */
let openerEl: HTMLElement | null = null;

/** Open the drawer with any body (a review, or a task's full text). */
function openDrawer(title: string, body: Raw, reviewId: string | null): void {
  const d = drawer();
  const t = document.getElementById("pd-title");
  const b = document.getElementById("pd-body");
  if (!d || !t || !b) return;
  if (!d.open) {
    opener = focusKeyOf(document.activeElement);
    openerEl = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  }
  t.textContent = title;
  b.innerHTML = body.value;
  if (reviewId) d.dataset["review"] = reviewId;
  else delete d.dataset["review"];
  b.scrollTop = 0;
  if (!d.open) d.showModal();
  raiseBanner();
}
/** The banner is a popover, so it stays above an open modal drawer only if it was shown after it: show it again. */
function raiseBanner(): void {
  const b = banner();
  if (!b || b.hidden) return;
  try {
    b.hidePopover();
    b.showPopover();
  } catch {
    /* not a popover in this browser */
  }
}
/** Close the drawer, as a route change does: a drawer about one page must not outlive it. */
export function closeDrawer(): void {
  const d = drawer();
  if (d?.open) d.close();
}

export const DRAWER = html`<dialog id="pdrawer" class="drawer" aria-labelledby="pd-title"><div class="pd-head"><h2 id="pd-title"></h2><button type="button" class="icon-btn" data-act="r-close" aria-label="Close">${icon("x", 16)}</button></div><div class="pd-body" id="pd-body"></div><div id="pd-toast" class="pd-toast" role="status" aria-live="polite"></div></dialog>`;

export function wireDrawer(): void {
  const d = drawer();
  d?.addEventListener("click", (e) => {
    if (e.target === d) d.close();
  });
  d?.addEventListener("close", () => {
    const back = opener;
    const el = openerEl;
    opener = null;
    openerEl = null;
    if (!restoreFocus(document, back) && el?.isConnected) el.focus({ preventScroll: true });
  });
}

/** Update every review control for `id` (or all, for null) in place, without touching what is being typed. */
export function patchReview(ctx: Ctx, id: string | null): void {
  const sel = (base: string): string => (id === null ? base : `${base}[data-id="${esc(id)}"], ${base}[data-for="${esc(id)}"], ${base}[data-group="${esc(id)}"]`);
  for (const b of document.querySelectorAll<HTMLButtonElement>(sel("[data-act=r-verdict]"))) {
    b.setAttribute("aria-pressed", ctx.reviews.shownStatus(b.dataset["id"] ?? "") === b.dataset["status"] ? "true" : "false");
    b.disabled = !ctx.reviews.online;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>(sel("[data-act=r-ask]"))) {
    b.setAttribute("aria-pressed", ctx.reviews.shownAsk(b.dataset["id"] ?? "") === b.dataset["status"] ? "true" : "false");
    b.disabled = !ctx.reviews.online;
  }
  for (const e of document.querySelectorAll<HTMLElement>(sel(".rv-state[data-for]"))) e.innerHTML = verdictLine(ctx, e.dataset["for"] ?? "").value;
  for (const e of document.querySelectorAll<HTMLElement>(".rv-state[data-group]")) e.innerHTML = groupLine(ctx, e.dataset["group"] ?? "").value;
  for (const e of document.querySelectorAll<HTMLElement>(sel(".save-line"))) e.innerHTML = saveLine(ctx, e.dataset["kind"] === "ask" ? "ask" : "mark", e.dataset["for"] ?? "").value;
  for (const b of document.querySelectorAll<HTMLButtonElement>(sel("[data-act=r-clear]"))) {
    const target = b.dataset["id"] ?? "";
    b.hidden = (b.dataset["kind"] === "ask" ? ctx.reviews.getAsk(target) : ctx.reviews.get(target)) === null;
    b.disabled = !ctx.reviews.online;
  }
  for (const t of document.querySelectorAll<HTMLTextAreaElement>(sel("textarea.rv-comment"))) {
    t.disabled = !ctx.reviews.online;
    const need = needWords(ctx, t.dataset["kind"] === "ask" ? "ask" : "mark", t.dataset["id"] ?? "");
    if (need) t.setAttribute("aria-invalid", "true");
    else t.removeAttribute("aria-invalid");
    const why = document.getElementById(`rc-need-${t.dataset["id"] ?? ""}`);
    if (why) why.textContent = need;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>(sel("[data-act=r-send]"))) {
    const target = b.dataset["id"] ?? "";
    const ask = b.dataset["kind"] === "ask";
    b.disabled = !ctx.reviews.online || isBlank(ask ? ctx.reviews.askComment(target) : ctx.reviews.comment(target));
    b.hidden = (ask ? ctx.reviews.shownAsk(target) : ctx.reviews.shownStatus(target)) === "approved";
  }
  for (const l of document.querySelectorAll<HTMLElement>(sel("[data-label-for]"))) l.textContent = drawerLabel(ctx, drawerKind(), l.dataset["labelFor"] ?? "");
  const busy = ctx.reviews.isBulkBusy();
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-act=r-approve-group]")) {
    const held = holdsRequest(ctx, b.dataset["id"] ?? "");
    b.disabled = busy || held || !ctx.reviews.online;
    b.title = held ? RESOLVE_FIRST : (b.dataset["title"] ?? "");
    b.hidden = (stateOf(ctx, b.dataset["id"] ?? "")?.verdict ?? "none") === "approved";
    if (busy) b.setAttribute("aria-busy", "true");
    else b.removeAttribute("aria-busy");
  }
  patchDone(ctx);
}
/** "Approved." replaces a part's Approve once the part is approved; its Undo shows only while the banner can still undo that approval. */
function patchDone(ctx: Ctx): void {
  for (const e of document.querySelectorAll<HTMLElement>("[data-done-for]")) {
    const group = e.dataset["doneFor"] ?? "";
    e.hidden = (stateOf(ctx, group)?.verdict ?? "none") !== "approved";
    const u = e.querySelector<HTMLElement>("[data-act=r-undo]");
    if (u) u.hidden = !undoableFor(group);
  }
}
const drawerKind = (): Kind => (drawer()?.querySelector("textarea.rv-comment")?.getAttribute("data-kind") === "ask" ? "ask" : "mark");

// ---- Approve and Remove, each with an Undo, in one banner
type Last =
  | { readonly kind: "bulk"; readonly ids: readonly string[]; readonly group: string | null; outcome: BulkOutcome | null }
  | { readonly kind: "clear"; readonly id: string; readonly status: ReviewStatus; readonly comment: string }
  | { readonly kind: "ask-clear"; readonly group: string; readonly status: AskStatus; readonly comment: string };
let last: Last | null = null;
/** The page's context, kept so the banner closing can update the part rows that offered its Undo. */
let hostCtx: Ctx | null = null;
/** Whether the banner can still undo the approval of part `group`. */
const undoableFor = (group: string): boolean => last?.kind === "bulk" && last.group === group && last.outcome !== null && changedBy(last.outcome) > 0;
// A success banner closes by itself after a while, unless the pointer or focus is on it.
const BANNER_MS = 8_000;
const BANNER_GRACE_MS = 2_000;
let bannerTimer: ReturnType<typeof setTimeout> | undefined;
let bannerHeld = false;
let bannerExpired = false;
function armBanner(ms: number): void {
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    if (bannerHeld) bannerExpired = true;
    else hideBanner();
  }, ms);
}
function releaseBanner(): void {
  bannerHeld = false;
  if (bannerExpired) {
    bannerExpired = false;
    armBanner(BANNER_GRACE_MS);
  }
}
function holdBanner(): void {
  bannerHeld = true;
}
/** The bulk request a failed Approve offers to send again. It lives here, not in the page's markup: markup from a plan or a reply cannot name it. */
let retryable: { readonly name: string; readonly ids: readonly string[]; readonly group: string | null; readonly opId: string } | null = null;
const banner = (): HTMLElement | null => document.getElementById("undo");

function showBanner(kind: "ok" | "busy" | "bad", inner: Raw, focus: "text" | "button" | null): void {
  const b = banner();
  if (!b) return;
  if (b.dataset["watched"] !== "1") {
    b.dataset["watched"] = "1";
    for (const e of ["mouseenter", "focusin"]) b.addEventListener(e, holdBanner);
    for (const e of ["mouseleave", "focusout"]) b.addEventListener(e, releaseBanner);
  }
  b.className = `toast undo ${kind}`;
  b.innerHTML = inner.value;
  b.hidden = false;
  bannerExpired = false;
  if (kind === "ok") armBanner(BANNER_MS);
  else clearTimeout(bannerTimer);
  raiseBanner();
  if (focus === "text") b.querySelector<HTMLElement>(".undo-text")?.focus();
  if (focus === "button") b.querySelector<HTMLElement>(".undo .btn")?.focus();
}
const dismiss = html`<button type="button" class="icon-btn sm" data-act="r-undo-close" aria-label="Dismiss">${icon("x", 14)}</button>`;
/** A mark that the banner's Undo would put back changed on its own: Undo would no longer put things back exactly, so it goes. */
export function markTouched(id: string): void {
  // A part's or task group's own ask changing (a question, a change request) makes an old "Approved" line about it untrue.
  if (last?.kind === "bulk" && (last.ids.includes(id) || id.startsWith("wave/") || id.startsWith("group/"))) hideBanner();
  else if (last?.kind === "clear" && last.id === id) hideBanner();
}
function hideBanner(): void {
  last = null;
  retryable = null;
  clearTimeout(bannerTimer);
  bannerHeld = false;
  bannerExpired = false;
  const b = banner();
  if (b) {
    try {
      b.hidePopover();
    } catch {
      /* not shown */
    }
    b.hidden = true;
    b.innerHTML = "";
  }
  if (hostCtx) patchDone(hostCtx);
}

/** How many issues an approval actually changed: 0 when everything it was asked to approve already was. */
const changedBy = (o: BulkOutcome): number => o.created + o.replacedChange + o.replacedQuestion + o.replacedStale;

/** What an approval did, in one sentence that names the count; "Nothing changed" when it changed nothing. */
function summaryOf(o: BulkOutcome, name: string): string {
  const skipped = Object.keys(o.skipped).length;
  const done = o.ids.length - skipped;
  const replaced = [o.replacedChange > 0 ? plural(o.replacedChange, "change asked", "changes asked") : "", o.replacedQuestion > 0 ? plural(o.replacedQuestion, "question") : "", o.replacedStale > 0 ? `${o.replacedStale} out of date` : ""].filter(Boolean);
  const changed = changedBy(o);
  const left = skipped > 0 ? ` ${plural(skipped, "issue")} ${skipped === 1 ? "was" : "were"} left for you to look at first: ${skippedWords(o)}.` : "";
  if (changed === 0) return `Nothing changed: ${done === 1 ? name : `all ${plural(done, "issue")} in ${name} that could be approved`} ${done === 1 ? "was" : "were"} already approved.${left}`;
  const already = o.already === 0 ? "" : ` ${o.already === 1 ? "1 was" : `${o.already} were`} already approved.`;
  return `Approved ${o.ids.length === 1 ? name : `${plural(changed, "issue")} in ${name}`}.${already}${replaced.length > 0 ? ` Replaced ${replaced.join(", ")}; comments are kept.` : ""}${left}`;
}
/** "2 open change requests, 1 out of date": what a part's Approve did not touch, and why. */
function skippedWords(o: BulkOutcome): string {
  const n = { change: 0, question: 0, stale: 0 };
  for (const k of Object.values(o.skipped)) n[k]++;
  return [n.change > 0 ? plural(n.change, "change request") : "", n.question > 0 ? plural(n.question, "open question") : "", n.stale > 0 ? `${n.stale} out of date` : ""].filter(Boolean).join(", ");
}

async function approve(ctx: Ctx, name: string, ids: readonly string[], group: string | null, opId?: string): Promise<void> {
  // Set before the request: an edit to one of these issues while it runs takes Undo away, as it must.
  last = { kind: "bulk", ids, group, outcome: null };
  retryable = null;
  hostCtx = ctx;
  showBanner("busy", html`<span class="undo-text" tabindex="-1">Approving ${name}…</span>`, null);
  try {
    // A part's Approve leaves open requests and out-of-date approvals alone; one issue approved by its own button is the owner's explicit choice.
    const outcome = await ctx.reviews.approve(ids, opId ?? crypto.randomUUID(), group === null && ids.length === 1, group);
    if (last?.kind !== "bulk" || last.ids !== ids) return;
    last.outcome = outcome;
    const open = group !== null && ctx.reviews.askLookup(group) !== null ? ` Your ${ctx.reviews.askLookup(group) === "question" ? "question" : "change request"} on it is still open.` : "";
    const look = Object.keys(outcome.skipped).length > 0 ? html` <a href="${hrefs.review()}" data-act="r-undo-close" data-key="undo|look">Look at them</a>` : "";
    // Nothing changed means nothing to undo. Focus stays where it was: the banner is announced, and Undo is the next Tab stop.
    const undoBtn = changedBy(outcome) > 0 ? html`<button type="button" class="btn sm" data-act="r-undo" data-key="undo|undo">Undo</button>` : "";
    showBanner("ok", html`${icon("check", 16)}<span class="undo-text" tabindex="-1">${summaryOf(outcome, name)}${open}${look}</span>${undoBtn}${dismiss}`, null);
    patchDone(ctx);
  } catch (e) {
    last = null;
    const err = e instanceof BulkError ? e : null;
    if (err && err.kind !== "refused" && err.kind !== "changed") retryable = { name, ids, group, opId: err.opId };
    const retry = retryable ? html`<button type="button" class="btn sm" data-act="r-approve-again" data-key="undo|again">Try again</button>` : err?.kind === "changed" ? html`<button type="button" class="btn sm" data-act="reload">Reload the page</button>` : raw("");
    showBanner("bad", html`${icon("x", 16)}<span class="undo-text" tabindex="-1">${e instanceof Error ? e.message : String(e)}</span>${retry}${dismiss}`, "button");
  }
}

/** Approve the issues `ids` (one issue, or a whole part), with the Undo banner. */
export function approveIssues(ctx: Ctx, name: string, ids: readonly string[], group: string | null = null): Promise<void> {
  return approve(ctx, name, ids, group);
}

async function undo(ctx: Ctx): Promise<void> {
  const done = last;
  if (!done) return;
  const key = focusKeyOf(document.activeElement);
  // Focus on the Undo button, or on nothing (a pointer press in a browser that does not focus buttons): the banner's words take it, since the button is about to go. Focus elsewhere stays.
  const inBanner = banner()?.contains(document.activeElement) === true || document.activeElement === document.body;
  try {
    if (done.kind === "bulk" && done.outcome) {
      const skipped = await ctx.reviews.undo(done.outcome);
      const restored = done.outcome.ids.length - skipped.length;
      const note = skipped.length > 0 ? ` ${plural(skipped.length, "issue")} changed after you approved, so ${skipped.length === 1 ? "it was" : "they were"} left as ${skipped.length === 1 ? "it is" : "they are"}.` : "";
      last = null;
      showBanner("ok", html`${icon("check", 16)}<span class="undo-text" tabindex="-1">${restored === 0 ? "Nothing to undo." : `Undone: ${plural(restored, "issue")} back as before.`}${note}</span>${dismiss}`, inBanner ? "text" : null);
    } else if (done.kind === "clear") {
      ctx.reviews.put(done.id, done.status, done.comment);
      last = null;
      showBanner("ok", html`${icon("check", 16)}<span class="undo-text" tabindex="-1">Undone: your ${STATUS_LABEL[done.status].toLowerCase()} is back, with your words.</span>${dismiss}`, inBanner ? "text" : null);
    } else if (done.kind === "ask-clear") {
      ctx.reviews.setAsk(done.group, done.status);
      if (done.comment) ctx.reviews.setAskComment(done.group, done.comment);
      last = null;
      showBanner("ok", html`${icon("check", 16)}<span class="undo-text" tabindex="-1">Undone: your ${done.status === "question" ? "question" : "change request"} is back, with your words.</span>${dismiss}`, inBanner ? "text" : null);
    }
  } catch (e) {
    // A token the server no longer holds (it restarted, or it is old) cannot come back by asking again: the marks stay as they are.
    if (e instanceof UndoExpired) {
      last = null;
      showBanner("bad", html`${icon("x", 16)}<span class="undo-text" tabindex="-1">The undo is no longer available (${e.message}). The marks stay as approved.</span>${dismiss}`, "text");
    } else showBanner("bad", html`${icon("x", 16)}<span class="undo-text" tabindex="-1">Could not undo: ${e instanceof Error ? e.message : String(e)}</span><button type="button" class="btn sm" data-act="r-undo">Try again</button>${dismiss}`, "button");
  }
  patchDone(ctx);
  // The Undo button is gone; focus goes to what was focused before when that is still there, else to the banner's text.
  if (key && document.activeElement === document.body) restoreFocus(document, key);
}

/** Remove a review: gone at once, and the banner brings it back with its words. */
function removeReview(ctx: Ctx, kind: Kind, id: string, named: string): void {
  // The drawer's button carries no name: a part or an issue is called by its own name, never by the id the page keeps it under.
  const what = named !== id ? named : kind === "ask" ? (nameOfGroup(ctx, id) ?? "this part") : (ctx.model.byId.get(id)?.title ?? "this issue");
  if (kind === "ask") {
    const a = ctx.reviews.getAsk(id);
    if (!a) return;
    const status = a.kind === "saved" ? a.ask.status : a.status;
    const comment = ctx.reviews.askComment(id);
    ctx.reviews.clearAsk(id);
    last = { kind: "ask-clear", group: id, status, comment };
    showBanner("ok", html`${icon("check", 16)}<span class="undo-text" tabindex="-1">Removed your ${status === "question" ? "question" : "change request"} on ${what}.</span><button type="button" class="btn sm" data-act="r-undo" data-key="undo|undo">Undo</button>${dismiss}`, null);
    return;
  }
  const m = ctx.reviews.get(id);
  if (!m) return;
  const status = m.kind === "saved" ? m.mark.status : m.status;
  const comment = ctx.reviews.comment(id);
  ctx.reviews.clear(id);
  for (const t of document.querySelectorAll<HTMLTextAreaElement>(`textarea.rv-comment[data-id="${esc(id)}"][data-kind="mark"]`)) t.value = "";
  last = { kind: "clear", id, status, comment };
  showBanner("ok", html`${icon("check", 16)}<span class="undo-text" tabindex="-1">Removed your ${STATUS_LABEL[status].toLowerCase()} on ${what}.</span><button type="button" class="btn sm" data-act="r-undo" data-key="undo|undo">Undo</button>${dismiss}`, null);
}

/** Open the comment drawer for issue or group `id`. */
export function openReview(ctx: Ctx, kind: Kind, id: string, what: string): void {
  openDrawer(`Review: ${what}`, reviewDrawer(ctx, kind, id, what), id);
  document.getElementById(`rc-${id}`)?.focus();
}

/** Actions with data-act="r-…". */
export function reviewAction(ctx: Ctx, act: string, el: HTMLElement): void {
  const id = el.dataset["id"] ?? "";
  const kind = kindOf(el);
  const what = el.dataset["what"] ?? id;
  const box = (): HTMLTextAreaElement | null => document.querySelector<HTMLTextAreaElement>(`textarea.rv-comment[data-id="${esc(id)}"][data-kind="${kind}"]`);
  switch (act) {
    case "r-verdict": {
      const s = el.dataset["status"];
      if (!id || !isStatus(s)) return;
      el.closest("details")?.removeAttribute("open");
      if (s === "approved") {
        // One issue approved goes the same way as a part: through the banner, with an Undo.
        void approveIssues(ctx, what, [id]);
        return;
      }
      ctx.reviews.setVerdict(id, s);
      // A change or a question needs words: open the comment box, unless one for this id is already on screen.
      if (ctx.reviews.online && !box()) openReview(ctx, "mark", id, what);
      else box()?.focus();
      return;
    }
    case "r-ask": {
      const s = el.dataset["status"];
      if (!id || !isAskStatus(s)) return;
      ctx.reviews.setAsk(id, s);
      if (ctx.reviews.online && !box()) openReview(ctx, "ask", id, what);
      else box()?.focus();
      return;
    }
    case "r-confirm":
      return ctx.reviews.confirm(id);
    case "r-changes":
      return void openChanges(ctx, el);
    case "r-export":
    case "r-copy":
      return handoffAction(ctx, act, el);
    case "r-retry":
      return ctx.reviews.retry(id, kind);
    case "r-discard": {
      ctx.reviews.discard(id, kind);
      // The box shows what the server holds again: words nothing holds are not left on the page.
      const t = box();
      if (t) {
        t.value = kind === "ask" ? ctx.reviews.askComment(id) : ctx.reviews.comment(id);
        showCount(id, t.value);
      }
      return;
    }
    case "r-comment":
      return openReview(ctx, kind, id, what === id && kind === "ask" ? (nameOfGroup(ctx, id) ?? what) : what);
    case "r-clear":
      return removeReview(ctx, kind, id, what);
    case "r-mode": {
      const preview = el.dataset["mode"] === "preview";
      const ta = box();
      const pv = document.querySelector<HTMLElement>(`[data-preview-for="${esc(id)}"]`);
      if (!ta || !pv) return;
      ta.hidden = preview;
      pv.hidden = !preview;
      if (preview) pv.innerHTML = ta.value.trim() ? renderMarkdown(ta.value).value : '<p class="muted">Nothing to preview.</p>';
      for (const b of document.querySelectorAll<HTMLElement>(`[data-act=r-mode][data-id="${esc(id)}"]`)) b.setAttribute("aria-pressed", b.dataset["mode"] === el.dataset["mode"] ? "true" : "false");
      return;
    }
    case "r-send":
      ctx.reviews.sendNow(id, kind);
      return drawer()?.close();
    case "r-close":
      return drawer()?.close();
    case "r-approve-group": {
      const ids = mapData(ctx).groupIssues.get(id);
      if (ids && ids.length > 0 && !ctx.reviews.isBulkBusy()) void approveIssues(ctx, el.dataset["name"] ?? id, ids, id);
      return;
    }
    case "r-approve-again": {
      const again = retryable;
      if (again && !ctx.reviews.isBulkBusy()) void approve(ctx, again.name, again.ids, again.group, again.opId);
      return;
    }
    case "r-undo":
      return void undo(ctx);
    case "r-undo-close":
      return hideBanner();
  }
}

const nameOfGroup = (ctx: Ctx, group: string): string | null => {
  const D = mapData(ctx);
  for (const w of D.waves) {
    if (w.reviewId === group) return w.text.label;
    const s = w.slices.find((x) => x.reviewId === group);
    if (s) return s.label;
  }
  return null;
};

const showCount = (id: string, text: string): void => {
  const n = document.querySelector<HTMLElement>(`[data-count-for="${esc(id)}"]`);
  if (n) n.textContent = characters(text).toLocaleString("en-US");
};

/** The text box for `id` changed. */
export function onCommentInput(ctx: Ctx, ta: HTMLTextAreaElement): void {
  const id = ta.dataset["id"];
  if (!id) return;
  ta.style.height = "auto";
  ta.style.height = `${Math.min(ta.scrollHeight + 2, 420)}px`;
  showCount(id, ta.value);
  if (ta.dataset["kind"] === "ask") ctx.reviews.setAskComment(id, ta.value);
  else ctx.reviews.setComment(id, ta.value);
}

