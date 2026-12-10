import type { Ctx, View } from "./ctx";
import { html, join, num, plural, type Raw } from "./html";
import { icon } from "./icons";
import { mapData, progressOf, sliceState, waveState, type MapData, type Progress, type Wave } from "./mapdata";
import { partName } from "./names";
import { placeOf, type Place } from "./places";
import { advanced } from "./mode";
import { renderComment } from "./md";
import { hrefs, withParams } from "./router";
import { storyOf } from "./story";
import { shortDigest } from "./applied";
import { OUTDATED_TEXT, STATUS_LABEL } from "./reviews";
import type { ReplyT } from "./schema";
import { replaceKeepingFocus } from "./focus";
import { changesBlock, fillFirstChanges, firstChangeSlot, replyBlock } from "./changes-ui";
import { gatesOf } from "./gates";
import { applyBlock, exportBlock, refreshExport, requests } from "./handoff";
import { healthStrip } from "./health-ui";
import { partRowActions } from "./review-ui";
import { avatar, blankslate, groupPill, issueWords, markPill, ring } from "./ui";

// Your review, by part. One progress model on every page and in both modes: N of M issues approved, P of Q parts approved.
// Everything you asked sits first. Each part has its own buttons, so a whole review is a few clicks, not a trip through every page.

/** One thing that needs the owner: a question, a change, or an approval whose text changed. */
interface Item {
  readonly p: Place;
  readonly what: "question" | "change" | "stale";
  readonly ask: boolean;
  readonly words: string;
  readonly said: string;
  /** What an agent answered under a question. */
  readonly reply: ReplyT | null;
}
const ORDER = { question: 0, change: 1, stale: 2 } as const;
const CAP = 30;

function items(ctx: Ctx, D: MapData): Item[] {
  const out: Item[] = [];
  for (const [id, a] of ctx.reviews.askedGroups()) {
    const p = placeOf(ctx, D, id, true);
    if (p) out.push({ p, what: a.status, ask: true, words: ctx.reviews.askComment(id), said: "", reply: a.reply });
  }
  for (const [id, m] of ctx.reviews.marked()) {
    const p = placeOf(ctx, D, id, false);
    if (!p || m.orphan) continue;
    const mine = ctx.reviews.markLookup(id);
    if (!mine) continue;
    if (mine.outdated) out.push({ p, what: "stale", ask: false, words: m.comment, said: STATUS_LABEL[m.status], reply: null });
    else if (mine.status !== "approved") out.push({ p, what: mine.status, ask: false, words: m.comment, said: "", reply: m.reply });
  }
  return out.sort((a, b) => ORDER[a.what] - ORDER[b.what] || (a.p.wave?.n ?? 99) - (b.p.wave?.n ?? 99) || a.p.name.localeCompare(b.p.name));
}

function itemRow(ctx: Ctx, x: Item): Raw {
  const text = x.words.trim();
  const pill = x.ask ? html`<span class="rv-pill rv-${x.what}">${icon(x.what === "question" ? "question" : "comment-edit", 12)}${x.what === "question" ? "Question asked" : "Change asked"}</span>` : markPill(ctx.reviews, x.p.id);
  return html`<li class="rv-row" ${x.p.wave ? html`data-w="${x.p.wave.hue}"` : ""}>
    <div class="rv-row-head">${x.p.wave && advanced() ? html`<span class="mp-wtag">${x.p.wave.id}</span>` : ""}<a class="row-link" href="${x.p.href}">${x.p.name}</a><span class="muted sm">${x.p.kind}</span>${pill}</div>
    ${x.what === "stale" ? html`<p class="rv-stale-note">${OUTDATED_TEXT}. You said: ${x.said}.</p>${firstChangeSlot(ctx, x.p.id)}` : ""}
    ${text ? html`<div class="comment-box slim"><div class="comment-head">${avatar("Owner", 20)}<strong>You</strong></div><div class="comment-body markdown" dir="auto">${renderComment(x.words)}</div></div>` : ""}
    ${replyBlock(x.reply, x.what)}
    ${x.what === "stale" ? changesBlock(ctx, x.p.id) : ""}
    <div class="rv-row-act"><a class="btn sm" href="${x.p.href}">${icon("arrow-right", 14)}Open</a>${x.what === "stale" ? html`<button type="button" class="btn sm" data-act="r-confirm" data-id="${x.p.id}" data-key="${x.p.id}|confirm">${icon("check", 14)}Still true: ${x.said}</button>` : ""}</div></li>`;
}

const rows = (ctx: Ctx, xs: readonly Item[], id: string): Raw => html`<ul class="rv-list" id="${id}">${join(xs.slice(0, CAP).map((x) => itemRow(ctx, x)))}</ul>${xs.length > CAP ? html`<p class="muted sm">and ${num(xs.length - CAP)} more.</p>` : ""}`;

/** Your open questions and change requests. Nothing is drawn for a list with nothing in it. */
function askedSection(ctx: Ctx, D: MapData): Raw {
  const asked = items(ctx, D).filter((x) => x.what !== "stale");
  return asked.length > 0 ? html`<section class="rv-sec" aria-labelledby="att-h"><h2 id="att-h">Your open questions and change requests <span class="counter">${asked.length}</span></h2>${rows(ctx, asked, "rv-attention")}</section>` : html``;
}

/**
 * Needs another look: the approvals that no longer match the plan, each with the line that changed and a way to read the rest. It sits above
 * the parts, so the issues a part's Approve left alone are on the page and not in a message that goes away. Nothing is drawn with none.
 */
function staleSection(ctx: Ctx, D: MapData): Raw {
  const stale = items(ctx, D).filter((x) => x.what === "stale");
  return stale.length > 0 ? html`<section class="rv-sec" aria-labelledby="stale-h"><h2 id="stale-h">Needs another look (${stale.length})</h2>
      <p class="muted sm">${plural(stale.length, "approval")} no longer match${stale.length === 1 ? "es" : ""} the plan text: the issue changed after you approved it. Read what changed, then confirm it or ask about it.</p>${rows(ctx, stale, "rv-stale-list")}</section>` : html``;
}

/** The first out-of-date issue, for the header link; null when none. */
export function firstStale(ctx: Ctx): { readonly name: string; readonly href: string } | null {
  const D = mapData(ctx);
  const x = items(ctx, D).find((i) => i.what === "stale");
  return x ? { name: x.p.name, href: x.p.href } : null;
}

/** What a failing plan check says to the owner: how many, and who can fix it. Advanced names them. */
function failingChecks(ctx: Ctx): string[] {
  const bad = ctx.health.checks.filter((c) => c.status === "fail");
  if (bad.length === 0) return [];
  const count = `${plural(bad.length, "plan check")} ${bad.length === 1 ? "fails" : "fail"}`;
  return [advanced() ? `${count}: ${bad.map((c) => `${c.label} (${c.detail})`).join("; ")}` : `${count}: ask the plan's author`];
}

/** "1 change request (covers 130 issues)": the requests as the owner made them, and how many issues they reach when that is more. */
function requestsOpen(r: Progress["requests"]): string {
  const n = r.change + r.question;
  const what = r.question === 0 ? plural(r.change, "change request") : r.change === 0 ? plural(r.question, "question") : `${n} questions and change requests`;
  return `${what} open${r.covers > n ? ` (covers ${plural(r.covers, "issue")})` : ""}`;
}

/**
 * Whether the plan can be applied, derived from the marks and the plan checks; it creates nothing. Only what is not yet true is listed.
 * A check that fails blocks it. A check that only warns does not: it is shown in Advanced and never makes the plan wait.
 */
function readiness(ctx: Ctx): Raw {
  const p = progressOf(ctx);
  const c = p.issues;
  const r = p.requests;
  // A failing plan check or an issue with no part is a fault (a cross). What is only not done yet is a state, not an alarm: it has no cross.
  const faults: string[] = [...failingChecks(ctx), ...(ctx.unassigned.length === 0 ? [] : [`${plural(ctx.unassigned.length, "issue")} ${ctx.unassigned.length === 1 ? "belongs" : "belong"} to no part and cannot be approved`])];
  const waiting: string[] = [
    ...(c.approved === c.total && c.total > 0 ? [] : [c.approved === 0 ? `Nothing is approved yet. Apply unlocks when all ${plural(c.total, "issue")} are approved.` : `${num(c.total - c.approved)} of ${plural(c.total, "issue")} not approved yet`]),
    ...(c.stale === 0 ? [] : [`${plural(c.stale, "approval")} out of date`]),
    ...(r.change + r.question === 0 ? [] : [requestsOpen(r)]),
  ];
  const failing = [...faults, ...waiting];
  const ready = failing.length === 0;
  const byRepo = new Map<string, number>();
  for (const i of ctx.model.issues) byRepo.set(i.repoFull, (byRepo.get(i.repoFull) ?? 0) + 1);
  const digest = ctx.digest == null ? null : html`Plan digest <strong>${shortDigest(ctx.digest)}</strong> <details class="rv-digest"><summary>Show full</summary><code>${ctx.digest}</code></details>`;
  const next = ready
    ? html`<p class="rv-next-step"><strong>Next:</strong> Ask the agent to run apply.${digest ? html` ${digest}. The apply run prints the same eight characters in its summary on GitHub; compare them there before you approve it.` : ""}</p>
      <p class="muted sm">Your approvals here are recorded in this browser's review store only; the approval on GitHub is the human act.</p>`
    : html`<ul class="rv-checks">${join([...faults.map((text) => html`<li class="no">${icon("x", 14)}<span class="visually-hidden">Not done: </span>${text}</li>`), ...waiting.map((text) => html`<li class="wait">${icon("clock", 14)}<span class="visually-hidden">Not done yet: </span>${text}</li>`)])}</ul>${digest ? html`<p class="muted sm">${digest}.</p>` : ""}`;
  return html`<section class="rv-sec rv-ready ${ready ? "is-ready" : ""}" aria-labelledby="rd-h"><h2 id="rd-h">${ready ? icon("check", 16) : icon("clock", 16)}${ready ? "Review complete" : "Not complete yet"}</h2>
    ${next}
    <p class="muted sm">Apply would create ${plural(ctx.model.issues.length, "issue")} in ${plural(byRepo.size, "repository", "repositories")}. Nothing is created until you run apply.</p></section>`;
}

/** The head of a part's row: its ring, name, counts and state. It is all that changes when a mark does, so it is all that is drawn again. */
function partHead(ctx: Ctx, w: Wave): Raw {
  const st = waveState(ctx, w);
  return html`<span aria-hidden="true">${ring(st.counts, 40, "", html`<span class="mp-ic" style="width:26px;height:26px">${icon(w.text.icon, 14)}</span>`)}</span>
      <div class="rv-wave-text"><a class="row-link" href="${hrefs.map({ kind: "part", part: w.id })}">${advanced() ? html`<span class="mp-wtag">${w.id}</span>` : ""}${partName(ctx, w)}</a><span class="muted sm">${issueWords(st.counts)}</span></div>
      <span class="rv-wave-v rv-slot" data-group="${w.reviewId}">${groupPill(st)}</span>`;
}

function partRow(ctx: Ctx, w: Wave, next: Wave | undefined, open: boolean): Raw {
  const st = waveState(ctx, w);
  const name = partName(ctx, w);
  const adv = advanced();
  return html`<li class="rv-wave" data-w="${w.hue}" data-part="${w.id}"><div class="rv-wave-head">${partHead(ctx, w)}</div>
    <div class="rv-wave-act">${partRowActions(ctx, { id: w.reviewId, name, issueIds: w.issueIds })}${st.verdict !== "none" && next ? html`<a class="btn-link sm" href="${hrefs.map({ kind: "part", part: next.id })}" data-key="${w.id}|next">Next part: ${partName(ctx, next)} ${icon("arrow-right", 12)}</a>` : ""}${adv ? html`<a class="btn sm" href="${open ? withParams("#/review", {}) : withParams("#/review", { part: w.id })}" aria-expanded="${open ? "true" : "false"}">${open ? "Hide" : "Show"} task groups</a>` : ""}</div>
    ${adv && open ? html`<ul class="rv-grps">${join(w.slices.map((s) => html`<li class="rv-grp"><a class="row-link" href="${hrefs.map({ kind: "group", part: w.id, epic: s.id })}">${s.label}</a><span class="rv-slot" data-group="${s.reviewId}">${groupPill(sliceState(ctx, s))}</span><span class="muted sm">${issueWords(sliceState(ctx, s).counts)}</span></li>`))}</ul>` : ""}</li>`;
}

/** The progress side of the page: the ring, whether the plan is ready, and where the decisions are. It changes with every mark. */
function sideHtml(ctx: Ctx, D: MapData): Raw {
  const p = progressOf(ctx);
  const c = p.issues;
  const next = D.waves.find((w) => waveState(ctx, w).verdict !== "approved");
  const gates = gatesOf(D).length;
  return html`<section class="rv-top"><span aria-hidden="true">${ring(c, 88, "", html`<span class="rv-pct">${Math.floor((c.approved / c.total) * 100)}%</span>`)}</span>
        <div class="rv-top-text"><p class="rv-big"><strong>${num(c.approved)}</strong> of ${plural(c.total, "issue")} approved</p><p class="muted">${p.parts.approved} of ${p.parts.total} parts approved.${next ? "" : " Every part is approved."}</p>
          ${next ? html`<p><a class="btn btn-primary" href="${hrefs.map({ kind: "part", part: next.id })}" data-key="rv-next">${icon("arrow-right", 14)}Next part: ${partName(ctx, next)}</a></p>` : ""}</div></section>
        ${readiness(ctx)}
        ${gates > 0 ? html`<p class="muted sm rv-gates-link">${plural(gates, "decision")} ${gates === 1 ? "waits" : "wait"} for you. <a href="${hrefs.map({ kind: "plan" }, { at: "asks" })}" data-key="rv-gates">See them on the Overview</a>.</p>` : ""}`;
}

const hasRequests = (ctx: Ctx): boolean => {
  const r = requests(ctx);
  return r.changes.length + r.questions.length > 0;
};

export function reviewView(ctx: Ctx, params: URLSearchParams): View {
  const D = mapData(ctx);
  const c = progressOf(ctx).issues;
  const open = params.get("part") ?? "";
  const body =
    c.total === 0
      ? blankslate("Nothing to review", "This plan has no issues.", "check")
      : ctx.reviews.load.kind === "loading"
        ? html`<div class="rv-skeleton" role="status" aria-busy="true"><span class="visually-hidden">Loading your reviews…</span><div class="rv-sk-top"></div><div class="rv-sk-row"></div><div class="rv-sk-row"></div><div class="rv-sk-row"></div></div>`
        : html`${ctx.reviews.load.kind === "failed" ? html`<p class="sv bad rv-load">Your earlier verdicts could not be loaded. They are not lost; the page tries again by itself.</p>` : ""}
      ${healthStrip(ctx)}
      <div class="rv-split"><div class="rv-split-main"><div id="rv-stale-wrap">${staleSection(ctx, D)}</div><section class="rv-sec" aria-labelledby="by-h"><h2 id="by-h">The parts of the plan</h2><ul class="rv-waves">${join(D.waves.map((w, i) => partRow(ctx, w, D.waves[i + 1], w.id === open)))}</ul></section>
      <div id="rv-attn">${askedSection(ctx, D)}</div><div id="rv-export-wrap" data-has="${hasRequests(ctx) ? "1" : "0"}">${hasRequests(ctx) ? exportBlock(ctx) : ""}</div>${ctx.applied.kind !== "none" ? applyBlock(ctx) : ""}</div>
      <aside class="rv-split-side" aria-label="Your progress">${sideHtml(ctx, D)}</aside></div>`;
  return {
    title: "Your review",
    body: html`<div class="container page-body rv-page"><h1 class="page-h">Your review</h1>
      <p class="muted">Give each part a verdict: approve it, ask for a change, or ask a question. Approving a part approves every issue in it that has no open request and has not changed since you read it.</p>
      <p class="muted" id="rv-decides">${storyOf(ctx).status}</p>
      ${body}</div>`,
    after: () => {
      fillFirstChanges(ctx, document);
      // A link to #/review?status=stale lands on the list of what needs another look.
      if (params.get("status") === "stale") document.getElementById("stale-h")?.scrollIntoView({ block: "start" });
    },
    // A mark changes the side and each part's head. The rows' buttons and pills are patched where they are, so nothing else is drawn again.
    onReview: () => {
      const side = document.querySelector(".rv-split-side");
      if (!side) return true;
      replaceKeepingFocus(side, sideHtml(ctx, D).value);
      const attn = document.getElementById("rv-attn");
      if (attn) replaceKeepingFocus(attn, askedSection(ctx, D).value);
      const stale = document.getElementById("rv-stale-wrap");
      if (stale) replaceKeepingFocus(stale, staleSection(ctx, D).value);
      fillFirstChanges(ctx, document);
      // The export appears with the first request and goes with the last; while there are requests it only refreshes its text.
      const wrap = document.getElementById("rv-export-wrap");
      if (wrap && (wrap.dataset["has"] === "1") !== hasRequests(ctx)) {
        wrap.dataset["has"] = hasRequests(ctx) ? "1" : "0";
        wrap.innerHTML = hasRequests(ctx) ? exportBlock(ctx).value : "";
      }
      refreshExport(ctx);
      for (const w of D.waves) {
        const head = document.querySelector(`.rv-wave[data-part="${CSS.escape(w.id)}"] .rv-wave-head`);
        if (head) replaceKeepingFocus(head, partHead(ctx, w).value);
      }
      return false;
    },
  };
}
