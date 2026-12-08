import { issuesText } from "./names";
import type { Issue } from "./model";
import type { Ctx, View } from "./ctx";
import { html, join, num, plural, type Raw } from "./html";
import { icon } from "./icons";
import { clip, issueLine, labelOf, taskHref } from "./labels";
import { isOwner, mapData, prepOf, sliceState, stepText, waveState, type MapData, type Wave } from "./mapdata";
import { replaceKeepingFocus } from "./focus";
import { gatesOf, neededBy, type Gate } from "./gates";
import { dayText } from "./dates";
import { ageText, type ScheduleFacts } from "./facts";
import { reviewLine } from "./health-ui";
import { advanced } from "./mode";
import { partActions } from "./review-ui";
import { hrefs } from "./router";
import type { PartStory, PlanScheduleT, Proposal, Risk, WrittenStory, YearEnd } from "./schema";
import { groupPill, issueWords, markPill, titleHtml } from "./ui";
import type { ReviewStore } from "./reviews";
import { partName } from "./names";

// The story of the plan (#/) and one page per part (#/outcome/<part>). Answer first, outcomes before tasks, plain words.
// The words come from the plan's content file; a plan without one gets a story built from its proposal.

/** One part's place against 31 December at one pace. */
export interface PaceYear extends YearEnd {
  readonly id: string;
  readonly label: string;
  readonly short: string;
}
export interface Story extends WrittenStory {
  /** True when the words were written for this plan; false when they were built from its proposal file. */
  readonly written: boolean;
  /** Each part's place against 31 December from the schedule's milestones, one entry per pace; empty without a schedule. */
  readonly years: Readonly<Record<string, readonly PaceYear[]>>;
}

const stories = new WeakMap<Proposal, Story>();

/** The written story of this plan, or one built from its proposal file. */
export function storyOf(ctx: Pick<Ctx, "model" | "proposal" | "content" | "dataset"> & { readonly schedule?: PlanScheduleT | null; readonly facts?: ScheduleFacts | null }): Story {
  const hit = stories.get(ctx.proposal);
  if (hit) return hit;
  const written = ctx.content.story;
  const D = mapData(ctx);
  const dates = fromSchedule(ctx.schedule ?? null, ctx.facts ?? null, D);
  const made: Story = written
    ? { ...written, written: true, ...dates }
    : {
        ...dates,
        written: false,
        proposal: ctx.proposal.intro.problem ? ctx.proposal.intro.paragraph : generatedProposal(ctx, D),
        status: "This is a plan for your approval. Nothing here exists yet, and the plan has no time estimate.",
        problem: ctx.proposal.intro.problem ?? [],
        parts: {},
        orderNote: "The order is the plan's priority, not a queue. Any work whose blockers are done can start at once.",
        firstAsks: [],
        risks: ctx.proposal.risks.flatMap((r): Risk[] => {
          const w = D.waves.find((x) => x.n === r.step);
          return w ? [{ part: w.id, risk: r.text.replace(/`/g, ""), action: "" }] : [];
        }),
        areas: {},
      };
  stories.set(ctx.proposal, made);
  return made;
}

/** Each part's place against 31 December at each pace: every number comes from `facts`, so the overview, the plan chart and the part pages cannot differ. */
function fromSchedule(sched: PlanScheduleT | null, f: ScheduleFacts | null, D: MapData): { years: Record<string, readonly PaceYear[]> } {
  if (!sched || !f || sched.paces.every((p) => p.milestones.length === 0)) return { years: {} };
  const years: Record<string, PaceYear[]> = {};
  for (const w of D.waves) {
    const list = f.paces.flatMap((p): PaceYear[] => {
      const pf = p.parts.get(w.id);
      return pf ? [{ id: p.id, label: p.label, short: p.short, kind: pf.kind, text: pf.chip }] : [];
    });
    if (list.length > 0) years[w.id] = list;
  }
  return { years };
}

/** The builders the estimate assumes: one figure when every account has the same lanes, else each account with its own. It lives in the Words dialog, not on a page. */
export function capacityText(sched: PlanScheduleT): string {
  const lanes = new Set(sched.accounts.map((a) => a.lanes));
  const [only] = lanes;
  return lanes.size === 1 && only ? `${sched.accounts.map((a) => a.label).join(", ")}, about ${only} builders at once each.` : `${sched.accounts.map((a) => (a.lanes ? `${a.label} (about ${a.lanes} builders at once)` : a.label)).join(", ")}.`;
}

/** The headline of a plan without written words: every part, in order, so the first sentence states the whole plan. */
function generatedProposal(ctx: Pick<Ctx, "model" | "proposal">, D: MapData): string {
  if (D.waves.length <= 1) return ctx.proposal.intro.paragraph;
  // Names only: each part's own title sits in its card, so the headline stays one line a person can say aloud.
  return `Ship ${plural(D.waves.length, D.words.noun)}: ${D.waves.map((w) => w.text.label).join(", ")}.`;
}

/** A part's story: the written one, or one built from its wave. */
export function partOf(story: Story, w: Wave): PartStory {
  return partBase(story, w);
}
function partBase(story: Story, w: Wave): PartStory {
  return story.parts[w.id] ?? {
    title: w.text.label,
    name: w.text.label,
    line: w.text.goal || `${plural(w.slices.length, "piece of work", "pieces of work")}, ${plural(w.tasks.length, "task")}.`,
    today: [],
    // With no outcome written, the epic titles are the best plain statement of what the part delivers.
    after: w.step.gets || w.step.delivers ? [w.step.gets || w.step.delivers] : w.slices.map((s) => s.epic.title),
    ships: w.releases.map((r) => (r.goal ? `${r.name}: ${r.goal}` : r.name)),
    why: "",
    fromYou: "",
    year: null,
    waitsFor: [],
  };
}

const YEAR_ICON = { now: "flag", fits: "check", stretch: "clock", later: "arrow-right" } as const;
/** The chip says what the schedule says ("2 of 3 releases by 31 Dec") or, with no schedule, the plan's own words. */
const yearChip = (y: YearEnd | null): Raw => (y ? html`<span class="st-chip st-y-${y.kind}">${icon(YEAR_ICON[y.kind], 12)}${y.text}</span>` : html``);
/** With a schedule, one chip per pace, each named, so neither reads as the answer; without one, the plan's own words. */
function yearChips(story: Story, w: Wave, p: PartStory): Raw {
  const list = story.years[w.id];
  if (!list || list.length === 0) return yearChip(p.year);
  return html`<span class="st-chips">${join(list.map((y) => html`<span class="st-chip st-y-${y.kind}" title="${y.label}">${icon(YEAR_ICON[y.kind], 12)}<span class="st-chip-pace">${y.short}:</span> ${y.text}</span>`))}</span>`;
}

/** "W1" in Advanced mode only: Simple mode shows no codes. */
const code = (w: Wave): Raw => (advanced() ? html`<span class="mp-wtag">${w.id}</span>` : html``);

const lines = (list: readonly string[]): Raw => html`<ul class="st-lines">${join(list.map((l) => html`<li>${titleHtml(l)}</li>`))}</ul>`;
/** The row of actions under the headline: one primary button, one secondary button (the tour, only when asked for), the rest plain links. */
function startRow(ctx: Ctx): Raw {
  const D = mapData(ctx);
  const next = D.waves.find((w) => waveState(ctx, w).verdict !== "approved");
  // One primary button: the first part still waiting for you, or your review when every part is approved.
  const start = next ? html`<a class="btn btn-primary" href="${hrefs.outcome(next.id)}" data-key="start-review">${icon("arrow-right", 14)}Start review</a>` : html`<a class="btn btn-primary" href="${hrefs.review()}" data-key="start-review">${icon("check", 14)}See your review</a>`;
  return html`<p class="st-cta">${start}<a class="btn-link" href="${hrefs.plan()}">See the plan</a><button type="button" class="btn" data-act="tour-start" data-key="tour-start">Walk me through it</button><button type="button" class="btn-link" data-act="words">What do these words mean?</button></p>`;
}

function hero(ctx: Ctx, story: Story): Raw {
  const D = mapData(ctx);
  return html`<section class="st-hero" aria-labelledby="st-h"><p class="st-kicker">What we propose</p>
    <h1 id="st-h">${story.proposal}</h1>
    <p class="st-status">${story.status}</p>
    ${advanced() ? html`<p class="st-tech muted">${plural(D.waves.length, D.words.noun)} · ${plural(D.waves.reduce((n, w) => n + w.slices.length, 0), "task group")} from ${plural(D.epicCount, "epic")} · ${plural(D.steps.tasks.length, "task")} · ${issuesText(ctx.model)} in all</p>` : ""}
    ${startRow(ctx)}</section>`;
}

function problem(story: Story): Raw {
  if (story.problem.length === 0) return html``;
  return html`<section class="st-sec st-problem" aria-labelledby="pb-h"><h2 id="pb-h">The problem today</h2>${lines(story.problem)}</section>`;
}

/** A recorded decision as the owner reads it: the plan keeps the file that records it, but a file in the planning repository is not something he opens, so the sentence ends before it. */
const ownerRef = (ref: string): string => ref.replace(/,?\s*[\w./-]+\.md$/, "") || ref;

function riskList(ctx: Ctx, list: readonly Risk[], withPart: boolean): Raw {
  const D = mapData(ctx);
  const story = storyOf(ctx);
  return html`<ul class="st-risks" style="--cols:${Math.max(1, Math.ceil(list.length / Math.ceil(list.length / 4)))}">${join(list.map((r) => {
    const w = D.waves.find((x) => x.id === r.part);
    return html`<li><p class="st-risk">${icon("alert", 14)}<span>${titleHtml(r.risk)}</span></p>${r.action ? html`<p class="st-action"><strong>What we do:</strong> ${titleHtml(r.action)}${r.decision ? html` <span class="st-decision muted sm">Recorded ${r.decision.when}: ${ownerRef(r.decision.ref)}.</span>` : ""}</p>` : ""}${withPart && w ? html`<p class="st-risk-part" data-w="${w.hue}"><span class="gt-dot" aria-hidden="true"></span>${partOf(story, w).name}</p>` : ""}</li>`;
  }))}</ul>`;
}

/** The caveat about 31 December, a note after the numbers it is about: neither is a promise, and the measured rate decides. */
const YEAR_SENTENCE = "Neither number is promised; the measured rate after the first release decides (day-2 check).";

/** Why the two paces differ, said before the numbers: the plan is the same, and each pace names its own assumption about how long a task takes. */
const GAP_REASON = "Both use the same plan. They differ in one thing: how long a task takes.";

/** "Dec 12": a day without its year, for a table where every date is within a year. */
const dayShort = (ctx: Ctx, iso: string): string => dayText(ctx.facts?.anchor ?? new Date(), iso).replace(/, \d{4}$/, "");

/** "Dec 12" for a day, in the plan's calendar. */
const dayOn = (ctx: Ctx, iso: string): string => dayText(ctx.facts?.anchor ?? new Date(), iso);

/** By 31 December: the sentence, then both paces once. Simple gives the typical date; Advanced adds the date 9 in 10 runs beat. */
function yearEnd(ctx: Ctx): Raw {
  const f = ctx.facts;
  if (!f) return html``;
  const adv = advanced();
  return html`<section class="st-sec st-year" id="st-year" aria-labelledby="ye-h"><h2 id="ye-h">By 31 December</h2>
    ${f.paces.length > 1 ? html`<p class="st-lead">${GAP_REASON}</p>` : ""}
    <ul class="st-pace-lines st-paces2">${join(f.paces.map((p) => html`<li data-pace="${p.id}"><span class="st-pace-name">${p.label}:</span> <strong>${p.yearText}</strong>${adv && p.doneLow !== null && p.doneHigh !== null ? ` (9 in 10 runs fall between ${p.doneLow} and ${p.doneHigh})` : ""}${p.finish ? html`; all done about ${dayOn(ctx, p.finish.p50)}${adv ? `, 9 in 10 by ${dayOn(ctx, p.finish.p90)}` : ""}${p.doneEstimated > 0 ? " (estimated)" : ""}` : ""}.</li>`))}</ul>
    <p class="st-basis" id="st-numbers">${icon("alert", 14)}<span>${YEAR_SENTENCE}</span></p>
    ${f.estimated > 0 ? html`<p class="st-basis">${icon("alert", 14)}<span>${plural(f.estimated, "task")} in ${plural(f.estimatedEpics, "epic")} ${f.estimated === 1 ? "is" : "are"} not written yet. Each epic's own estimate stands in for them, so every count and date that includes them says "estimated". The tasks themselves come as a new draft that you review here before anything is created.</span></p>` : ""}
    <p class="st-basis">${icon("clock", 14)}<span>${f.basis}. ${ageText(f)} The parts' counts are scaled to add up to the median of 300 runs.</span></p>
    ${adv && ctx.schedule?.rangeNote ? html`<p class="st-basis">${icon("clock", 14)}<span>${ctx.schedule.rangeNote}</span></p>` : ""}</section>`;
}

/** The title of a decision, whole: the plan's short label when it is not cut, else the note's first sentence. A cut title never continues on the next line. */
function titleOf(D: MapData, g: Gate): string {
  const label = labelOf(D, g.task);
  const note = D.ownerNote.get(g.task.id) ?? "";
  return label.endsWith("…") && note !== "" ? (note.split(/(?<=\.)\s/)[0] ?? note) : label;
}

/** What the gate asks, beyond its title: the rest of the plan's note for it. */
function questionOf(D: MapData, g: Gate, title: string): string {
  const note = D.ownerNote.get(g.task.id) ?? "";
  const bare = title.replace(/[.…]+$/, "");
  return note.startsWith(bare) ? note.slice(bare.length).replace(/^[.:,;\s]+/, "") : note;
}

/**
 * The pill on a decision card. An owner task's approval is of the plan's text for it, not of the decision, so it says so: "Approved" would
 * read as "I decided". The cards are patched here on a mark, because the one word the other lists use is the wrong word on these.
 */
function gatePill(store: ReviewStore, id: string): Raw {
  const m = store.get(id);
  const done = m?.kind === "saved" ? m.mark.status === "approved" && !m.mark.outdated : m?.kind === "pending" && m.status === "approved" && m.state !== "failed" && m.state !== "rejected" && m.state !== "conflict";
  return done ? html`<span class="rv-pill rv-approved">${icon("check", 12)}Plan text approved</span>` : markPill(store, id);
}

function gateRow(ctx: Ctx, D: MapData, g: Gate): Raw {
  const w = D.waveOf.get(g.task.id);
  const by = neededBy(D, ctx.schedule, g.task);
  const title = titleOf(D, g);
  const q = questionOf(D, g, title);
  const waiting = g.direct === 1 ? "1 task waits" : `${num(g.direct)} tasks wait`;
  return html`<li class="rv-gate" data-issue="${g.task.id}" ${w ? html`data-w="${w.hue}"` : ""}><span class="rv-gate-n"><strong>${num(g.total)}</strong><span>${g.total === 1 ? "task" : "tasks"} held up</span></span>
    <div class="rv-gate-main"><a class="row-link" href="${hrefs.issue(g.task)}">${title}</a>${q !== "" && q !== title ? html`<span class="st-gate-q">${q}</span>` : ""}
      <span class="muted sm">${by ? html`<strong>Needed by ${dayShort(ctx, by)}</strong>` : "No date yet"}${w ? ` · ${advanced() ? `${w.id} ` : ""}${partName(ctx, w)}` : ""}${g.direct !== g.total ? ` · ${waiting} for it directly` : ""}</span>${advanced() ? html`<span class="muted sm"><a href="${taskHref(D, g.task)}">On the map</a></span>` : ""}</div>
    <span class="rv-slot" data-gate="${g.task.id}">${gatePill(ctx.reviews, g.task.id)}</span></li>`;
}

/** Needs you: the owner's own tasks, the one that holds up most first. The top three show; the rest are one click away. */
function needsYou(ctx: Ctx): Raw {
  const D = mapData(ctx);
  const gates = gatesOf(D);
  if (gates.length === 0) return html``;
  const [top3, rest] = [gates.slice(0, 3), gates.slice(3)];
  return html`<section class="st-sec st-needs" id="st-asks" aria-labelledby="as-h"><h2 id="as-h">Needs you <span class="counter">${gates.length}</span></h2>
    <p class="st-lead">${plural(gates.length, "decision")} only you can make. The one that holds up the most work is first.</p>
    <ol class="rv-gates">${join(top3.map((g) => gateRow(ctx, D, g)))}</ol>
    ${rest.length > 0 ? html`<details class="st-gates-more"><summary>All ${gates.length} decisions</summary><ol class="rv-gates" start="4">${join(rest.map((g) => gateRow(ctx, D, g)))}</ol></details>` : ""}</section>`;
}

/** What users get: the parts in order, one row each, with what is done by 31 December at each pace. */
function partsTable(ctx: Ctx, story: Story): Raw {
  const D = mapData(ctx);
  const f = ctx.facts;
  const adv = advanced();
  const dated = f !== null && f.paces.length > 0;
  const head = dated ? html`<div class="st-prow st-prow-head" aria-hidden="true"><span></span><span class="st-pcol">Tasks done by 31 Dec</span><span class="st-pcol">All done about</span><span class="st-pcol"></span></div>` : "";
  const sub = dated && f ? html`<div class="st-prow st-prow-sub" aria-hidden="true"><span></span><span class="st-pcols">${join(f.paces.map((p) => html`<span>${p.short}</span>`))}</span><span class="st-pcols">${join(f.paces.map((p) => html`<span>${p.short}</span>`))}</span><span class="st-pcol">Your tasks</span></div>` : "";
  const row = (w: Wave): Raw => {
    const p = partOf(story, w);
    const cells = dated && f ? f.paces.map((pace) => pace.parts.get(w.id)) : [];
    return html`<li><a class="st-prow" data-w="${w.hue}" href="${hrefs.outcome(w.id)}">
      <span class="st-prow-name"><span class="st-card-ic" aria-hidden="true">${icon(w.text.icon, 16)}</span><span><span class="st-prow-title">${code(w)}<span class="st-card-name">${p.name}</span></span><span class="st-prow-line">${p.line}</span></span></span>
      ${dated ? html`<span class="st-pcols">${join(cells.map((c, k) => html`<span title="${f?.paces[k]?.label ?? ""}"><span class="st-pcol-k">${f?.paces[k]?.short ?? ""}, done by 31 Dec</span>${c ? html`<strong>${c.done}</strong> of ${c.tasks}${c.estimated > 0 ? html` <span class="muted sm">(${c.estimated} estimated)</span>` : ""}` : html`<span class="muted">none to build</span>`}</span>`))}</span>
      <span class="st-pcols">${join(cells.map((c, k) => html`<span title="${f?.paces[k]?.label ?? ""}"><span class="st-pcol-k">${f?.paces[k]?.short ?? ""}, all done</span>${c?.finish ? html`${dayShort(ctx, c.finish.p50)}${c.estimated > 0 ? html` <span class="muted sm">estimated</span>` : ""}${adv ? html`<span class="muted sm"> · 9 in 10 ${dayShort(ctx, c.finish.p90)}</span>` : ""}` : html`<span class="muted">-</span>`}</span>`))}</span>` : html`<span class="muted">${plural(w.tasks.length, "task")}</span>`}
      <span class="st-pcol st-prow-you"><span class="rv-slot" data-group="${w.reviewId}">${groupPill(waveState(ctx, w))}</span>${w.owner > 0 ? html`<span class="st-you">${icon("person", 12)}${w.owner} for you</span>` : ""}</span></a></li>`;
  };
  return html`<section class="st-sec st-parts" aria-labelledby="oc-h"><h2 id="oc-h">What users get</h2>
    <div class="st-ptable">${head}${sub}<ol class="st-plist">${join(D.waves.map(row))}</ol></div>
    ${dated ? html`<p class="st-cut"><a class="btn" href="${hrefs.cut()}" data-key="cut-open">${icon("graph", 14)}What if we cut a part?</a></p>` : ""}</section>`;
}

export function overviewView(ctx: Ctx): View {
  const story = storyOf(ctx);
  return {
    title: "Overview",
    body: html`<div class="container page-body st">
      <div class="st-top st-top-2">${hero(ctx, story)}${problem(story)}</div>
      ${needsYou(ctx)}
      ${yearEnd(ctx)}
      ${partsTable(ctx, story)}
      ${reviewLine(ctx)}
    </div>`,
    // The start button follows what you have approved; the rows' pills are patched where they are. A link from Review lands on the decisions.
    after: () => {
      if (new URLSearchParams(location.hash.split("?")[1] ?? "").get("at") === "asks") document.getElementById("st-asks")?.scrollIntoView({ block: "start" });
    },
    onReview: () => {
      for (const slot of document.querySelectorAll<HTMLElement>("#main .rv-slot[data-gate]")) slot.innerHTML = gatePill(ctx.reviews, slot.dataset["gate"] ?? "").value;
      const cta = document.querySelector(".st-cta");
      if (cta) replaceKeepingFocus(cta, startRow(ctx).value.replace(/^<p class="st-cta">|<\/p>$/g, ""));
      return false;
    },
    keep: (next) => next.kind === "overview",
  };
}

/** A plan with no written words: what is in a part is its epics, so the page lists them (title, one line, how many tasks, how many are yours). */
function epicList(ctx: Ctx, w: Wave): Raw {
  const D = mapData(ctx);
  if (w.slices.length === 0) return html``;
  return html`<section class="st-sec" aria-labelledby="ep-h"><h2 id="ep-h">${plural(w.slices.length, "piece of work", "pieces of work")} in this ${D.words.noun}</h2>
    <ul class="st-epic-list">${join(w.slices.map((s) => {
      const mine = s.tasks.filter(isOwner).length;
      return html`<li><strong>${titleHtml(s.label)}</strong>${s.line ? html`<span class="st-epic-line">${titleHtml(s.line)}</span>` : ""}<span class="muted sm">${plural(s.tasks.length, "task")}${mine > 0 ? ` · ${mine} for you` : ""}</span></li>`;
    }))}</ul></section>`;
}

/** The tasks only the owner can do, by name, each with a link, and what an answer is. */
function ownerList(ctx: Ctx, w: Wave): Raw {
  const D = mapData(ctx);
  const mine = w.tasks.filter(isOwner);
  return html`<ul class="st-lines">${join(mine.map((t) => html`<li><a href="${hrefs.issue(t)}">${titleHtml(labelOf(D, t))}</a></li>`))}</ul>
    <p class="muted sm">An answer is a decision or an action that only you can take. Work that waits for it cannot start until you give it.</p>`;
}

/** A part page lists this many rows open; more than that and each task group is a closed list, so a long part is still a short page. */
const OPEN_ROWS = 40;

/** The first two titles of a group, for its closed summary: what is inside, not only how many. */
const peekOf = (rows: readonly Issue[]): string => rows.slice(0, 2).map((i) => clip(issueLine(i), 60)).join(" · ");

/**
 * What the part's Approve button approves, as a list: your own tasks first, by name, then every other issue, one line each, under its
 * task group and the area the group belongs to. Each issue is claimed once, so the rows add up to the number on the button. A closed
 * group shows its first two titles; Expand all and Collapse all open and close every group at once.
 */
function covers(ctx: Ctx, D: MapData, w: Wave, name: string): Raw {
  const byId = ctx.model.byId;
  const left = new Set(w.issueIds);
  const claim = (ids: readonly string[]): Issue[] => ids.flatMap((id) => {
    const i = byId.get(id);
    if (!i || !left.delete(id)) return [];
    return [i];
  });
  const mine = claim(w.issueIds.filter((id) => { const i = byId.get(id); return i !== undefined && i.kind === "Task" && isOwner(i); }));
  const groups = w.slices.map((s) => ({ label: s.label, area: D.productOf(s.epic.plan).name, rows: claim(s.issueIds) })).filter((g) => g.rows.length > 0);
  const rest = claim([...left]);
  if (rest.length > 0) groups.push({ label: "Plan and epic pages", area: "", rows: rest });
  const row = (i: Issue, kind: "owner" | "issue", text: string): Raw => html`<li data-row="${kind}"><a href="${hrefs.issue(i)}">${titleHtml(text)}</a></li>`;
  const open = w.issueIds.length <= OPEN_ROWS ? html`open` : "";
  const group = (g: (typeof groups)[number]): Raw => html`<details class="st-fold" ${open}><summary>${titleHtml(g.label)} <span class="counter">${g.rows.length}</span><span class="st-peek row-link muted sm">${titleHtml(peekOf(g.rows))}</span></summary><ul class="st-lines">${join(g.rows.map((i) => row(i, "issue", issueLine(i))))}</ul></details>`;
  // The groups of one area sit together under its name, in the order the part lists them.
  const areas = [...new Set(groups.map((g) => g.area))];
  const grouped = join(areas.map((area) => html`${area === "" ? "" : html`<h3 class="st-area">${area}</h3>`}${join(groups.filter((g) => g.area === area).map(group))}`));
  return html`<section class="st-sec" id="st-covers" aria-labelledby="cv-h"><h2 id="cv-h">What you approve <span class="counter">${w.issueIds.length}</span></h2>
    <p class="muted sm">Approve ${name} approves ${plural(w.issueIds.length, "issue")}: yours first, then the rest by task group. Each one opens its own page.</p>
    ${groups.length > 1 ? html`<p class="st-fold-all"><button type="button" class="btn-link" data-act="fold-all" data-open="1">Expand all</button> <button type="button" class="btn-link" data-act="fold-all" data-open="0">Collapse all</button></p>` : ""}
    ${mine.length > 0 ? html`<h3>Yours <span class="counter">${mine.length}</span></h3><ul class="st-lines">${join(mine.map((i) => row(i, "owner", labelOf(D, i))))}</ul>` : ""}
    ${grouped}</section>`;
}

// ---- one part
export function outcomeView(ctx: Ctx, id: string): View | null {
  const D = mapData(ctx);
  const w = D.waves.find((x) => x.id === id);
  if (!w) return null;
  const story = storyOf(ctx);
  const p = partOf(story, w);
  const i = D.waves.indexOf(w);
  const prev = D.waves[i - 1];
  const next = D.waves[i + 1];
  const mine = new Set(w.tasks.map((t) => t.id));
  // For each part this one waits for: how many of its tasks this part needs, of how many.
  const needs = D.waveNeeds(w).map((x) => ({ x, n: x.tasks.filter((t) => w.tasks.some((m) => D.needs(m).includes(t)) && !mine.has(t.id)).length }));
  const myRisks = story.risks.filter((r) => r.part === w.id);
  const ws = waveState(ctx, w);
  const adv = advanced();
  const prep = prepOf(D, w, p.waitsFor);
  const nav = (x: Wave | undefined, dir: "prev" | "next"): Raw => (x ? html`<a class="st-pn st-pn-${dir}" href="${hrefs.outcome(x.id)}" data-w="${x.hue}"><span class="muted sm">${dir === "prev" ? "Before this" : "After this"}</span><span>${dir === "prev" ? icon("arrow-left", 14) : ""}${partOf(story, x).name}${dir === "next" ? icon("arrow-right", 14) : ""}</span></a>` : html`<span></span>`);
  const detail = adv
    ? html`<section class="st-sec st-adv" aria-labelledby="ad-h"><h2 id="ad-h">In detail</h2>
        <p>${w.id} · ${plural(w.slices.length, "task group")} · ${plural(w.tasks.length, "task")} · ${plural(w.owner, "owner task")} · <span id="st-words">${issueWords(ws.counts)}</span></p>
        <p class="st-adv-links"><a class="btn sm" href="${hrefs.map({ level: 1, wave: w.id })}">${icon("map", 14)}Open ${w.id} on the map</a><a class="btn sm" href="${hrefs.plan({ sel: `s:${w.id}` })}">${icon("roadmap", 14)}Show on the plan chart</a></p>
        <details class="st-fold"><summary>${plural(w.slices.length, "task group")}</summary><ul class="st-epics">${join(w.slices.map((s) => html`<li><a href="${hrefs.map({ level: 2, wave: w.id, epic: s.id })}">${s.label}</a> <span class="muted sm">${plural(s.tasks.length, "task")}</span> <span class="rv-slot" data-group="${s.reviewId}">${groupPill(sliceState(ctx, s))}</span></li>`))}</ul></details>
        ${w.step.decisions.length > 0 ? html`<details class="st-fold"><summary>Decisions in this ${D.words.noun} <span class="counter">${w.step.decisions.length}</span></summary>${lines(w.step.decisions.map((d) => d.text))}</details>` : ""}
        ${ctx.proposal.risks.some((r) => r.step === w.n) ? html`<details class="st-fold"><summary>Risks as the plan writes them</summary><ul class="st-tech-risks">${join(ctx.proposal.risks.filter((r) => r.step === w.n).map((r) => html`<li>${titleHtml(r.text)} <span class="muted sm">${r.source}</span></li>`))}</ul></details>` : ""}</section>`
    : html``;
  const stepsOfPart = w.tasks.length > 0 ? stepText([Math.min(...w.tasks.map((t) => D.steps.of.get(t.id) ?? 1)), Math.max(...w.tasks.map((t) => D.steps.of.get(t.id) ?? 1))]) : "";
  return {
    title: `${p.name} · Overview`,
    body: html`<div class="container page-body st st-part" data-w="${w.hue}">
      <nav class="st-crumbs" aria-label="Breadcrumb"><ol><li><a href="${hrefs.overview()}">Overview</a></li><li><span aria-current="page">${p.name}</span></li></ol></nav>
      <header class="st-part-head"><span class="st-part-ic" aria-hidden="true">${icon(w.text.icon, 24)}</span>
        <div><p class="st-kicker">Part ${i + 1} of ${D.waves.length} ${code(w)} ${yearChips(story, w, p)}</p><h1>${p.name}</h1><p class="st-part-line">${p.line}</p></div></header>
      <div class="st-split"><div class="st-split-main">
      ${p.today.length > 0 || p.after.length > 0 ? html`<section class="st-sec st-before-after" aria-label="Before and after">
        ${p.today.length > 0 ? html`<div class="st-col st-today"><h2>${icon("clock", 16)}Today</h2>${lines(p.today)}</div>` : ""}
        <div class="st-col st-after"><h2>${icon("check", 16)}After this part</h2>${lines(p.after)}</div></section>` : ""}
      ${story.written ? "" : epicList(ctx, w)}
      ${p.ships.length > 0 ? html`<section class="st-sec" aria-labelledby="sh-h"><h2 id="sh-h">It ships in ${p.ships.length} releases</h2><ol class="st-ships">${join(p.ships.map((s, k) => {
        const r = w.releases[k];
        const dates = r ? (ctx.schedule?.paces ?? []).flatMap((p) => {
          const m = p.milestones.find((x) => x.wave === w.id && x.release === r.label);
          return m ? [html`<span class="st-date" data-pace="${p.id}">${dayShort(ctx, m.p50)}${adv ? `, 9 in 10 by ${dayShort(ctx, m.p90)}` : ""} <span class="muted">${p.short.toLowerCase()}</span></span>`] : [];
        }) : [];
        return html`<li>${s}${dates.length > 0 ? html`<span class="st-dates">${join(dates, " · ")}</span>` : ""}</li>`;
      }))}</ol></section>` : ""}
      ${myRisks.length > 0 ? html`<section class="st-sec" aria-labelledby="pr-h"><h2 id="pr-h">Risks</h2>${riskList(ctx, myRisks, false)}</section>` : ""}
      ${covers(ctx, D, w, p.name)}
      <section class="st-sec st-verdict-end" aria-labelledby="vd2-h"><h2 id="vd2-h">Your verdict on ${p.name}</h2>
        ${partActions(ctx, { id: w.reviewId, name: p.name, issueIds: w.issueIds })}</section>
      ${detail}
      </div><aside class="st-split-side" aria-label="Verdict and needs">
      <section class="st-sec st-verdict" aria-labelledby="vd-h"><h2 id="vd-h">Your verdict on ${p.name}</h2>
        ${partActions(ctx, { id: w.reviewId, name: p.name, issueIds: w.issueIds })}</section>
      <section class="st-sec st-facts-grid" aria-label="Order and needs">
        ${p.why ? html`<div><h2>Why it comes here</h2><p>${p.why}</p></div>` : ""}
        <div><h2>What must be ready first</h2>${needs.length > 0 ? html`<ul class="st-lines">${join(needs.map(({ x, n }) => html`<li><a href="${hrefs.outcome(x.id)}">${partOf(story, x).name}</a>: ${n} of ${plural(x.tasks.length, "task")}</li>`))}</ul><p class="muted sm">Only the pieces this part waits for, not all of them. <a href="${hrefs.plan({ sel: `s:${w.id}` })}">See exactly what waits for what</a>.</p>` : html`<p>Nothing. It can start first.</p>`}
          ${prep ? html`<p class="gt-prep">${icon("clock", 14)}<span>Preparation (${plural(prep.prep, "task")}) can start early, so on the plan chart this part spans ${stepsOfPart.toLowerCase()}. The move itself starts at step ${prep.start}, after the work it waits for in ${prep.after.map((x) => partOf(story, x).name).join(", ")}.</span></p>` : ""}</div>
        <div><h2>What we need from you</h2>${w.owner > 0 ? (p.fromYou ? html`<p><span class="st-count">${w.owner}</span> ${p.fromYou}</p>` : ownerList(ctx, w)) : html`<p>${p.fromYou || "Nothing."}</p>`}</div>
      </section></aside></div>
      <nav class="st-prevnext" aria-label="Parts">${nav(prev, "prev")}${nav(next, "next")}</nav>
    </div>`,
    // Pills and buttons are patched where they are; the one count in the detail is the only text that moves.
    onReview: () => {
      const words = document.getElementById("st-words");
      if (words) words.textContent = issueWords(waveState(ctx, w).counts);
      return false;
    },
  };
}
