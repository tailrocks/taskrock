import type { Ctx } from "./ctx";
import type { IconName } from "./icons";
import { EPIC_LABEL, hueOf, PLAN_SHORT, RELEASE_TEXT, WAVE_TEXT, type WaveText } from "./map-content";
import type { Issue } from "./model";
import type { Tally } from "./reviews";
import type { ProposalStepT } from "./schema";

// The map's graph, derived once from review.next.json (the model) and proposal.json (waves, releases, relaxed edges).

export interface Release {
  readonly label: string;
  readonly name: string;
  readonly goal: string;
  readonly taskIds: ReadonlySet<string>;
  /** W0 owner tasks this release needs. */
  readonly ownerIds: readonly string[];
}

/** The tasks of one epic that belong to one wave. */
export interface Slice {
  readonly id: string;
  readonly epic: Issue;
  readonly label: string;
  readonly line: string;
  readonly tasks: readonly Issue[];
}

export interface Wave {
  readonly n: number;
  /** Which of the seven colours (`data-w`). */
  readonly hue: number;
  /** Everything "Approve all in this wave" marks: the wave, its epics and its tasks. */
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

export interface MapData {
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
  /** The longest chain of waves, with W1's releases in order: the critical-path strip. */
  readonly path: readonly PathStop[];
  /** Every epic on the map once, even when it sits in several waves. */
  readonly epicIds: readonly string[];
  readonly epicCount: number;
}

export interface PathStop {
  readonly wave: Wave;
  readonly release: Release | null;
}

export const isOwner = (t: Issue): boolean => t.agent === "Owner";
export const productOf = (plan: string): { readonly name: string; readonly icon: IconName } => PLAN_SHORT[plan] ?? { name: plan, icon: "box" };

const cache = new WeakMap<Ctx["proposal"], MapData>();

export function mapData(ctx: Ctx): MapData {
  const hit = cache.get(ctx.proposal);
  if (hit) return hit;
  const { model, proposal } = ctx;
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

  const waveOf = new Map<string, Wave>();
  const sliceOf = new Map<string, Slice>();
  const waves = proposal.steps.map((step): Wave => {
    const text = WAVE_TEXT[step.phase] ?? { label: step.name, goal: step.short, icon: "flag", gets: step.delivers || step.short };
    const slices = step.epics.map((e): Slice => {
      const epic = need(e.id);
      const tasks = (e.taskIds ?? epic.children.map((c) => c.id)).map(need);
      return { id: e.id, epic, label: EPIC_LABEL[e.id] ?? e.title.replace(/`/g, ""), line: e.line, tasks };
    });
    const tasks = slices.flatMap((s) => s.tasks);
    const releases = step.releases.map((r): Release => ({
      label: r.label,
      name: RELEASE_TEXT[r.label]?.label ?? r.title,
      goal: RELEASE_TEXT[r.label]?.goal ?? "",
      taskIds: new Set(r.taskIds),
      ownerIds: r.ownerIds,
    }));
    const reviewIds = [...new Set([step.reviewId, ...slices.map((x) => x.id), ...tasks.map((t) => t.id)])];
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

  const epicIds = [...new Set(waves.flatMap((w) => w.slices.map((x) => x.id)))];
  const made: MapData = {
    waves,
    waveOf,
    sliceOf,
    needs: (t) => needs.get(t.id) ?? [],
    unlocks: (t) => unlocks.get(t.id) ?? [],
    relaxedOut: (t) => relaxedOut.get(t.id) ?? 0,
    ownerNote: new Map(proposal.steps.flatMap((s) => s.ownerTasks.map((o) => [o.id, o.note] as const))),
    waveLinks,
    waveNeeds: (w) => needsW.get(w.id) ?? [],
    waveUnlocks: (w) => unlocksW.get(w.id) ?? [],
    path,
    epicIds,
    epicCount: epicIds.length,
  };
  cache.set(ctx.proposal, made);
  return made;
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

/** The one progress count: task groups (epics) reviewed, out of every task group on the map. Waves are not counted apart. */
export const overallTally = (ctx: Ctx): Tally => ctx.reviews.tally(mapData(ctx).epicIds);
export const waveTally = (ctx: Ctx, w: Wave): Tally => ctx.reviews.tally(w.slices.map((s) => s.id));
