import type { Ctx } from "./ctx";
import type { IconName } from "./icons";
import { hueOf, stepWords, type StepWords } from "./map-content";
import type { Issue, Model } from "./model";
import type { Tally } from "./reviews";
import type { Content, Proposal, ProposalStepT, WaveText } from "./schema";
import { sliceId, sliceTasks } from "./targets";

// The plan's graph, derived once per plan from the issues, the proposal (waves, releases, relaxed edges) and the plan's
// words. It is the one owner of dependency steps: the chart, the issue pages, the project tables and search read them here.

export interface Release {
  readonly label: string;
  readonly name: string;
  readonly goal: string;
  readonly taskIds: ReadonlySet<string>;
  /** W0 owner tasks this release needs. */
  readonly ownerIds: readonly string[];
}

/** A task group: the tasks of one epic that belong to one wave, reviewed under its own id (see targets.ts). */
export interface Slice {
  readonly id: string;
  readonly reviewId: string;
  readonly epic: Issue;
  readonly label: string;
  readonly line: string;
  readonly tasks: readonly Issue[];
}

export interface Wave {
  readonly n: number;
  /** Which of the seven colours (`data-w`). */
  readonly hue: number;
  /** Everything "Approve all" marks: the wave, its task groups and its tasks. Nothing outside this wave. */
  readonly reviewIds: readonly string[];
  readonly id: string;
  readonly reviewId: string;
  readonly text: WaveText;
  readonly step: ProposalStepT;
  readonly slices: readonly Slice[];
  readonly tasks: readonly Issue[];
  readonly owner: number;
  readonly releases: readonly Release[];
}

/** Dependency steps: a task's step is one more than the longest chain of blockers before it, relaxed edges removed. */
export interface Steps {
  readonly of: ReadonlyMap<string, number>;
  readonly count: number;
  /** Tasks in each step, index 0 = step 1. */
  readonly width: readonly number[];
  /** The longest chain, first task first. */
  readonly chain: readonly Issue[];
  readonly tasks: readonly Issue[];
}

export interface MapData {
  /** What the steps are called in this plan: "wave" or "milestone". */
  readonly words: StepWords;
  readonly waves: readonly Wave[];
  readonly waveOf: ReadonlyMap<string, Wave>;
  readonly sliceOf: ReadonlyMap<string, Slice>;
  /** Blockers of a task: leaf tasks, with the relaxed edges of waves.json removed. */
  readonly needs: (t: Issue) => readonly Issue[];
  readonly unlocks: (t: Issue) => readonly Issue[];
  readonly relaxedOut: (t: Issue) => number;
  readonly ownerNote: ReadonlyMap<string, string>;
  /** Task links between waves, keyed "W1>W3" (blocker wave > waiting wave). */
  readonly waveLinks: ReadonlyMap<string, number>;
  /** Waves a wave waits for, and waves that wait for it, in wave order. */
  readonly waveNeeds: (w: Wave) => readonly Wave[];
  readonly waveUnlocks: (w: Wave) => readonly Wave[];
  /** The longest chain of waves, with releases in order: the critical-path strip. */
  readonly path: readonly PathStop[];
  /** Every task group of every wave: what Advanced mode counts. */
  readonly sliceIds: readonly string[];
  /** Distinct epics, for "N epics" in technical summaries. */
  readonly epicCount: number;
  readonly steps: Steps;
  /** First and last step of an issue's tasks (a task's own step twice); null for an issue with no planned task. */
  readonly span: (i: Issue) => readonly [number, number] | null;
  readonly productOf: (plan: string) => { readonly name: string; readonly icon: IconName };
  /** A short name for a task: the written label or the owner note, else its title. */
  readonly ownerLabel: (id: string) => string | undefined;
}

export interface PathStop {
  readonly wave: Wave;
  readonly release: Release | null;
}

export const isOwner = (t: Issue): boolean => t.agent === "Owner";

const cache = new WeakMap<Proposal, MapData>();

export function mapData(ctx: Pick<Ctx, "model" | "proposal" | "content">): MapData {
  const hit = cache.get(ctx.proposal);
  if (hit) return hit;
  const made = build(ctx.model, ctx.proposal, ctx.content);
  cache.set(ctx.proposal, made);
  return made;
}

function build(model: Model, proposal: Proposal, content: Content): MapData {
  const need = (id: string): Issue => {
    const i = model.byId.get(id);
    if (!i) throw new Error(`proposal.json names ${id}, which is not in the issue data. Run: bun scripts/gen-proposal.ts`);
    return i;
  };

  const relaxed = new Set(proposal.relaxed.groups.flatMap((g) => g.pairs.map((p) => `${p.from}|${p.to}`)));
  const leaves = (i: Issue): Issue[] => (i.children.length > 0 ? i.children.flatMap(leaves) : [i]);
  const needs = new Map<string, Issue[]>();
  const unlocks = new Map<string, Issue[]>();
  const relaxedOut = new Map<string, number>();
  for (const t of model.issues) {
    if (t.kind !== "Task") continue;
    const all = [...new Map(t.blockedBy.flatMap(leaves).map((b) => [b.id, b])).values()];
    const kept = all.filter((b) => !relaxed.has(`${t.id}|${b.id}`));
    needs.set(t.id, kept);
    if (kept.length < all.length) relaxedOut.set(t.id, all.length - kept.length);
    for (const b of kept) unlocks.set(b.id, [...(unlocks.get(b.id) ?? []), t]);
  }
  const needsOf = (t: Issue): readonly Issue[] => needs.get(t.id) ?? [];

  const waveOf = new Map<string, Wave>();
  const sliceOf = new Map<string, Slice>();
  const waves = proposal.steps.map((step): Wave => {
    const text = content.waves[step.phase] ?? { label: step.name, goal: step.short, icon: "flag", gets: step.delivers || step.short };
    const slices = step.epics.map((e): Slice => {
      const epic = need(e.id);
      const tasks = sliceTasks(e, (id) => need(id).children.map((c) => c.id)).map(need);
      return { id: e.id, reviewId: sliceId(step.phase, e.id), epic, label: content.epicLabels[e.id] ?? e.title.replace(/`/g, ""), line: e.line, tasks };
    });
    const tasks = slices.flatMap((s) => s.tasks);
    const releases = step.releases.map((r): Release => ({
      label: r.label,
      name: content.releases[r.label]?.label ?? r.title,
      goal: content.releases[r.label]?.goal ?? "",
      taskIds: new Set(r.taskIds),
      ownerIds: r.ownerIds,
    }));
    const reviewIds = [...new Set([step.reviewId, ...slices.map((x) => x.reviewId), ...tasks.map((t) => t.id)])];
    const wave: Wave = { n: step.n, hue: hueOf(step.n), reviewIds, id: step.phase, reviewId: step.reviewId, text, step, slices, tasks, owner: tasks.filter(isOwner).length, releases };
    for (const s of slices) {
      for (const t of s.tasks) {
        waveOf.set(t.id, wave);
        sliceOf.set(t.id, s);
      }
    }
    return wave;
  });

  const waveLinks = new Map<string, number>();
  for (const [id, list] of needs) {
    const w = waveOf.get(id);
    if (!w) continue;
    for (const b of list) {
      const bw = waveOf.get(b.id);
      if (bw && bw !== w) waveLinks.set(`${bw.id}>${w.id}`, (waveLinks.get(`${bw.id}>${w.id}`) ?? 0) + 1);
    }
  }

  // Waves that wait on earlier waves only; a link back to a later wave is a loosened loop and is not a "need".
  const byWaveId = new Map(waves.map((w) => [w.id, w]));
  const needsW = new Map<string, Wave[]>();
  const unlocksW = new Map<string, Wave[]>();
  for (const k of waveLinks.keys()) {
    const [from = "", to = ""] = k.split(">");
    const a = byWaveId.get(from);
    const b = byWaveId.get(to);
    if (!a || !b || a.n >= b.n) continue;
    needsW.set(b.id, [...(needsW.get(b.id) ?? []), a].sort((x, y) => x.n - y.n));
    unlocksW.set(a.id, [...(unlocksW.get(a.id) ?? []), b].sort((x, y) => x.n - y.n));
  }
  const depthW = new Map<string, number>();
  const via = new Map<string, Wave>();
  for (const w of waves) {
    let best = 0;
    for (const a of needsW.get(w.id) ?? []) {
      const d = (depthW.get(a.id) ?? 0) + 1;
      if (d > best) {
        best = d;
        via.set(w.id, a);
      }
    }
    depthW.set(w.id, best);
  }
  let last: Wave | undefined;
  for (const w of waves) if (!last || (depthW.get(w.id) ?? 0) >= (depthW.get(last.id) ?? 0)) last = w;
  const chain: Wave[] = [];
  for (let cur = last; cur; cur = via.get(cur.id)) chain.unshift(cur);
  const path = chain.flatMap((w): PathStop[] => (w.releases.length > 0 ? w.releases.map((release) => ({ wave: w, release })) : [{ wave: w, release: null }]));

  // Steps over every planned task: the one dependency depth on every page.
  const allTasks = model.issues.filter((i) => i.kind === "Task");
  const d = depths(allTasks, needsOf);
  const of = new Map([...d].map(([id, n]) => [id, n + 1]));
  const count = Math.max(1, ...of.values());
  const width = new Array<number>(count).fill(0);
  for (const s of of.values()) width[s - 1] = (width[s - 1] ?? 0) + 1;
  const steps: Steps = { of, count, width, chain: longestChain(allTasks, needsOf), tasks: waves.flatMap((w) => w.tasks) };
  const spans = new Map<string, readonly [number, number] | null>();
  const span = (i: Issue): readonly [number, number] | null => {
    const known = spans.get(i.id);
    if (known !== undefined) return known;
    const own = of.get(i.id);
    let out: readonly [number, number] | null = own !== undefined ? [own, own] : null;
    for (const c of i.children) {
      const s = span(c);
      if (s) out = out ? [Math.min(out[0], s[0]), Math.max(out[1], s[1])] : s;
    }
    spans.set(i.id, out);
    return out;
  };

  const ownerNote = new Map(proposal.steps.flatMap((s) => s.ownerTasks.map((o) => [o.id, o.note] as const)));
  return {
    words: stepWords(proposal.mode),
    waves,
    waveOf,
    sliceOf,
    needs: needsOf,
    unlocks: (t) => unlocks.get(t.id) ?? [],
    relaxedOut: (t) => relaxedOut.get(t.id) ?? 0,
    ownerNote,
    waveLinks,
    waveNeeds: (w) => needsW.get(w.id) ?? [],
    waveUnlocks: (w) => unlocksW.get(w.id) ?? [],
    path,
    sliceIds: waves.flatMap((w) => w.slices.map((s) => s.reviewId)),
    epicCount: new Set(waves.flatMap((w) => w.slices.map((s) => s.id))).size,
    steps,
    span,
    productOf: (plan) => content.products[plan] ?? { name: plan, icon: "box" },
    ownerLabel: (id) => content.ownerLabels[id],
  };
}

/** Longest-path depth of each task inside `tasks`, counting only links between them. 0 = can start first. */
export function depths(tasks: readonly Issue[], needs: (t: Issue) => readonly Issue[]): Map<string, number> {
  const inside = new Set(tasks.map((t) => t.id));
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const walk = (t: Issue): number => {
    const known = depth.get(t.id);
    if (known !== undefined) return known;
    if (visiting.has(t.id)) return 0; // a cycle: the data has none, but never loop
    visiting.add(t.id);
    let d = 0;
    for (const b of needs(t)) if (inside.has(b.id)) d = Math.max(d, walk(b) + 1);
    visiting.delete(t.id);
    depth.set(t.id, d);
    return d;
  };
  for (const t of tasks) walk(t);
  return depth;
}

/** The longest chain of links inside `tasks`, first task first. */
export function longestChain(tasks: readonly Issue[], needs: (t: Issue) => readonly Issue[]): Issue[] {
  const depth = depths(tasks, needs);
  const inside = new Map(tasks.map((t) => [t.id, t]));
  let end: Issue | undefined;
  for (const t of tasks) if (!end || (depth.get(t.id) ?? 0) > (depth.get(end.id) ?? 0)) end = t;
  const chain: Issue[] = [];
  for (let cur = end; cur; ) {
    chain.unshift(cur);
    const d = depth.get(cur.id) ?? 0;
    cur = d === 0 ? undefined : needs(cur).find((b) => inside.has(b.id) && depth.get(b.id) === d - 1);
  }
  return chain;
}

/**
 * A part the owner allows only after other parts (content `waitsFor`): how many of its tasks are early preparation
 * (they reach no task of those parts), and the step where the rest starts. Null when the rule splits nothing.
 */
export interface Prep {
  readonly prep: number;
  /** The preparation tasks themselves. */
  readonly prepIds: ReadonlySet<string>;
  readonly start: number;
  readonly after: readonly Wave[];
}
const prepCache = new WeakMap<MapData, Map<string, Prep | null>>();
export function prepOf(D: MapData, w: Wave, waitsFor: readonly string[]): Prep | null {
  const m = prepCache.get(D) ?? new Map<string, Prep | null>();
  prepCache.set(D, m);
  const known = m.get(w.id);
  if (known !== undefined) return known;
  const after = D.waves.filter((x) => waitsFor.includes(x.id));
  const gate = new Set(after.flatMap((x) => x.tasks.map((t) => t.id)));
  const reaches = (t: Issue, seen = new Set<string>()): boolean =>
    D.needs(t).some((b) => {
      if (gate.has(b.id)) return true;
      if (seen.has(b.id)) return false;
      seen.add(b.id);
      return reaches(b, seen);
    });
  const rest = gate.size > 0 ? w.tasks.filter((t) => reaches(t)) : [];
  const out = rest.length > 0 && rest.length < w.tasks.length ? { prep: w.tasks.length - rest.length, prepIds: new Set(w.tasks.filter((t) => !rest.includes(t)).map((t) => t.id)), start: Math.min(...rest.map((t) => D.steps.of.get(t.id) ?? 1)), after } : null;
  m.set(w.id, out);
  return out;
}

/** "W1 Atlas on 3 chains"; a plan whose wave label is its code ("v0.5.3") says it once. */
export const waveText = (w: Pick<Wave, "id" | "text">): string => (w.text.label === w.id ? w.id : `${w.id} ${w.text.label}`);

/** "Step 3" or "Steps 2 to 9": how every page names a place on the plan chart. */
export const stepText = (s: readonly [number, number]): string => (s[0] === s[1] ? `Step ${s[0]}` : `Steps ${s[0]} to ${s[1]}`);

/** Task groups reviewed, out of every task group (an epic in one wave). Advanced mode's count. */
export const overallTally = (ctx: Ctx): Tally => ctx.reviews.tally(mapData(ctx).sliceIds);
export const waveTally = (ctx: Ctx, w: Wave): Tally => ctx.reviews.tally(w.slices.map((s) => s.reviewId));

/**
 * The one review count for the header, the overview and the Review page. Simple mode counts parts of the plan
 * (a part is reviewed once it has its own verdict); Advanced mode counts task groups.
 */
export function reviewTally(ctx: Ctx, advancedMode: boolean): { readonly tally: Tally; readonly one: string; readonly many: string } {
  if (advancedMode) return { tally: overallTally(ctx), one: "task group", many: "task groups" };
  return { tally: ctx.reviews.tally(mapData(ctx).waves.map((w) => w.reviewId)), one: "part", many: "parts" };
}
