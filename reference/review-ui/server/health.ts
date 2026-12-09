// What is wrong with the issue text of a plan, as counts: titles that stop in "...", titles that only say where, owner tasks with no
// verb, empty Steps, boilerplate, Done-when lines that read the plan's own files, and prose that claims an order the blockers do not give.
// The server turns them into the plan-health strip; scripts/data-health.ts prints them.
import { isLeafKind, type CheckFileT, type HealthCheckT, type PlanHealthT, type RawIssueT, type ReviewFileT } from "../src/schema";

export interface Health {
  readonly tasks: number;
  readonly titlesEndingInDots: number;
  readonly titlesOnlySayingWhere: number;
  readonly ownerTitlesWithoutVerb: number;
  readonly stepsNone: number;
  readonly boilerplateOutOfScope: number;
  readonly doneWhenReadsPlanFiles: number;
  readonly gatesWithoutBlocker: number;
  readonly proseOrderWithoutBlocker: number;
}

const VERBS = new Set(["add", "agree", "answer", "approve", "ask", "buy", "choose", "confirm", "create", "decide", "enable", "give", "grant", "install", "mark", "name", "open", "pick", "provide", "record", "retire", "review", "rotate", "send", "set", "sign", "take", "write", "accept", "move", "order", "pay", "register", "request", "revoke", "run", "start", "update", "verify"]);
const PLAN_FILES = /(redesign\/|interview\.md|plans\/)/;
const id = (i: Pick<RawIssueT, "plan" | "key">): string => `${i.plan}/${i.key}`;
/** The words of a title after its "NN F0.1:" prefix. */
const words = (title: string): string => title.replace(/^\S+ \S+:\s*/, "");
const body = (i: RawIssueT, heading: string): string => i.sections.find((s) => s.heading === heading)?.body ?? "";

export function dataHealth(issues: readonly RawIssueT[]): Health {
  const tasks = issues.filter((i) => isLeafKind(i.type));
  const byId = new Map(issues.map((i) => [id(i), i]));
  const blockers = (i: RawIssueT): string[] => [...i.blocked_by.map((b) => `${i.plan}/${b}`), ...i.cross_blocked_by];
  const reaches = (from: RawIssueT, target: string, seen = new Set<string>()): boolean =>
    blockers(from).some((b) => {
      if (b === target) return true;
      if (seen.has(b)) return false;
      seen.add(b);
      const next = byId.get(b);
      return next ? reaches(next, target, seen) : false;
    });
  let claims = 0;
  for (const t of tasks) {
    for (const m of body(t, "Outcome").matchAll(/\bafter ([A-Z]+\d*-\d+)\b/g)) {
      const target = byId.get(`${t.plan}/${m[1]}`);
      if (target && !reaches(t, id(target))) claims++;
    }
  }
  return {
    tasks: tasks.length,
    titlesEndingInDots: tasks.filter((t) => /(\.\.\.|…)\s*$/.test(t.title)).length,
    titlesOnlySayingWhere: tasks.filter((t) => /^\S+ \S+: In `[\w.-]+\/[\w.-]+`$/.test(t.title)).length,
    ownerTitlesWithoutVerb: tasks.filter((t) => t.agent === "Owner" && !VERBS.has((words(t.title).split(/\s+/)[0] ?? "").toLowerCase())).length,
    stepsNone: tasks.filter((t) => body(t, "Steps").trim().startsWith("None")).length,
    boilerplateOutOfScope: tasks.filter((t) => body(t, "Out of scope").trim().startsWith("None.")).length,
    doneWhenReadsPlanFiles: tasks.filter((t) => PLAN_FILES.test(body(t, "Done when"))).length,
    gatesWithoutBlocker: tasks.filter((t) => /\b(complete|verified)\b/i.test(body(t, "Done when")) && blockers(t).length === 0 && t.parent !== null).length,
    proseOrderWithoutBlocker: claims,
  };
}

export const REPORT: readonly [keyof Health, string][] = [
  ["tasks", "tasks"],
  ["titlesEndingInDots", "titles that stop in \"...\""],
  ["titlesOnlySayingWhere", "titles that only say \"In `repo`\""],
  ["ownerTitlesWithoutVerb", "owner tasks whose title has no verb first"],
  ["stepsNone", "tasks whose Steps say None"],
  ["boilerplateOutOfScope", "tasks with boilerplate Out of scope"],
  ["doneWhenReadsPlanFiles", "tasks whose Done when reads the plan's own files"],
  ["gatesWithoutBlocker", "tasks whose Done when says complete or verified, with no blocker"],
  ["proseOrderWithoutBlocker", "\"after X\" claims in the Outcome with no blocker path"],
];


// ---- the plan-health strip: what the plan's own data says about itself. Every part is optional; a plan with none of it has no strip.
const CHECKS: readonly { readonly key: keyof Health; readonly id: string; readonly label: string; readonly noun: string; readonly one: string }[] = [
  { key: "titlesEndingInDots", id: "titles", label: "No title stops in \"...\"", noun: "titles stop in \"...\"", one: "title stops in \"...\"" },
  { key: "titlesOnlySayingWhere", id: "where", label: "No title only says where", noun: "titles only name a repository", one: "title only names a repository" },
  { key: "stepsNone", id: "steps", label: "Every task has steps", noun: "tasks have no steps", one: "task has no steps" },
  { key: "doneWhenReadsPlanFiles", id: "done-files", label: "No Done-when reads a plan file", noun: "Done-when lines read a plan file", one: "Done-when line reads a plan file" },
  { key: "gatesWithoutBlocker", id: "gates", label: "Every gate has its blockers", noun: "gates claim completion with no blocker", one: "gate claims completion with no blocker" },
  { key: "proseOrderWithoutBlocker", id: "order", label: "Every \"after X\" is a blocker", noun: "\"after X\" claims have no blocker path", one: "\"after X\" claim has no blocker path" },
];

/** `taskrock check --json` findings, reduced to a summary and the rules that fire most. */
function checkRows(f: CheckFileT | "unreadable" | "other"): HealthCheckT[] {
  const bad = (detail: string): HealthCheckT[] => [{ id: "check", label: "taskrock check", status: "fail", detail }];
  if (f === "unreadable") return bad("the check result cannot be read: it is not a `taskrock check --json` document");
  if (f === "other") return bad("the check result is from another version of the plan");
  const errors = f.findings.filter((x) => x.severity === "error").length;
  const warnings = f.findings.filter((x) => x.severity === "warning").length;
  const failed = errors > 0 || !f.ok || !f.complete;
  const rows: HealthCheckT[] = [{ id: "check", label: "taskrock check", status: failed ? "fail" : warnings > 0 ? "warn" : "pass", detail: f.complete ? `${errors} errors, ${warnings} warnings` : `the check could not look at the whole plan (${errors} errors, ${warnings} warnings)` }];
  const byRule = new Map<string, number>();
  for (const x of f.findings) byRule.set(x.rule, (byRule.get(x.rule) ?? 0) + 1);
  for (const [rule, n] of [...byRule].sort((a, b) => b[1] - a[1]).slice(0, 4)) rows.push({ id: `check:${rule}`, label: rule, status: "warn", detail: `${n} ${n === 1 ? "finding" : "findings"}` });
  return rows;
}

/** Issues per review model family: the family name inside the model id, "other" for a model this page has no name for. */
function reviewersOf(issues: readonly RawIssueT[]): Record<string, number> {
  const n: Record<string, number> = {};
  for (const i of issues) {
    if (i.review_model === null) continue;
    const family = /opus|sonnet|haiku/i.exec(i.review_model)?.[0].toLowerCase() ?? "other";
    n[family] = (n[family] ?? 0) + 1;
  }
  return n;
}

export function buildHealth(issues: readonly RawIssueT[], counts: ReviewFileT["counts"], check: CheckFileT | "unreadable" | "other" | null): PlanHealthT {
  const sources: string[] = [];
  const by = counts?.by_type ?? {};
  const report = counts
    ? { issues: counts.issues, initiatives: by["Initiative"] ?? 0, epics: by["Epic"] ?? 0, tasks: (by["Task"] ?? 0) + (by["Bug"] ?? 0), owner: counts.owner_tasks ?? 0, blockers: counts.blocked_by_links ?? null, crossPlan: counts.cross_plan_links ?? null }
    : null;
  if (report) sources.push("converter report");
  const h = dataHealth(issues);
  const checks: HealthCheckT[] = [];
  if (check) {
    sources.push("check results");
    checks.push(...checkRows(check));
  }
  if (h.tasks > 0) {
    sources.push("quality checks over the issue text");
    for (const c of CHECKS) checks.push({ id: c.id, label: c.label, status: h[c.key] === 0 ? "pass" : "warn", detail: h[c.key] === 0 ? "none" : `${h[c.key].toLocaleString("en-US")} ${h[c.key] === 1 ? c.one : c.noun}` });
  }
  const reviewers = reviewersOf(issues);
  return { report, checks, sources, ...(Object.keys(reviewers).length > 0 ? { reviewers } : {}) };
}
