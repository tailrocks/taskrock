import type { Kind, ProjectDef, SlimIssueT } from "./schema";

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
  /** The first paragraph of the Outcome, plain text (the server cuts it from the sections, which load per issue). */
  readonly summary: string;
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
  description: string;
}

export interface Project {
  readonly org: string;
  readonly number: number;
  readonly title: string;
  readonly description: string;
  readonly kind: "delivery" | "portfolio";
  readonly issues: readonly Issue[];
}

export interface Org {
  readonly name: string;
  readonly repos: Repo[];
  readonly projects: Project[];
  readonly issues: Issue[];
}

export interface Model {
  readonly issues: readonly Issue[];
  readonly byId: ReadonlyMap<string, Issue>;
  readonly orgs: ReadonlyMap<string, Org>;
  readonly repos: ReadonlyMap<string, Repo>; // key "org/name"
  readonly projects: readonly Project[];
  readonly milestoneOf: (i: Issue) => Milestone;
  readonly projectsOf: (i: Issue) => readonly Project[];
}

export const PROJECT_STATUSES = ["Todo", "In Progress", "In Review", "Done"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
/** The plan data carries no progress: every planned issue starts in Todo. */
export const STATUS: ProjectStatus = "Todo";

const RANK: Readonly<Record<Kind, number>> = { Initiative: 0, Epic: 1, Task: 2 };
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

const matches = (m: ProjectDef["match"], i: Issue): boolean => (m.org === undefined || m.org === i.org) && (m.repo === undefined || m.repo === i.repoFull) && (m.kind === undefined || m.kind === i.kind);

function describeRepo(r: Repo): string {
  const tasks = r.issues.filter((i) => i.kind === "Task" && i.agent !== "Owner");
  if (tasks.length === 0) {
    const owner = r.issues.filter((i) => i.agent === "Owner").length;
    return `Initiatives, epics and ${owner} owner tasks of every plan.`;
  }
  const epics = new Map<string, number>();
  for (const t of tasks) {
    if (!t.parent) continue;
    const name = t.parent.title.replace(/^\d+\s+\S+:\s*/, "");
    epics.set(name, (epics.get(name) ?? 0) + 1);
  }
  const top = [...epics].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([t]) => t);
  const more = epics.size - top.length;
  return `Planned work: ${top.join("; ").replace(/`/g, "")}${more > 0 ? `; and ${more} more ${more === 1 ? "epic" : "epics"}` : ""}.`;
}

export function buildModel(rawIssues: readonly SlimIssueT[], projectDefs: readonly ProjectDef[]): Model {
  const issues: Issue[] = rawIssues.map((r) => {
    const [org = "", repoName = ""] = r.repo.split("/");
    const labels: Label[] = [{ name: `plan:${r.plan}`, kind: "plan", hue: planHue(r.plan) }];
    if (r.agent === "Owner") labels.push({ name: "owner", kind: "owner", hue: 40 });
    if (r.stage2) labels.push({ name: "stage 2", kind: "stage", hue: 285 });
    return {
      id: `${r.plan}/${r.key}`,
      plan: r.plan,
      key: r.key,
      kind: r.type,
      title: r.title,
      org,
      repoName,
      repoFull: r.repo,
      milestone: r.milestone,
      agent: r.agent,
      model: r.model,
      effort: r.effort,
      reviewAgent: r.review_agent,
      reviewModel: r.review_model,
      reviewEffort: r.review_effort,
      summary: r.summary,
      labels,
      searchText: `${r.title} ${r.key} ${r.plan} ${r.repo} ${r.milestone}`.toLowerCase(),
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
    if (!found) throw new Error(`Issue ${from} refers to ${id}, which is not in review.json`);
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
      r = { org: i.org, name: i.repoName, full: i.repoFull, issues: [], milestones: [], description: "" };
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
  for (const r of repos.values()) r.description = describeRepo(r);

  const orgs = new Map<string, Org>();
  for (const r of [...repos.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    let o = orgs.get(r.org);
    if (!o) {
      o = { name: r.org, repos: [], projects: [], issues: [] };
      orgs.set(r.org, o);
    }
    o.repos.push(r);
    o.issues.push(...r.issues);
  }
  const projects: Project[] = projectDefs.map(({ match, ...p }) => ({ ...p, issues: issues.filter((i) => matches(match, i)) }));
  for (const p of projects) orgs.get(p.org)?.projects.push(p);

  const projectIndex = new Map<string, Project[]>();
  for (const p of projects) for (const i of p.issues) projectIndex.set(i.id, [...(projectIndex.get(i.id) ?? []), p]);

  return {
    issues,
    byId,
    orgs,
    repos,
    projects,
    milestoneOf: (i) => {
      const m = msByKey.get(`${i.repoFull}\0${i.milestone}`);
      if (!m) throw new Error(`No milestone for ${i.id}`);
      return m;
    },
    projectsOf: (i) => projectIndex.get(i.id) ?? [],
  };
}
