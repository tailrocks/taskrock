// The cut simulator page (#/cut): untick a part, see when everything else finishes at each pace, and what disappears with it.
// The parts to leave out are in the address (?off=W3,W5), so a cut can be shared and Back undoes it. All the arithmetic is in cut.ts.
import type { Ctx, View } from "./ctx";
import { cutDelta, cutGraph, dependents, type CutDelta, type CutGraph } from "./cut";
import type { PaceFacts } from "./facts";
import { dayText, parseDay } from "./dates";
import { html, join, plural, type Raw } from "./html";
import { icon } from "./icons";
import { labelOf } from "./labels";
import { isOwner, mapData, type MapData, type Wave } from "./mapdata";
import { replaceKeepingFocus } from "./focus";
import { advanced } from "./mode";
import { partName } from "./names";
import { hrefs } from "./router";
import type { PaceT } from "./schema";

const graphs = new WeakMap<MapData, CutGraph>();
function graphOf(D: MapData): CutGraph {
  const hit = graphs.get(D);
  if (hit) return hit;
  const made = cutGraph(D.steps.tasks.map((t) => ({ id: t.id, needs: D.needs(t).map((b) => b.id) })));
  graphs.set(D, made);
  return made;
}

/** The parts left out, from the address. An id that is not a part of this plan is ignored. */
const offOf = (D: MapData, params: URLSearchParams): ReadonlySet<string> => new Set((params.get("off") ?? "").split(",").filter((id) => D.waves.some((w) => w.id === id)));

export interface Cut {
  /** Tasks of the parts that were unticked. */
  readonly chosen: ReadonlySet<string>;
  /** Tasks that cannot be built without them, in the parts that were kept. */
  readonly waiting: ReadonlySet<string>;
  /** Both together: everything that disappears. */
  readonly gone: ReadonlySet<string>;
}

export function cutOf(D: MapData, off: ReadonlySet<string>): Cut {
  const chosen = new Set(D.waves.filter((w) => off.has(w.id)).flatMap((w) => w.tasks.map((t) => t.id)));
  const waiting = dependents(graphOf(D), chosen);
  return { chosen, waiting, gone: new Set([...chosen, ...waiting]) };
}

/** One pace: the scheduler's headline (facts), and what the cut changes, as differences only. */
export interface PaceCut {
  readonly pace: PaceT;
  readonly facts: PaceFacts | null;
  readonly delta: CutDelta;
}

export function simulateCut(ctx: Ctx, cut: Cut): readonly PaceCut[] {
  const D = mapData(ctx);
  const sched = ctx.schedule;
  if (!sched) return [];
  const parts = D.waves.map((w) => ({ id: w.id, taskIds: w.tasks.map((t) => t.id), ownerTaskIds: w.tasks.filter(isOwner).map((t) => t.id) }));
  const cutIds = new Set(ctx.proposal.cuts.map((c) => c.id));
  const yearEnd = `${ctx.facts?.yearEnd.getFullYear() ?? new Date(sched.generated).getFullYear()}-12-31`;
  return sched.paces.map((pace, n) => {
    const facts = ctx.facts?.paces[n] ?? null;
    // Nothing cut: the difference is nothing, whatever the schedule says.
    const delta = cut.gone.size === 0 ? { daysSooner: 0, tasksFewer: 0, doneDelta: 0 } : cutDelta({ pace, parts, cutIds, partFacts: facts?.parts ?? new Map(), gone: cut.gone, yearEnd });
    return { pace, facts, delta };
  });
}

const when = (ctx: Ctx, iso: string): string => dayText(ctx.facts?.anchor ?? new Date(), iso);
const shiftDay = (iso: string, days: number): string => {
  const d = parseDay(iso);
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** One pace: the headline once, then only what the cut changes against it. */
function paceCard(ctx: Ctx, p: PaceCut, cutAny: boolean): Raw {
  const f = p.facts;
  const d = p.delta;
  const finish = f?.finish ?? null;
  const head = f ? html`<p class="cut-base"><strong>${f.yearText}.</strong> ${finish ? html`Everything finishes about ${when(ctx, finish.p50)}${advanced() ? `, 9 in 10 by ${when(ctx, finish.p90)}` : ""}${f.doneEstimated > 0 ? " (estimated)" : ""}.` : ""}</p>` : html``;
  const change = !cutAny
    ? html`<p class="muted">Nothing is cut yet, so this is the plan as it stands.</p>`
    : html`<ul class="cut-delta st-pace-lines">
        <li>${d.daysSooner > 0 ? html`<strong>${plural(d.daysSooner, "day")} sooner${finish ? html`: about ${when(ctx, shiftDay(finish.p50, d.daysSooner))}` : ""}.</strong>` : html`<strong>No sooner.</strong>`}</li>
        <li><strong>${plural(d.tasksFewer, "task")} fewer to build.</strong></li>
        ${d.doneDelta !== 0 ? html`<li>${plural(Math.abs(d.doneDelta), "task")} ${d.doneDelta < 0 ? "fewer" : "more"} done by 31 December.</li>` : ""}</ul>`;
  return html`<article class="st-pace cut-pace" data-pace="${p.pace.id}" aria-labelledby="cut-${p.pace.id}"><h3 id="cut-${p.pace.id}">${p.pace.label}</h3>${head}${change}</article>`;
}

/** The tasks that disappear, said in the same three kinds as the plan's headline: the agents' tasks (the ones "fewer to build" counts), yours, and the ones the schedule leaves out. */
function split(D: MapData, cut: Cut, agents: number | null): Raw {
  if (agents === null) return html``;
  const tasks = D.steps.tasks.filter((t) => cut.gone.has(t.id));
  const yours = tasks.filter(isOwner).length;
  const left = tasks.length - yours - agents;
  return html`<span class="muted sm">Of them ${plural(agents, "task")} ${agents === 1 ? "is" : "are"} built by agents, ${yours} ${yours === 1 ? "is" : "are"} yours${left > 0 ? `, and ${left} ${left === 1 ? "is" : "are"} left out of the schedule (cut, merged or conditional)` : ""}.</span>`;
}

/** What disappears: the tasks you cut, the tasks that waited for them, the gates no one needs any more, and (closed) the task groups left empty. */
function disappears(ctx: Ctx, D: MapData, cut: Cut, agents: number | null): Raw {
  if (cut.gone.size === 0) return html`<section class="st-sec" aria-labelledby="gone-h"><h2 id="gone-h">What disappears</h2><p class="muted">Nothing yet. Untick a part to see what goes with it.</p></section>`;
  const byWave = (ids: ReadonlySet<string>): readonly [Wave, number][] => D.waves.flatMap((w): [Wave, number][] => {
    const n = w.tasks.filter((t) => ids.has(t.id)).length;
    return n > 0 ? [[w, n]] : [];
  });
  const emptied = D.waves.flatMap((w) => w.slices.filter((s) => s.tasks.length > 0 && s.tasks.every((t) => cut.gone.has(t.id))).map((s) => ({ w, s })));
  const gates = D.steps.tasks.filter((t) => isOwner(t) && cut.gone.has(t.id));
  const wave = (w: Wave): string => `${advanced() ? `${w.id} ` : ""}${partName(ctx, w)}`;
  return html`<section class="st-sec cut-gone" aria-labelledby="gone-h"><h2 id="gone-h">What disappears</h2>
    <p><strong>${plural(cut.gone.size, "task")}</strong> would no longer be built: ${plural(cut.chosen.size, "task")} in the parts you left out${cut.waiting.size > 0 ? `, and ${plural(cut.waiting.size, "task")} in other parts that wait for them` : ""}.
      ${split(D, cut, agents)}</p>
    ${cut.waiting.size > 0 ? html`<h3>Tasks that cannot start without what you cut</h3><ul class="st-lines">${join(byWave(cut.waiting).map(([w, n]) => html`<li>${wave(w)}: ${plural(n, "task")}</li>`))}</ul>` : ""}
    ${gates.length > 0 ? html`<h3>Decisions you would no longer have to make <span class="counter">${gates.length}</span></h3><ul class="st-lines">${join(gates.map((g) => html`<li>${labelOf(D, g)}</li>`))}</ul>` : ""}
    ${emptied.length > 0 ? html`<details class="cut-groups-d"><summary>${plural(emptied.length, "task group")} left empty</summary><ul class="st-lines cut-groups">${join(emptied.slice(0, 40).map(({ w, s }) => html`<li>${s.label} <span class="muted sm">${wave(w)}, ${plural(s.tasks.length, "task")}</span></li>`))}</ul>${emptied.length > 40 ? html`<p class="muted sm">and ${emptied.length - 40} more.</p>` : ""}</details>` : ""}</section>`;
}

/** What a part's count holds: every task of the part, split the way the Overview and the plan's headline split them (agents', yours, not scheduled). */
function partCount(ctx: Ctx, w: Wave): string {
  const part = ctx.facts?.paces[0]?.parts.get(w.id);
  if (part === undefined) return plural(w.tasks.length, "task");
  // Tasks not written yet are in the schedule and not in the plan's issues: they are part of the part's count, said as such.
  const all = w.tasks.length + part.estimated;
  const yours = w.tasks.filter(isOwner).length;
  const left = all - part.tasks - yours;
  return `${plural(all, "task")} in all: ${part.tasks} built by agents${part.estimated > 0 ? ` (${part.estimated} estimated)` : ""}${yours > 0 ? `, ${yours} for you` : ""}${left > 0 ? `, ${left} not scheduled` : ""}`;
}

/** The ticks: one box per part, and the way back to all of them. */
function partsBox(ctx: Ctx, D: MapData, off: ReadonlySet<string>, cut: Cut): Raw {
  const adv = advanced();
  const box = (w: Wave): Raw => {
    const gone = [...cut.waiting].filter((id) => w.tasks.some((t) => t.id === id)).length;
    const on = !off.has(w.id);
    return html`<li class="cut-part" data-w="${w.hue}"><label class="check"><input type="checkbox" data-act="c-toggle" data-id="${w.id}" data-key="cut:${w.id}" ${on ? "checked" : ""}>
      <span class="cut-part-name">${adv ? html`<span class="mp-wtag">${w.id}</span>` : ""}${partName(ctx, w)}</span><span class="muted sm">${partCount(ctx, w)}${!on || gone === 0 ? "" : `, ${gone} of them wait for a part you left out`}</span></label></li>`;
  };
  return html`<legend>Parts to build</legend><ul>${join(D.waves.map(box))}</ul>${off.size > 0 ? html`<p><a class="btn-link" href="${hrefs.cut()}" data-key="cut-reset">Build every part again</a></p>` : ""}`;
}

/** What a cut does: when the rest finishes at each pace, and what disappears. This is what the live region holds. */
function results(ctx: Ctx, D: MapData, cut: Cut): Raw {
  const paces = simulateCut(ctx, cut);
  return html`${ctx.schedule
    ? html`<section class="st-sec cut-results" aria-labelledby="cut-h"><h2 id="cut-h">When it finishes</h2>
        <div class="st-paces">${join(paces.map((r) => paceCard(ctx, r, cut.gone.size > 0)))}</div>
        <p class="st-basis">${icon("clock", 14)}<span>The first line of each pace is the plan's own estimate, the same as on the Overview. What a cut changes is read from the scheduler's own typical run, task by task, without re-planning: the tasks that stay keep their dates, so a cut never pulls a date earlier, and the page shows differences only. ${ctx.facts?.basis ?? ""}.</span></p></section>`
    : html`<p class="muted">This plan has no schedule, so there are no dates to move. The list below still shows what a cut takes away.</p>`}
    ${disappears(ctx, D, cut, ctx.schedule ? (paces[0]?.delta.tasksFewer ?? 0) : null)}`;
}

export function cutView(ctx: Ctx, params: URLSearchParams): View {
  const D = mapData(ctx);
  const off = offOf(D, params);
  const cut = cutOf(D, off);
  return {
    title: "What if we cut a part",
    body: html`<div class="container page-body cut-page"><nav class="st-crumbs" aria-label="Breadcrumb"><ol><li><a href="${hrefs.plan()}">Plan</a></li><li><span aria-current="page">What if we cut a part</span></li></ol></nav>
      <h1 class="page-h">What if we cut a part?</h1>
      <p class="muted">Untick a part to leave it out. The page shows how much sooner the rest would finish at each pace, and what goes with it: a task that waits for something you cut cannot be built either. Nothing is changed; this only shows the plan.</p>
      <fieldset class="cut-parts" id="cut-parts">${partsBox(ctx, D, off, cut)}</fieldset>
      <div id="cut-out" aria-live="polite">${results(ctx, D, cut)}</div></div>`,
    keep: (next) => next.kind === "cut",
    // A tick changes the address and what the page holds, not the page: the live region is one element for the whole visit, so a screen reader hears the change.
    update: (next) => {
      const box = document.getElementById("cut-parts");
      const out = document.getElementById("cut-out");
      if (next.kind !== "cut" || !box || !out) return false;
      const now = offOf(D, next.params);
      const c = cutOf(D, now);
      replaceKeepingFocus(box, partsBox(ctx, D, now, c).value);
      out.innerHTML = results(ctx, D, c).value;
      return true;
    },
  };
}

/** Actions with data-act="c-…": a part is ticked or unticked, and the address says which are out. */
export function cutAction(act: string, el: HTMLElement, ctx: Ctx): void {
  if (act !== "c-toggle") return;
  const D = mapData(ctx);
  const route = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const off = new Set(offOf(D, route));
  const id = el.dataset["id"] ?? "";
  if (off.has(id)) off.delete(id);
  else off.add(id);
  location.replace(hrefs.cut({ off: off.size > 0 ? D.waves.filter((w) => off.has(w.id)).map((w) => w.id).join(",") : null }));
}
