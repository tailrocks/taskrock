import { hiddenInFields, revealHidden, type FieldHit } from "./hidden";
import type { Kind, SlimIssueT } from "./schema";

export interface Label {
  readonly name: string;
  readonly kind: "plan" | "owner" | "stage";
  readonly hue: number;
}

export interface Issue {
  readonly id: string; // plan + "/" + key
  readonly plan: string;
  readonly key: string;
  readonly kind: Kind;
  readonly title: string;
  readonly org: string;
  readonly repoName: string;
  readonly repoFull: string;
  readonly milestone: string;
  readonly agent: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly reviewAgent: string | null;
  readonly reviewModel: string | null;
  readonly reviewEffort: string | null;
  /** On an epic that stands for tasks not yet written: how many it will expand to (R5-D5). Null on every other issue. */
  readonly estimateTasks: number | null;
  /** The hash of this issue as the server sent it: what a verdict made here is a verdict on. */
  readonly hash: string;
  /** What the issue's own fields hold that the screen would hide (the strings above are already written out with their code points). */
  readonly hits: readonly FieldHit[];
  readonly labels: readonly Label[];
  readonly searchText: string;
  readonly crossIds: ReadonlySet<string>;
  number: number;
  order: number; // global plan order
  parent: Issue | null;
  children: Issue[];
  blockedBy: Issue[];
  blocking: Issue[];
  taskCount: number;
}

export interface Milestone {
  readonly repo: Repo;
  readonly number: number;
  readonly title: string;
  readonly plans: readonly string[];
  readonly issues: Issue[];
}

export interface Repo {
  readonly org: string;
  readonly name: string;
  readonly full: string;
  readonly issues: Issue[]; // index = number - 1
  readonly milestones: Milestone[];
}

export interface Model {
  readonly issues: readonly Issue[];
  readonly byId: ReadonlyMap<string, Issue>;
  readonly repos: ReadonlyMap<string, Repo>; // key "org/name"
  readonly milestoneOf: (i: Issue) => Milestone;
}

const RANK: Readonly<Record<Kind, number>> = { Initiative: 0, Epic: 1, Task: 2, Bug: 2 };
const planHue = (plan: string): number => (parseInt(plan, 10) * 47 + 200) % 360;

function natural(a: string, b: string): number {
  const pa = a.split(/(\d+)/);
  const pb = b.split(/(\d+)/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "";
    const y = pb[i] ?? "";
    if (x === y) continue;
    const nx = Number(x);
    const ny = Number(y);
    if (i % 2 === 1 && Number.isFinite(nx) && Number.isFinite(ny)) return nx - ny;
    return x < y ? -1 : 1;
  }
  return 0;
}

const hitsById = new Map<string, readonly FieldHit[]>();
/** The hits of an issue's own fields, for a page that draws the issue's text and has only its id. */
export const fieldHitsOf = (id: string): readonly FieldHit[] => hitsById.get(id) ?? [];

const shown = (s: string | null): string | null => (s === null ? null : revealHidden(s));

export function buildModel(rawIssues: readonly SlimIssueT[]): Model {
  hitsById.clear();
  const issues: Issue[] = rawIssues.map((r) => {
    // What a person reads of a title, a repo, a milestone or a routing string is what an agent reads: a character the screen would hide is written out.
    const repoFull = revealHidden(r.repo);
    const [org = "", repoName = ""] = repoFull.split("/");
    const title = revealHidden(r.title);
    const milestone = revealHidden(r.milestone);
    const hits = hiddenInFields(r);
    hitsById.set(`${r.plan}/${r.key}`, hits);
    const labels: Label[] = [{ name: `plan:${r.plan}`, kind: "plan", hue: planHue(r.plan) }];
    if (r.agent === "Owner") labels.push({ name: "owner", kind: "owner", hue: 40 });
    if (r.stage2) labels.push({ name: "stage 2", kind: "stage", hue: 285 });
    return {
      id: `${r.plan}/${r.key}`,
      plan: r.plan,
      key: r.key,
      kind: r.type,
      title,
      org,
      repoName,
      repoFull,
      milestone,
      agent: shown(r.agent),
      model: shown(r.model),
      effort: shown(r.effort),
      reviewAgent: shown(r.review_agent),
      reviewModel: shown(r.review_model),
      reviewEffort: shown(r.review_effort),
      estimateTasks: r.estimate_tasks ?? null,
      hash: r.hash,
      hits,
      labels,
      searchText: `${title} ${r.key} ${r.plan} ${repoFull} ${milestone}`.toLowerCase(),
      crossIds: new Set(r.cross_blocked_by),
      number: 0,
      order: 0,
      parent: null,
      children: [],
      blockedBy: [],
      blocking: [],
      taskCount: 0,
    };
  });
  const byId = new Map(issues.map((i) => [i.id, i]));
  const need = (id: string, from: string): Issue => {
    const found = byId.get(id);
    if (!found) throw new Error(`Issue ${from} refers to ${id}, which is not in the plan`);
    return found;
  };

  // links
  rawIssues.forEach((r, n) => {
    const issue = issues[n];
    if (!issue) return;
    if (r.parent) {
      const p = need(`${r.plan}/${r.parent}`, issue.id);
      issue.parent = p;
      p.children.push(issue);
    }
    for (const b of r.blocked_by) issue.blockedBy.push(need(`${r.plan}/${b}`, issue.id));
    for (const b of r.cross_blocked_by) issue.blockedBy.push(need(b, issue.id));
    for (const b of issue.blockedBy) b.blocking.push(issue);
  });

  // Leaf tasks under each issue. Dependency steps live in mapdata.ts, the one place that computes them.
  const count = (i: Issue): number => (i.taskCount ||= i.children.length === 0 ? 1 : i.children.reduce((a, c) => a + count(c), 0));
  for (const i of issues) count(i);

  [...issues].sort((a, b) => natural(a.plan, b.plan) || RANK[a.kind] - RANK[b.kind] || natural(a.key, b.key)).forEach((i, n) => {
    i.order = n;
  });

  // numbers per repo: plan, then Initiative/Epic/Task, then natural key order
  const repos = new Map<string, Repo>();
  for (const i of issues) {
    let r = repos.get(i.repoFull);
    if (!r) {
      r = { org: i.org, name: i.repoName, full: i.repoFull, issues: [], milestones: [] };
      repos.set(i.repoFull, r);
    }
    r.issues.push(i);
  }
  const msByKey = new Map<string, Milestone>();
  for (const r of repos.values()) {
    r.issues.sort((a, b) => natural(a.plan, b.plan) || RANK[a.kind] - RANK[b.kind] || natural(a.key, b.key));
    r.issues.forEach((i, n) => {
      i.number = n + 1;
    });
    const titles = [...new Set(r.issues.map((i) => i.milestone))];
    titles.forEach((title, n) => {
      const list = r.issues.filter((i) => i.milestone === title);
      const m: Milestone = { repo: r, number: n + 1, title, plans: [...new Set(list.map((i) => i.plan))], issues: list };
      r.milestones.push(m);
      msByKey.set(`${r.full}\0${title}`, m);
    });
  }
  return {
    issues,
    byId,
    repos,
    milestoneOf: (i) => {
      const m = msByKey.get(`${i.repoFull}\0${i.milestone}`);
      if (!m) throw new Error(`No milestone for ${i.id}`);
      return m;
    },
  };
}
