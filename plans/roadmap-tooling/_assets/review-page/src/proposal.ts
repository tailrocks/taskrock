import type { Ctx, View } from "./ctx";
import { html, join, plural, type Raw } from "./html";
import { icon } from "./icons";
import { renderMarkdown } from "./md";
import type { Issue } from "./model";
import { hrefs } from "./router";
import type { Proposal, ProposalStepT } from "./schema";

type ProposalCut = Proposal["cuts"][number];
import { hueOf, stepWords } from "./map-content";
import { issueText } from "./sections";
import { openDrawer } from "./review-ui";
import { titleHtml, typeBadge } from "./ui";

// ---- ids and anchors. Every step, epic and task has one; `#/proposal?at=<id>` scrolls to it.
const A = {
  step: (n: number): string => `step-${n}`,
  /** An epic can sit in several waves, so its anchor names the step as well. */
  epic: (n: number, id: string): string => `epic-${n}-${id}`,
  task: (id: string): string => `task-${id}`,
};
interface Sec {
  readonly id: string;
  readonly label: string;
}
const sectionsOf = (ctx: Ctx): readonly Sec[] => [
  { id: "what", label: "What we are building" },
  { id: "glance", label: "The plan at a glance" },
  { id: "steps", label: `${stepWords(ctx.proposal.mode).Noun} by ${unit(ctx)}` },
  ...(ctx.proposal.cuts.length > 0 ? [{ id: "cuts", label: "Deferred, merged or dropped" }] : []),
  ...(ctx.proposal.relaxed.groups.length > 0 ? [{ id: "relaxed", label: "Dependencies we loosened to ship sooner" }] : []),
  { id: "owner", label: "Things only you can do" },
  { id: "risks", label: "Open risks and assumptions" },
];
const isWaves = (ctx: Ctx): boolean => ctx.proposal.mode === "waves";
const unit = (ctx: Ctx): string => stepWords(ctx.proposal.mode).noun;
/** "3" for step 3, "W1" for wave 1. */
const tag = (ctx: Ctx, n: number): string => (isWaves(ctx) ? `W${n}` : String(n));

// ---- lookups, built once per proposal. Building them also checks that proposal.json matches review.json.
interface Index {
  readonly stepOfEpic: ReadonlyMap<string, ProposalStepT>;
  readonly stepOfTask: ReadonlyMap<string, ProposalStepT>;
  readonly ownerNote: ReadonlyMap<string, { readonly note: string; readonly decided: boolean }>;
}
const indexes = new WeakMap<Ctx["proposal"], Index>();

function indexOf(ctx: Ctx): Index {
  const hit = indexes.get(ctx.proposal);
  if (hit) return hit;
  const stepOfEpic = new Map<string, ProposalStepT>();
  const stepOfTask = new Map<string, ProposalStepT>();
  const ownerNote = new Map<string, { note: string; decided: boolean }>();
  const need = (id: string): void => {
    if (!ctx.model.byId.has(id)) throw new Error(`proposal.json names ${id}, which is not in review.json. Run: bun scripts/gen-proposal.ts`);
  };
  for (const s of ctx.proposal.steps) {
    if (!s.reviewId.startsWith("wave/")) need(s.reviewId);
    for (const e of s.epics) {
      need(e.id);
      if (!stepOfEpic.has(e.id)) stepOfEpic.set(e.id, s);
      for (const t of e.taskIds ?? ctx.model.byId.get(e.id)?.children.map((c) => c.id) ?? []) stepOfTask.set(t, s);
    }
    for (const o of s.ownerTasks) {
      need(o.id);
      ownerNote.set(o.id, o);
    }
  }
  const made = { stepOfEpic, stepOfTask, ownerNote };
  indexes.set(ctx.proposal, made);
  return made;
}

function stepOf(ctx: Ctx, i: Issue): ProposalStepT | undefined {
  const idx = indexOf(ctx);
  if (i.kind === "Task") return idx.stepOfTask.get(i.id);
  if (i.kind === "Epic") return idx.stepOfEpic.get(i.id);
  return ctx.proposal.steps.find((s) => s.plans.includes(i.plan));
}

// ---- small text helpers
/** "00 F0.7" from "00 F0.7: Confirm ..."; "00 F3" for an epic; "Plan 00" for an initiative. */
export function refOf(i: Issue): string {
  return /^(\d+ [A-Za-z]+\d*(?:\.\d+)?):/.exec(i.title)?.[1] ?? (i.kind === "Initiative" ? `Plan ${i.plan.slice(0, 2)}` : i.key);
}

export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  let cut = s.slice(0, max).replace(/\s+\S*$/, "");
  if ((cut.match(/`/g)?.length ?? 0) % 2 === 1) cut = cut.slice(0, cut.lastIndexOf("`")).trimEnd();
  return `${cut.replace(/[\s,;:(]+$/, "")}…`;
}

/** The task title without its id. A title of under four words says little, so it borrows the start of the Outcome. */
export function shortTitle(i: Issue): string {
  // The repository is shown on its own, so a leading "In `repo`:" says nothing.
  const bare = (t: string): string => t.replace(/^In `[^`]+`:?\s*/, "");
  const title = bare(i.title.replace(/^\d+ [A-Za-z]+\d*\.\d+: /, "")).replace(/\.\.\.$/, "…");
  if (title.split(/\s+/).length >= 4) return title;
  const outcome = bare(i.summary);
  return outcome.length > title.length ? clip(outcome, 100) : title;
}

/** The colour of a step: a wave's own colour from the map, else the plan phase's hue. Both set `--hue`, which app.css reads. */
const hueAttr = (ctx: Ctx, s: ProposalStepT): Raw => (isWaves(ctx) ? html`data-w="${hueOf(s.n)}"` : html`style="--hue:hsl(${ctx.proposal.phases.find((p) => p.id === s.phase)?.hue ?? 210} 65% 48%)"`);
/** A step's name: from the one wave table, else as the plan wrote it. */
const nameOf = (ctx: Ctx, s: ProposalStepT): string => ctx.content.waves[s.phase]?.label ?? s.name;
const phaseLabel = (ctx: Ctx, s: ProposalStepT): string => ctx.proposal.phases.find((p) => p.id === s.phase)?.label ?? "";
const stepName = (ctx: Ctx, n: number): string => { const s = ctx.proposal.steps.find((x) => x.n === n); return s ? nameOf(ctx, s) : `#${n}`; };
const stepLabel = (ctx: Ctx, n: number): string => (isWaves(ctx) ? tag(ctx, n) : (ctx.proposal.steps.find((s) => s.n === n)?.label ?? `#${n}`));
const atLink = (id: string, label: Raw | string, cls = ""): Raw => html`<a class="${cls}" href="${hrefs.proposal(id)}" data-at="${id}">${label}</a>`;
const stepLink = (ctx: Ctx, n: number): Raw => atLink(A.step(n), html`${stepLabel(ctx, n)}: ${stepName(ctx, n)}`);

// ---- tasks and epics
function waitChip(ctx: Ctx, b: Issue, from: ProposalStepT | undefined): Raw {
  const s = stepOf(ctx, b);
  const other = s && s !== from ? html` <span class="chip-step">step ${s.n}</span>` : "";
  return html`<a class="chip" href="${hrefs.issue(b)}" title="${b.title}">${refOf(b)}${other}</a>`;
}

function taskRow(ctx: Ctx, i: Issue, step: ProposalStepT): Raw {
  const owner = i.agent === "Owner";
  const first = i.blockedBy.slice(0, 3);
  const rest = i.blockedBy.length - first.length;
  const waits = i.blockedBy.length === 0 ? html`<span class="tk-wait muted">Waits for nothing</span>` : html`<span class="tk-wait">Waits for ${join(first.map((b) => waitChip(ctx, b, step)))}${rest > 0 ? html` <button type="button" class="btn-link sm" data-act="p-details" data-id="${i.id}">+${rest} more</button>` : ""}</span>`;
  return html`<li class="tk ${owner ? "tk-owner" : ""}" id="${A.task(i.id)}">
    <div class="tk-main"><span class="tk-ref">${refOf(i)}</span><span class="tk-title">${titleHtml(shortTitle(i))}</span>${owner ? html`<span class="owner-badge">Only you</span>` : ""}</div>
    <div class="tk-meta"><span class="tk-repo">${icon("repo", 12)}${i.repoFull}</span>${waits}</div>
    <div class="tk-actions"><button type="button" class="btn sm" data-act="p-details" data-id="${i.id}">Open details</button><a class="btn sm" href="${hrefs.issue(i)}">Issue page</a></div>
  </li>`;
}

function epicRow(ctx: Ctx, e: ProposalStepT["epics"][number], step: ProposalStepT): Raw {
  const issue = ctx.model.byId.get(e.id);
  if (!issue) throw new Error(`Unknown epic ${e.id}`);
  return html`<article class="ep" id="${A.epic(step.n, e.id)}">
    <details class="ep-d"><summary><span class="ep-chev">${icon("chevron-right", 14)}</span>
      <span class="ep-text"><span class="ep-title"><span class="ep-ref">${refOf(issue)}</span>${e.title}</span><span class="ep-line">${e.line}</span></span>
      <span class="ep-count">${e.all > e.tasks ? html`${e.tasks} of ${plural(e.all, "task")}` : plural(e.tasks, "task")}${e.all > e.tasks ? html`<span class="ep-later">${e.all - e.tasks} later</span>` : ""}${e.owner > 0 ? html`<span class="ep-owner">${e.owner} yours</span>` : ""}</span></summary>
      <ul class="tk-list">${join(issue.children.filter((t) => !e.taskIds || e.taskIds.includes(t.id)).map((t) => taskRow(ctx, t, step)))}</ul></details>
  </article>`;
}

function ownerItem(ctx: Ctx, id: string, note: string, decided: boolean): Raw {
  const i = ctx.model.byId.get(id);
  if (!i) throw new Error(`Unknown owner task ${id}`);
  return html`<li class="ow"><span class="tk-ref">${refOf(i)}</span><span class="ow-note">${titleHtml(note)}${decided ? html` <span class="decided-badge">Already decided</span>` : ""}</span>
    <span class="ow-actions"><button type="button" class="btn-link sm" data-act="p-details" data-id="${id}">Open details</button></span></li>`;
}

function ownerBox(ctx: Ctx, s: ProposalStepT): Raw {
  if (s.ownerTasks.length === 0) return html`<p class="muted no-owner">Nothing in this step needs only you.</p>`;
  const open = s.ownerTasks.filter((o) => !o.decided).length;
  return html`<aside class="owner-box" aria-label="Only you can do these"><h4>${icon("person", 16)}Only you can do ${plural(open, "thing")} in this step</h4>
    <ul class="ow-list">${join(s.ownerTasks.map((o) => ownerItem(ctx, o.id, o.note, o.decided)))}</ul></aside>`;
}

// ---- sections
function linkChips(ctx: Ctx, list: ProposalStepT["waitsOn"]): Raw {
  return html`<ul class="chips">${join(list.map((l) => html`<li>${stepLink(ctx, l.step)} <span class="muted sm">${plural(l.links, "link")}</span></li>`))}</ul>`;
}

function stepSection(ctx: Ctx, s: ProposalStepT): Raw {
  const od = (nums: readonly number[]): Raw => html`<span class="od" title="Owner decision">${nums.map((n) => `OD-${n}`).join(", ")}</span>`;
  return html`<section class="step" id="${A.step(s.n)}" data-spy aria-labelledby="${A.step(s.n)}-h" ${hueAttr(ctx, s)}>
    <header class="step-head">
      <span class="step-n" aria-hidden="true">${tag(ctx, s.n)}</span>
      <div class="step-title">${isWaves(ctx) ? "" : html`<p class="phase-tag">${phaseLabel(ctx, s)}</p>`}<h3 id="${A.step(s.n)}-h">${nameOf(ctx, s)}</h3>
        <p class="step-counts">${plural(s.counts.epics, "task group")} · ${plural(s.counts.tasks, "task")}${s.counts.owner > 0 ? html` · <span class="owner-text">${s.counts.owner} only you</span>` : ""}</p></div>
    </header>
    <div class="prose">
      ${s.delivers ? html`<div class="delivers markdown">${renderMarkdown(s.delivers)}</div>` : ""}
      ${s.gets ? html`<h4>What you get at the end</h4><div class="markdown">${renderMarkdown(s.gets)}</div>` : ""}
      ${s.releases.length > 0 ? html`<h4>Released in ${s.releases.length} stages</h4><ol class="releases">${join(s.releases.map((r) => html`<li><div class="rel-head"><span class="rel-label">${r.label}</span><strong>${r.title}</strong><span class="muted sm">${plural(r.tasks, "task")}</span></div><div class="markdown">${renderMarkdown(r.text)}</div></li>`))}</ol>` : ""}
      ${s.contents ? html`<h4>What is in it</h4><div class="markdown">${renderMarkdown(s.contents)}</div>` : ""}
      ${s.critical.length > 0 ? html`<h4>Critical path${s.critical.length > 1 ? "s" : ""}</h4><ol class="critical">${join(s.critical.map((c) => html`<li class="markdown">${renderMarkdown(c)}</li>`))}</ol>` : ""}
      ${s.why ? html`<h4>Why it is needed</h4><p>${titleHtml(s.why)}</p>` : ""}
      ${s.unblocks.length > 0 ? html`<p class="unblocks"><strong>It unblocks:</strong></p>${linkChips(ctx, s.unblocks)}` : ""}
      ${s.decisions.length > 0 ? html`<h4>Key decisions</h4><ul class="decisions">${join(s.decisions.map((d) => html`<li>${titleHtml(d.text)} ${od(d.od)}</li>`))}</ul>` : ""}
      <h4>Before this can start</h4>
      ${s.waits ? html`<p>${titleHtml(s.waits)}</p>` : s.waitsOn.length === 0 ? html`<p>Nothing in another ${unit(ctx)}.</p>` : ""}
      ${s.waitsOn.length > 0 ? html`<p class="sm muted waits-label">Tasks in this ${unit(ctx)} wait for tasks in:</p>${linkChips(ctx, s.waitsOn)}` : ""}
      ${s.laterWaits.length > 0 ? html`<p class="sm muted waits-label">A few later task groups also wait for work in a later ${unit(ctx)}:</p>${linkChips(ctx, s.laterWaits)}` : ""}
      <div class="eps-head"><h4>Task groups</h4><button type="button" class="btn-link sm" data-act="p-toggle-all" data-id="${A.step(s.n)}">Open or close all</button></div>
      ${epicGroups(ctx, s)}
      ${ownerBox(ctx, s)}
    </div>
  </section>`;
}

/** Epics in order; a plan name heads each run when the step spans several plans. */
function epicGroups(ctx: Ctx, s: ProposalStepT): Raw {
  const groups: { name: string; epics: ProposalStepT["epics"] }[] = [];
  for (const e of s.epics) {
    const last = groups.at(-1);
    if (last && last.name === e.group) last.epics = [...last.epics, e];
    else groups.push({ name: e.group, epics: [e] });
  }
  const named = groups.length > 1;
  return html`<div class="eps">${join(groups.map((g) => html`${named ? html`<h5 class="grp">${g.name}</h5>` : ""}${join(g.epics.map((e) => epicRow(ctx, e, s)))}`))}</div>`;
}

function glance(ctx: Ctx): Raw {
  const P = ctx.proposal;
  const total = P.steps.length;
  const phases = P.phases.map((p) => ({ ...p, steps: P.steps.filter((s) => s.phase === p.id) })).filter((p) => p.steps.length > 0);
  if (isWaves(ctx)) {
    return html`<ol class="phases waves">${join(P.steps.map((s) => html`<li class="phase" ${hueAttr(ctx, s)}><ol class="gl-list"><li>${atLink(A.step(s.n), html`<span class="gl-n">${tag(ctx, s.n)}</span><span class="gl-body"><strong>${nameOf(ctx, s)}</strong><span class="gl-short">${s.short}</span><span class="gl-counts">${plural(s.counts.epics, "task group")} · ${plural(s.counts.tasks, "task")}${s.counts.owner > 0 ? html` · <span class="owner-text">${s.counts.owner} yours</span>` : ""}</span></span>`, "gl")}</li></ol></li>`))}</ol>
      <p class="muted sm">${total} waves, in priority order. Wave 0 is what you must decide or set up now.</p>`;
  }
  return html`<ol class="phasebar" aria-label="The phases, in build order">${join(phases.map((p) => html`<li style="--hue:hsl(${p.hue} 65% 48%);flex-grow:${p.steps.length}"><span>${p.label}</span></li>`))}</ol>
    <ol class="phases">${join(phases.map((p) => html`<li class="phase" style="--hue:hsl(${p.hue} 65% 48%)"><h3 class="phase-h">${p.label}</h3>
      <ol class="gl-list">${join(p.steps.map((s) => html`<li>${atLink(A.step(s.n), html`<span class="gl-n">${tag(ctx, s.n)}</span><span class="gl-body"><strong>${nameOf(ctx, s)}</strong><span class="gl-short">${s.short}</span><span class="gl-counts">${plural(s.counts.epics, "task group")} · ${plural(s.counts.tasks, "task")}${s.counts.owner > 0 ? html` · <span class="owner-text">${s.counts.owner} yours</span>` : ""}</span></span>`, "gl")}</li>`))}</ol></li>`))}</ol>
    <p class="muted sm">${plural(total, unit(ctx))}, in dependency order. Several can run side by side. Each step says what it waits for.</p>`;
}

function whatSection(ctx: Ctx): Raw {
  const { intro } = ctx.proposal;
  const cards = (list: readonly { name: string; text: string }[]): Raw => html`<ul class="cards">${join(list.map((c) => html`<li><strong>${c.name}</strong><span>${c.text}</span></li>`))}</ul>`;
  // A plan with no products, foundation or rules written down gets no empty stack.
  const stacked = intro.products.length + intro.foundation.length + intro.rules.length > 0;
  return html`<p>${intro.paragraph}</p>${stacked ? html`
    <figure class="stack" aria-label="The products, the shared foundation and the rules">
      <div class="stack-row"><h3>Products</h3>${cards(intro.products)}</div>
      <div class="stack-arrow" aria-hidden="true">${icon("chevron-down", 16)} built on ${icon("chevron-down", 16)}</div>
      <div class="stack-row found"><h3>Shared foundation</h3>${cards(intro.foundation)}</div>
      <div class="stack-arrow" aria-hidden="true">${icon("chevron-down", 16)} guided by ${icon("chevron-down", 16)}</div>
      <div class="stack-row rules"><h3>Rules</h3>${cards(intro.rules)}</div>
    </figure>` : ""}`;
}

function ownerSection(ctx: Ctx): Raw {
  const P = ctx.proposal;
  const pending = P.steps.flatMap((s) => s.ownerTasks).filter((o) => !o.decided).length;
  return html`<p>These ${pending} tasks need you, in the order of the ${unit(ctx)}s. ${P.totals.owner - pending} more are decisions you already made, recorded as closed issues.</p>
    ${join(P.steps.filter((s) => s.ownerTasks.length > 0).map((s) => html`<div class="ow-step"><h3>${stepLink(ctx, s.n)} <span class="counter">${s.ownerTasks.length}</span></h3><ul class="ow-list">${join(s.ownerTasks.map((o) => ownerItem(ctx, o.id, o.note, o.decided)))}</ul></div>`))}`;
}

function wavesNote(ctx: Ctx): Raw {
  return html`<div class="note"><p><strong>Waves are priority, not serial gates.</strong> A task can start as soon as its blockers are done and a builder is free.</p>
    <p>Each product sits under its priority wave: Atlas under W1, Panoptes under W2, and so on. A task group or an initiative closes in the wave of its <em>last</em> task. So the Atlas initiative closes in W6, because three deferred Atlas tasks sit there. Those, and the other deferred tasks, are later. A task group row that says "12 of 15 tasks" has its other tasks in a later wave.</p>
    ${join(ctx.proposal.notes.map((n) => html`<div class="markdown">${renderMarkdown(n)}</div>`))}</div>`;
}

const ACTION_HEAD: Readonly<Record<string, string>> = { drop: "Dropped: no work to do", merge: "Merged into one task", defer: "Deferred" };

function issueChip(ctx: Ctx, id: string): Raw {
  const i = ctx.model.byId.get(id);
  return i ? html`<a class="chip" href="${hrefs.issue(i)}" title="${i.title}">${refOf(i)}</a>` : html`<span class="chip">${id}</span>`;
}

function relaxedSection(ctx: Ctx): Raw {
  const r = ctx.proposal.relaxed;
  const pairs = r.groups.reduce((a, g) => a + g.pairs.length, 0);
  return html`<p>A dependency is a task that must finish before another can start. The planner removed ${pairs} of them because the work behind them is not really needed first. Related ones are grouped, and each group says why. The tasks stay linked on the issue pages as before.</p>
    ${r.key ? html`<h3 class="sub">The five that change W1 the most</h3><div class="markdown">${renderMarkdown(r.key)}</div>` : ""}
    <h3 class="sub">All groups</h3>
    <ul class="risks">${join(r.groups.map((g) => html`<li><p>${titleHtml(g.reason)}</p><p class="pairs sm">${join(g.pairs.map((p) => html`<span class="pair">${issueChip(ctx, p.from)}<span class="muted" aria-label="no longer waits for">↛</span>${issueChip(ctx, p.to)}</span>`))}</p></li>`))}</ul>`;
}

function cutsSection(ctx: Ctx): Raw {
  const byAction = new Map<string, { reason: string; items: ProposalCut[] }[]>();
  for (const c of ctx.proposal.cuts) {
    const groups = byAction.get(c.action) ?? [];
    const g = groups.find((x) => x.reason === c.reason);
    if (g) g.items.push(c);
    else groups.push({ reason: c.reason, items: [c] });
    byAction.set(c.action, groups);
  }
  const heads = ["drop", "merge", "defer"].filter((a) => byAction.has(a));
  return html`<p>Work the priority plan leaves out for now, with the reason. ${ctx.proposal.cuts.length} tasks in all. No required outcome is weakened: every deferred honesty item is covered by an existing coverage flag or reason code.</p>
    ${join(heads.map((a) => html`<h3 class="sub">${ACTION_HEAD[a] ?? a} <span class="counter">${(byAction.get(a) ?? []).reduce((n, g) => n + g.items.length, 0)}</span></h3>
      <ul class="risks">${join((byAction.get(a) ?? []).map((g) => html`<li><p>${titleHtml(g.reason)}</p><ul class="cut-items">${join(g.items.map((c) => html`<li>${issueChip(ctx, c.id)} <span>${titleHtml(c.title)}</span>${c.into ? html` <span class="muted sm">into</span> ${issueChip(ctx, c.into)}` : ""}</li>`))}</ul></li>`))}</ul>`))}`;
}

function risksSection(ctx: Ctx): Raw {
  return html`<p>The important open items and assumptions, taken from the plans' risks and open items.</p>
    <ul class="risks">${join(ctx.proposal.risks.map((r) => html`<li><p>${titleHtml(r.text)}</p><p class="sm muted">${r.step === 0 ? "Whole plan" : stepLink(ctx, r.step)} · ${r.source}</p></li>`))}</ul>`;
}

function toc(ctx: Ctx): Raw {
  const P = ctx.proposal;
  return html`<nav class="prop-toc" aria-label="On this page"><ol>
    ${join(sectionsOf(ctx).map((s, n) => html`<li>${atLink(s.id, html`<span class="toc-n">${n + 1}</span>${s.label}`)}${s.id === "steps" ? html`<ol class="toc-steps">${join(P.steps.map((st) => html`<li ${hueAttr(ctx, st)}>${atLink(A.step(st.n), html`<span class="toc-dot"></span><span class="toc-sn">${tag(ctx, st.n)}</span>${nameOf(ctx, st)}`)}</li>`))}</ol>` : ""}</li>`))}
  </ol></nav>`;
}

function jumpSelect(ctx: Ctx): Raw {
  return html`<div class="prop-jump"><label class="visually-hidden" for="prop-select">Jump to a section or step</label>
    <select id="prop-select" class="prop-select">
      <optgroup label="Sections">${join(sectionsOf(ctx).map((s, n) => html`<option value="${s.id}">${n + 1}. ${s.label}</option>`))}</optgroup>
      <optgroup label="${stepWords(ctx.proposal.mode).Noun}s">${join(ctx.proposal.steps.map((s) => html`<option value="${A.step(s.n)}">${stepLabel(ctx, s.n)}: ${nameOf(ctx, s)}</option>`))}</optgroup>
    </select></div>`;
}

// ---- the drawer: full issue text for a task, or the comment box of a step or epic
function waitList(ctx: Ctx, i: Issue): Raw {
  const from = stepOf(ctx, i);
  if (i.blockedBy.length === 0) return html`<p class="muted">Waits for nothing.</p>`;
  return html`<p class="pd-label">Waits for ${i.blockedBy.length}</p><ul class="pd-waits">${join(i.blockedBy.map((b) => html`<li>${waitChip(ctx, b, from)} <span class="muted sm">${titleHtml(shortTitle(b))}</span></li>`))}</ul>`;
}

function taskDrawer(ctx: Ctx, i: Issue): Raw {
  const step = stepOf(ctx, i);
  const owner = ctx.proposal.steps.flatMap((s) => s.ownerTasks).find((o) => o.id === i.id);
  const epic = i.parent;
  return html`<div class="pd-meta">${typeBadge(i.kind)}${i.agent === "Owner" ? html`<span class="owner-badge">Only you</span>` : ""}<span class="muted sm">${i.repoFull}#${i.number}</span></div>
    <h3 class="pd-h">${titleHtml(i.title)}</h3>
    ${epic && step ? html`<p class="sm muted">In task group ${atLink(A.epic(step.n, epic.id), refOf(epic))} of ${stepLink(ctx, step.n)}</p>` : ""}
    ${owner ? html`<p class="pd-note">${titleHtml(owner.note)}</p>` : ""}
    ${waitList(ctx, i)}
    <div class="markdown pd-md" data-text-for="${i.id}">${issueText(i.id)}</div>
    <p class="pd-foot"><a class="btn btn-primary" href="${hrefs.issue(i)}">${icon("issue-open", 14)}Open the issue page</a></p>`;
}

// ---- actions, called from main.ts for every data-act that starts with "p-"
export function proposalAction(ctx: Ctx, act: string, el: HTMLElement): void {
  const id = el.dataset["id"] ?? "";
  switch (act) {
    case "p-details": {
      const i = ctx.model.byId.get(id);
      if (i) openDrawer(`${refOf(i)}: details`, taskDrawer(ctx, i), null);
      return;
    }
    case "p-toggle-all": {
      const list = [...document.querySelectorAll<HTMLDetailsElement>(`#${CSS.escape(id)} details.ep-d`)];
      const open = list.some((d) => !d.open);
      for (const d of list) d.open = open;
      return;
    }
  }
}

// ---- scrolling, deep links and the current-section highlight
const smooth = (): ScrollBehavior => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

/** Scroll to a step, epic or task, opening the epic that holds it. Updates the URL without a re-render. */
export function jumpTo(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  for (let p: Element | null = el; p; p = p.parentElement) if (p instanceof HTMLDetailsElement) p.open = true;
  if (el.matches(".ep")) el.querySelector("details")?.setAttribute("open", "");
  el.scrollIntoView({ behavior: smooth(), block: "start" });
  history.replaceState(null, "", hrefs.proposal(id));
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
}

let spy: IntersectionObserver | null = null;
function watchSections(root: HTMLElement): void {
  spy?.disconnect();
  const targets = [...root.querySelectorAll<HTMLElement>("[data-spy]")];
  const live = new Set<HTMLElement>();
  const select = root.querySelector<HTMLSelectElement>("#prop-select");
  const show = (): void => {
    const cur = targets.filter((t) => live.has(t)).at(-1) ?? targets[0];
    for (const a of root.querySelectorAll<HTMLElement>(".prop-toc a[data-at]")) {
      if (a.dataset["at"] === cur?.id) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    }
    if (select && cur) select.value = cur.id;
  };
  spy = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!(e.target instanceof HTMLElement)) continue;
        if (e.isIntersecting) live.add(e.target);
        else live.delete(e.target);
      }
      show();
    },
    { rootMargin: "-100px 0px -60% 0px" },
  );
  for (const t of targets) spy.observe(t);
}

// ---- the view
export function proposalView(ctx: Ctx, params: URLSearchParams): View {
  indexOf(ctx);
  const P = ctx.proposal;
  const secs = sectionsOf(ctx);
  const u = unit(ctx);
  const bodyOf = (id: string): Raw => {
    switch (id) {
      case "what":
        return whatSection(ctx);
      case "glance":
        return glance(ctx);
      case "steps":
        return html`<p>One section for each ${u}${isWaves(ctx) ? ", in priority order" : ", in build order"}. Open a task group to see its tasks. Each task has <strong>Open details</strong> for the full issue text, and a link to its issue page.</p>${isWaves(ctx) ? wavesNote(ctx) : ""}${join(P.steps.map((s) => stepSection(ctx, s)))}`;
      case "relaxed":
        return relaxedSection(ctx);
      case "cuts":
        return cutsSection(ctx);
      case "owner":
        return ownerSection(ctx);
      default:
        return risksSection(ctx);
    }
  };
  const sections = join(secs.map((s, n) => html`<section class="sec" id="${s.id}" data-spy aria-labelledby="${s.id}-h"><h2 id="${s.id}-h"><span class="sec-n">${n + 1}</span>${s.label}</h2>${bodyOf(s.id)}</section>`));
  return {
    title: "Proposal",
    body: html`${jumpSelect(ctx)}<div class="container prop-layout">${toc(ctx)}
      <article class="prop-main">
        <header class="prop-hero"><p class="eyebrow">Reference · the full plan</p><h1>${ctx.dataset.name}, ${u} by ${u}</h1>
          <p class="lead">The whole plan in one long page, for looking things up. To review, use the <a href="${hrefs.map({ level: 0 })}">map</a>, then your <a href="${hrefs.review()}">review</a>.</p>
          <ul class="stat-row"><li><strong>${P.totals.steps}</strong> ${u}s</li><li><strong>${P.totals.epics}</strong> task groups</li><li><strong>${P.totals.tasks}</strong> tasks</li><li class="owner-text"><strong>${P.totals.owner}</strong> only you can do</li><li><strong>${P.totals.decisions}</strong> decisions</li></ul>
          <p class="muted sm">Nothing here exists on GitHub yet. ${atLink("steps", `Jump to the ${u}s`)} or <a href="${hrefs.browse}">browse the planned issues</a>.</p></header>
        ${sections}
        <p class="muted sm src">Counts and task lists come from the issue data file. Regenerate with <code>bun scripts/gen-proposal.ts</code>.</p>
      </article></div>
      `,
    after: (root) => {
      watchSections(root);
      root.querySelector<HTMLSelectElement>("#prop-select")?.addEventListener("change", (e) => {
        if (e.target instanceof HTMLSelectElement) jumpTo(e.target.value);
      });
      const at = params.get("at");
      if (at) requestAnimationFrame(() => jumpTo(at));
    },
  };
}
