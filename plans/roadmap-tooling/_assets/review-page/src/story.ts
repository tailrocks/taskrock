import type { Ctx, View } from "./ctx";
import { html, join, plural, type Raw } from "./html";
import { icon } from "./icons";
import { labelOf } from "./map";
import { isOwner, mapData, prepOf, reviewTally, stepText, waveTally, type MapData, type Wave } from "./mapdata";
import { estimateText, kindOf, listedMilestones, overallMilestone, partMilestone, yearOfMilestone } from "./dates";
import { advanced } from "./mode";
import { partActions } from "./review-ui";
import { hrefs } from "./router";
import type { PartStory, PlanScheduleT, Proposal, Risk, WrittenStory, YearEnd, YearKind } from "./schema";
import type { Tally } from "./reviews";
import { markPill, ring, tallyWords, titleHtml } from "./ui";

// The story of the plan (#/) and one page per part (#/outcome/<part>). Answer first, outcomes before tasks, plain words.
// The words come from the plan's content file; a plan without one gets a story built from its proposal.

export interface Story extends WrittenStory {
  /** True when the words were written for this plan; false when they were built from its proposal file. */
  readonly written: boolean;
  /** Each part's place against 31 December from the schedule's milestones; empty without a schedule. */
  readonly years: Readonly<Record<string, YearEnd>>;
  /** "3 of 9 milestones fit by 31 December", from the schedule; null without one. */
  readonly yearSummary: string | null;
}

const stories = new WeakMap<Proposal, Story>();

/** The written story of this plan, or one built from its proposal file. */
export function storyOf(ctx: Pick<Ctx, "model" | "proposal" | "content" | "dataset"> & { readonly schedule?: PlanScheduleT | null }): Story {
  const hit = stories.get(ctx.proposal);
  if (hit) return hit;
  const written = ctx.content.story;
  const D = mapData(ctx);
  const dates = fromSchedule(ctx.schedule ?? null, D, written);
  const made: Story = written
    ? { ...written, written: true, ...dates, yearEnd: dates.yearEnd ?? written.yearEnd }
    : {
        ...dates,
        written: false,
        proposal: generatedProposal(ctx, D),
        status: "This is a plan for your approval. Nothing here exists yet, and the plan has no time estimate.",
        problem: [],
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

/** The year-end estimate from the schedule's milestones: a release stands for itself, a part without releases for itself. */
function fromSchedule(sched: PlanScheduleT | null, D: MapData, written: WrittenStory | null): { years: Record<string, YearEnd>; yearSummary: string | null; yearEnd: Story["yearEnd"] } {
  if (!sched || sched.milestones.length === 0) return { years: {}, yearSummary: null, yearEnd: null };
  const today = new Date();
  const years: Record<string, YearEnd> = {};
  for (const w of D.waves) {
    const m = partMilestone(sched, w.id);
    if (m) years[w.id] = yearOfMilestone(today, m);
  }
  const shown = listedMilestones(sched, D.waves.map((w) => ({ id: w.id, releases: w.releases.map((r) => r.label) })));
  const name = (m: PlanScheduleT["milestones"][number]): string => {
    const w = D.waves.find((x) => x.id === m.wave);
    const part = w ? (written?.parts[w.id]?.name ?? w.text.label) : m.wave;
    const rel = m.release ? w?.releases.find((r) => r.label === m.release) : undefined;
    return rel ? `${part}: ${rel.name}` : part;
  };
  const line = (m: PlanScheduleT["milestones"][number]): string => `${name(m)}, ${estimateText(today, m)}.`;
  const of = (k: "fits" | "stretch" | "later"): string[] => shown.filter((m) => kindOf(today, m) === k).map(line);
  // One figure when every account has the same lanes; otherwise each account with its own.
  const lanes = new Set(sched.accounts.map((a) => a.lanes));
  const [only] = lanes;
  const capacity = lanes.size === 1 && only ? `${sched.accounts.map((a) => a.label).join(", ")}, about ${only} builders at once each` : sched.accounts.map((a) => (a.lanes ? `${a.label} (about ${a.lanes} builders at once)` : a.label)).join(", ");
  const basis = [`Estimate from the capacity schedule, not a promise.`, capacity ? `Capacity: ${capacity}.` : "", ...sched.assumptions.map((a) => (/[.!?]$/.test(a) ? a : `${a}.`))].filter(Boolean).join(" ");
  const fits = of("fits");
  const all = overallMilestone(sched);
  const summary = `${fits.length} of ${plural(shown.length, "milestone")} fit${of("stretch").length > 0 ? `, ${of("stretch").length} more ${of("stretch").length === 1 ? "is a stretch" : "are a stretch"}` : ""}${all ? `; everything ${estimateText(today, all)}` : ""} (estimate)`;
  return { years, yearSummary: summary, yearEnd: { fits, stretch: of("stretch"), later: of("later"), basis } };
}

/** The headline of a plan without written words: every part, in order, so the first sentence states the whole plan. */
function generatedProposal(ctx: Pick<Ctx, "model" | "proposal">, D: MapData): string {
  if (D.waves.length <= 1) return ctx.proposal.intro.paragraph;
  const parts = D.waves.map((w) => {
    const what = goalOf(ctx, w);
    return what ? `${w.text.label} (${what})` : w.text.label;
  });
  return `Ship this plan in ${plural(D.waves.length, D.words.noun)}: ${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}.`;
}
/** What a part is for, in one line: its written goal, else the title of the issue it is reviewed under. */
const goalOf = (ctx: Pick<Ctx, "model">, w: Wave): string => (w.text.goal || ctx.model.byId.get(w.reviewId)?.title || "").replace(/`/g, "");

/** A part's story: the written one, or one built from its wave. */
export function partOf(story: Story, w: Wave): PartStory {
  const base = partBase(story, w);
  const y = story.years[w.id];
  return y ? { ...base, year: y } : base;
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

/** Columns for n items, at most `max` a row, so the last row is as full as it can be (6 makes 3 and 3, 7 makes 4 and 3). */
const balanced = (n: number, max: number): number => Math.max(1, Math.ceil(n / Math.ceil(n / max)));

const YEAR_ICON = { now: "flag", fits: "check", stretch: "clock", later: "arrow-right" } as const;
const YEAR_LABEL: Readonly<Record<YearKind, string>> = { now: "Needed first", fits: "Fits by 31 Dec", stretch: "Partly by 31 Dec", later: "After 31 Dec" };
const yearChip = (y: YearEnd | null): Raw => (y ? html`<span class="st-chip st-y-${y.kind}" title="${y.text}">${icon(YEAR_ICON[y.kind], 12)}${YEAR_LABEL[y.kind]}</span>` : html``);

/** "W1" in Advanced mode only: Simple mode shows no codes. */
const code = (w: Wave): Raw => (advanced() ? html`<span class="mp-wtag">${w.id}</span>` : html``);

const lines = (list: readonly string[]): Raw => html`<ul class="st-lines">${join(list.map((l) => html`<li>${titleHtml(l)}</li>`))}</ul>`;
/** The first part when it holds only the owner's answers is not an outcome for users: it is the ask. */
const firstAsk = (D: MapData): Wave | null => D.waves.find((w) => w.owner > 0 && w.owner === w.tasks.length) ?? null;

function hero(ctx: Ctx, story: Story): Raw {
  const D = mapData(ctx);
  return html`<section class="st-hero" aria-labelledby="st-h"><p class="st-kicker">What we propose</p>
    <h1 id="st-h">${story.proposal}</h1>
    <p class="st-status">${story.status}</p>
    ${advanced() ? html`<p class="st-tech muted">${plural(D.waves.length, D.words.noun)} · ${plural(D.sliceIds.length, "task group")} from ${plural(D.epicCount, "epic")} · ${plural(D.steps.tasks.length, "task")} · ${plural(ctx.model.issues.length, "issue")} in all</p>` : ""}
    <p class="st-cta"><a class="btn btn-primary" href="${hrefs.plan()}">${icon("roadmap", 14)}See the plan step by step</a><a class="btn" href="${hrefs.review()}">${icon("check", 14)}Give your verdict</a><a class="btn" href="${hrefs.overview({ tour: "1" })}">${icon("flag", 14)}Walk me through it</a></p></section>`;
}

function facts(ctx: Ctx, story: Story): Raw {
  const D = mapData(ctx);
  const parts = D.waves.map((w) => partOf(story, w));
  const first = firstAsk(D);
  const order = D.waves.filter((w) => w !== first).map((w) => partOf(story, w).name);
  const year = story.yearSummary ? { kind: "fits" as const, text: story.yearSummary } : (parts.find((p) => p.year?.kind === "stretch" || p.year?.kind === "fits")?.year ?? null);
  const fact = (ic: Parameters<typeof icon>[0], k: string, v: Raw | string): Raw => html`<li class="st-fact"><span class="st-fact-ic" aria-hidden="true">${icon(ic, 16)}</span><span class="st-fact-k">${k}</span><span class="st-fact-v">${v}</span></li>`;
  return html`<ul class="st-facts" aria-label="Key facts">
    ${order.length > 1 ? fact("list", "Priority", `${order[0] ?? ""}, then ${order.slice(1).join(", ")}`) : ""}
    ${first ? fact("person", "Needed from you first", html`<a href="#st-asks" data-scroll="st-asks">${plural(first.owner, "answer")}</a>. ${partOf(story, first).year?.text ?? "Before building starts"}.`) : ""}
    ${year ? fact("clock", "By 31 December", story.yearSummary ? html`<a href="#st-year" data-scroll="st-year">${year.text}</a>` : `${year.text} (estimate)`) : ""}
  </ul>`;
}

function problem(story: Story): Raw {
  if (story.problem.length === 0) return html``;
  return html`<section class="st-sec st-problem" aria-labelledby="pb-h"><h2 id="pb-h">The problem today</h2>${lines(story.problem)}</section>`;
}

function outcomeCard(ctx: Ctx, story: Story, w: Wave): Raw {
  const p = partOf(story, w);
  return html`<li class="st-card" data-w="${w.hue}">
    <a class="st-card-link" href="${hrefs.outcome(w.id)}">
      <span class="st-card-top"><span class="st-card-ic" aria-hidden="true">${icon(w.text.icon, 16)}</span>${code(w)}<span class="st-card-name">${p.name}</span></span>
      <span class="st-card-title">${p.line}</span>
      ${p.today[0] ? html`<span class="st-ba"><span class="st-ba-k">Today</span><span>${p.today[0]}</span></span>` : ""}
      ${p.after[0] ? html`<span class="st-ba st-ba-after"><span class="st-ba-k">After</span><span>${titleHtml(p.after[0])}</span></span>` : ""}
      <span class="st-card-foot">${yearChip(p.year)}<span class="rv-slot" data-for="${w.reviewId}">${markPill(ctx.reviews, w.reviewId)}</span>${advanced() ? html`<span class="muted sm">${plural(w.tasks.length, "task")}</span>` : ""}<span class="st-more">What changes${icon("arrow-right", 12)}</span></span>
    </a></li>`;
}

function outcomes(ctx: Ctx, story: Story): Raw {
  const D = mapData(ctx);
  const first = firstAsk(D);
  return html`<section class="st-sec st-outcomes" aria-labelledby="oc-h"><h2 id="oc-h">What users get</h2>
    <p class="st-lead">Each part changes something a user can do. Open one to see it before and after.</p>
    <ul class="st-cards" style="--cols:${balanced(D.waves.filter((w) => w !== first).length, 4)}">${join(D.waves.filter((w) => w !== first).map((w) => outcomeCard(ctx, story, w)))}</ul></section>`;
}

/** The order with each part's reason. A plan that gives no reasons has nothing to add to the cards, so it has no such section. */
function order(ctx: Ctx, story: Story): Raw {
  const D = mapData(ctx);
  if (!D.waves.some((w) => partOf(story, w).why)) return html``;
  return html`<section class="st-sec st-order" aria-labelledby="or-h"><h2 id="or-h">The order, and why</h2>
    <ol class="st-steps">${join(D.waves.map((w) => {
      const p = partOf(story, w);
      return html`<li data-w="${w.hue}"><span class="st-step-dot" aria-hidden="true"></span><div><a class="st-step-name" href="${hrefs.outcome(w.id)}">${code(w)}${p.name}</a>${p.why ? html`<p>${p.why}</p>` : p.line ? html`<p>${p.line}</p>` : ""}</div></li>`;
    }))}</ol>
    <p class="st-note">${icon("graph", 14)}<span>${story.orderNote} <a href="${hrefs.plan()}">See what runs in parallel, and what waits for what</a>.</span></p></section>`;
}

function asks(ctx: Ctx, story: Story): Raw {
  const D = mapData(ctx);
  const first = firstAsk(D);
  const ownerIds = new Set(first?.tasks.map((t) => t.id) ?? []);
  const groups = story.firstAsks.map((a) => ({ a, n: a.ids.filter((id) => ownerIds.has(id)).length })).filter((g) => g.n > 0);
  const covered = new Set(groups.flatMap((g) => g.a.ids));
  const rest = first ? first.tasks.filter((t) => !covered.has(t.id)) : [];
  const later = D.waves.filter((w) => w !== first && w.owner > 0);
  const firstList = groups.length > 0
    ? html`<ul class="st-asks">${join(groups.map((g) => html`<li><strong>${g.a.title}</strong> <span class="st-count">${g.n}</span><p>${g.a.text}</p></li>`))}${rest.length > 0 ? html`<li><strong>Other</strong> <span class="st-count">${rest.length}</span><p>${rest.map((t) => labelOf(D, t)).join("; ")}.</p></li>` : ""}</ul>`
    : first ? html`<ul class="st-asks">${join(first.tasks.filter(isOwner).map((t) => html`<li>${titleHtml(labelOf(D, t))}</li>`))}</ul>` : html``;
  return html`<section class="st-sec st-asks-sec" id="st-asks" aria-labelledby="as-h"><h2 id="as-h">What we need from you</h2>
    <ol class="st-ask-steps">
      <li><strong>Approve the plan, or ask for changes.</strong> <span>Open any part and choose Approve, Ask for change or Ask a question. Nothing is created until you approve.</span></li>
      ${first ? html`<li><strong>${plural(first.owner, "first answer")}.</strong> <span>${partOf(story, first).year?.text ?? "Needed first"}. Building waits for these.</span>${firstList}</li>` : ""}
      ${later.length > 0 ? html`<li><strong>${first ? "Later answers" : "Answers from you"}, before each part starts.</strong><ul class="st-later">${join(later.map((w) => html`<li><a href="${hrefs.outcome(w.id)}">${partOf(story, w).name}</a> <span class="st-count">${w.owner}</span>${partOf(story, w).fromYou ? html`<span class="muted"> ${partOf(story, w).fromYou}</span>` : ""}</li>`))}</ul></li>` : ""}
    </ol></section>`;
}

function riskList(ctx: Ctx, list: readonly Risk[], withPart: boolean): Raw {
  const D = mapData(ctx);
  const story = storyOf(ctx);
  return html`<ul class="st-risks" style="--cols:${balanced(list.length, 4)}">${join(list.map((r) => {
    const w = D.waves.find((x) => x.id === r.part);
    return html`<li><p class="st-risk">${icon("alert", 14)}<span>${titleHtml(r.risk)}</span></p>${r.action ? html`<p class="st-action"><strong>What we do:</strong> ${titleHtml(r.action)}</p>` : ""}${withPart && w ? html`<p class="st-risk-part" data-w="${w.hue}"><span class="gt-dot" aria-hidden="true"></span>${partOf(story, w).name}</p>` : ""}</li>`;
  }))}</ul>`;
}

function risks(ctx: Ctx, story: Story): Raw {
  if (story.risks.length === 0) return html``;
  const tech = advanced() && story.written ? html`<details class="st-details"><summary>The risks as the plan writes them (${ctx.proposal.risks.length})</summary><ul class="st-tech-risks">${join(ctx.proposal.risks.map((r) => html`<li>${titleHtml(r.text)} <span class="muted sm">${r.source}</span></li>`))}</ul></details>` : "";
  return html`<section class="st-sec" aria-labelledby="rk-h"><h2 id="rk-h">Risks, and what we do about them</h2>${riskList(ctx, story.risks, true)}${tech}</section>`;
}

/** The year-end estimate; a plan without one says so in its status line instead of an empty section. */
function yearEnd(story: Story): Raw {
  const y = story.yearEnd;
  if (!y) return html``;
  const col = (kind: "fits" | "stretch" | "later", title: string, list: readonly string[]): Raw => html`<div class="st-ycol st-y-${kind}"><h3>${icon(YEAR_ICON[kind], 14)}${title}</h3>${lines(list)}</div>`;
  return html`<section class="st-sec st-year" id="st-year" aria-labelledby="ye-h"><h2 id="ye-h">By 31 December</h2>
    <p class="st-lead">Your goal is to deliver as much as possible by 31 December. Honestly, not all of it fits.</p>
    <div class="st-ycols">${col("fits", "Fits", y.fits)}${col("stretch", "Stretch", y.stretch)}${col("later", "After 31 December", y.later)}</div>
    <p class="st-basis">${icon("clock", 14)}<span>${y.basis}</span></p></section>`;
}

/** What needs a second look, in words; empty when nothing does. */
const asked = (t: Tally): string => [t.change > 0 ? plural(t.change, "change asked", "changes asked") : "", t.question > 0 ? plural(t.question, "question") : "", t.stale > 0 ? `${t.stale} out of date` : ""].filter(Boolean).join(" · ");

function reviewBox(ctx: Ctx, story: Story): Raw {
  const D = mapData(ctx);
  if (ctx.reviews.load.kind === "failed") return html`<section class="st-sec st-review" aria-labelledby="rv-h"><h2 id="rv-h">Your review</h2><p class="sv bad">Your earlier verdicts could not be loaded. They are not lost: try again in a moment.</p></section>`;
  const t = reviewTally(ctx, advanced());
  const next = D.waves.find((w) => ctx.reviews.status(w.reviewId) === null);
  const done = t.tally.approved + t.tally.change + t.tally.question;
  return html`<section class="st-sec st-review" aria-labelledby="rv-h"><h2 id="rv-h">Your review</h2>
    <div class="st-review-in"><span aria-hidden="true">${ring(t.tally, 52, "", html`<span>${t.tally.total === 0 ? 0 : Math.round((done / t.tally.total) * 100)}%</span>`)}</span>
      <p><strong>${done} of ${plural(t.tally.total, t.one, t.many)} reviewed.</strong> <span class="muted">${asked(t.tally)}</span></p>
      ${next ? html`<a class="btn btn-primary" href="${hrefs.outcome(next.id)}">${icon("arrow-right", 14)}Review next: ${partOf(story, next).name}</a>` : html`<a class="btn" href="${hrefs.review()}">Open your review</a>`}</div></section>`;
}

export function overviewView(ctx: Ctx): View {
  const story = storyOf(ctx);
  return {
    title: "Overview",
    body: html`<div class="container page-body st">
      <div class="st-top"><div>${hero(ctx, story)}${problem(story)}</div><aside class="st-side" aria-label="At a glance">${facts(ctx, story)}${reviewBox(ctx, story)}</aside></div>
      ${outcomes(ctx, story)}
      <div class="st-pair">${order(ctx, story)}${asks(ctx, story)}</div>
      ${risks(ctx, story)}${yearEnd(story)}
    </div>`,
    // Pills patch in place; only the review summary at the end needs the counts again.
    onReview: () => {
      const box = document.querySelector(".st-review");
      if (box) box.outerHTML = reviewBox(ctx, story).value;
      return false;
    },
    keep: (next) => next.kind === "overview",
  };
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
  const tally = waveTally(ctx, w);
  const adv = advanced();
  const prep = prepOf(D, w, p.waitsFor);
  const nav = (x: Wave | undefined, dir: "prev" | "next"): Raw => (x ? html`<a class="st-pn st-pn-${dir}" href="${hrefs.outcome(x.id)}" data-w="${x.hue}"><span class="muted sm">${dir === "prev" ? "Before this" : "After this"}</span><span>${dir === "prev" ? icon("arrow-left", 14) : ""}${partOf(story, x).name}${dir === "next" ? icon("arrow-right", 14) : ""}</span></a>` : html`<span></span>`);
  const detail = adv
    ? html`<section class="st-sec st-adv" aria-labelledby="ad-h"><h2 id="ad-h">In detail</h2>
        <p>${w.id} · ${plural(w.slices.length, "task group")} · ${plural(w.tasks.length, "task")} · ${plural(w.owner, "owner task")} · ${tallyWords(tally, "task groups")}</p>
        <p class="st-adv-links"><a class="btn sm" href="${hrefs.map({ level: 1, wave: w.id })}">${icon("map", 14)}Open ${w.id} on the map</a><a class="btn sm" href="${hrefs.plan({ sel: `s:${w.id}` })}">${icon("roadmap", 14)}Show on the plan chart</a><a class="btn-link" href="${hrefs.proposal(`step-${w.n}`)}">Read the full text of ${w.id}</a></p>
        <ul class="st-epics">${join(w.slices.map((s) => html`<li><a href="${hrefs.map({ level: 2, wave: w.id, epic: s.id })}">${s.label}</a> <span class="muted sm">${plural(s.tasks.length, "task")}</span> <span class="rv-slot" data-for="${s.reviewId}">${markPill(ctx.reviews, s.reviewId)}</span></li>`))}</ul>
        ${w.step.decisions.length > 0 ? html`<h3>Decisions in this ${D.words.noun}</h3>${lines(w.step.decisions.map((d) => d.text))}` : ""}
        ${ctx.proposal.risks.some((r) => r.step === w.n) ? html`<h3>Risks as the plan writes them</h3><ul class="st-tech-risks">${join(ctx.proposal.risks.filter((r) => r.step === w.n).map((r) => html`<li>${titleHtml(r.text)} <span class="muted sm">${r.source}</span></li>`))}</ul>` : ""}</section>`
    : html``;
  const name = adv ? w.id : p.name;
  const stepsOfPart = w.tasks.length > 0 ? stepText([Math.min(...w.tasks.map((t) => D.steps.of.get(t.id) ?? 1)), Math.max(...w.tasks.map((t) => D.steps.of.get(t.id) ?? 1))]) : "";
  return {
    title: `${p.name} · Overview`,
    body: html`<div class="container page-body st st-part" data-w="${w.hue}">
      <nav class="st-crumbs" aria-label="Breadcrumb"><ol><li><a href="${hrefs.overview()}">Overview</a></li><li><span aria-current="page">${p.name}</span></li></ol></nav>
      <header class="st-part-head"><span class="st-part-ic" aria-hidden="true">${icon(w.text.icon, 24)}</span>
        <div><p class="st-kicker">Part ${i + 1} of ${D.waves.length} ${code(w)} ${yearChip(p.year)}</p><h1>${p.title}</h1><p class="st-part-line">${p.line}</p></div></header>
      <div class="st-split"><div class="st-split-main">
      ${p.today.length > 0 || p.after.length > 0 ? html`<section class="st-sec st-before-after" aria-label="Before and after">
        ${p.today.length > 0 ? html`<div class="st-col st-today"><h2>${icon("clock", 16)}Today</h2>${lines(p.today)}</div>` : ""}
        <div class="st-col st-after"><h2>${icon("check", 16)}After this part</h2>${lines(p.after)}</div></section>` : ""}
      ${p.ships.length > 0 ? html`<section class="st-sec" aria-labelledby="sh-h"><h2 id="sh-h">It ships in ${p.ships.length} releases</h2><ol class="st-ships">${join(p.ships.map((s, k) => {
        const r = w.releases[k];
        const m = r ? ctx.schedule?.milestones.find((x) => x.wave === w.id && x.release === r.label) : undefined;
        return html`<li>${s}${m ? html` <span class="st-date">${estimateText(new Date(), m)}</span>` : ""}</li>`;
      }))}</ol></section>` : ""}
      ${myRisks.length > 0 ? html`<section class="st-sec" aria-labelledby="pr-h"><h2 id="pr-h">Risks</h2>${riskList(ctx, myRisks, false)}</section>` : ""}
      ${detail}
      </div><aside class="st-split-side" aria-label="Verdict and needs">
      <section class="st-sec st-verdict" aria-labelledby="vd-h"><h2 id="vd-h">Your verdict on ${p.name}</h2>
        ${partActions(ctx, { id: w.reviewId, wave: w.id, name, scope: { ids: w.reviewIds, groups: w.slices.length, tasks: w.tasks.length }, progress: adv ? tallyWords(tally, "task groups") : "" })}</section>
      <section class="st-sec st-facts-grid" aria-label="Order and needs">
        ${p.why ? html`<div><h2>Why it comes here</h2><p>${p.why}</p></div>` : ""}
        <div><h2>What must be ready first</h2>${needs.length > 0 ? html`<ul class="st-lines">${join(needs.map(({ x, n }) => html`<li><a href="${hrefs.outcome(x.id)}">${partOf(story, x).name}</a>: ${n} of ${plural(x.tasks.length, "task")}</li>`))}</ul><p class="muted sm">Only the pieces this part waits for, not all of them. <a href="${hrefs.plan({ sel: `s:${w.id}` })}">See exactly what waits for what</a>.</p>` : html`<p>Nothing. It can start first.</p>`}
          ${prep ? html`<p class="gt-prep">${icon("clock", 14)}<span>Preparation (${plural(prep.prep, "task")}) can start early, so on the plan chart this part spans ${stepsOfPart.toLowerCase()}. The move itself starts at step ${prep.start}, after the work it waits for in ${prep.after.map((x) => partOf(story, x).name).join(", ")}.</span></p>` : ""}</div>
        <div><h2>What we need from you</h2>${w.owner > 0 ? (p.fromYou ? html`<p><span class="st-count">${w.owner}</span> ${p.fromYou}</p>` : html`<p>${plural(w.owner, "task only you can do", "tasks only you can do")}.</p>`) : html`<p>${p.fromYou || "Nothing."}</p>`}</div>
      </section></aside></div>
      <nav class="st-prevnext" aria-label="Parts">${nav(prev, "prev")}${nav(next, "next")}</nav>
    </div>`,
    onReview: () => true,
  };
}
