// Usage: bun scripts/schedule-fixture.ts <out file> [plan id]
// A stand-in schedule.json in the scheduler's shape, for tests and screenshots while the real one is not there.
// Each task starts the day after its latest blocker ends; lanes per account cap how many run at once.
// Its account fields include an e-mail address on purpose: the server must never pass one to the page.
import { loadConfig } from "../server/config";
import { ProposalFile, ReviewFile } from "../src/schema";

const out = process.argv[2];
if (!out) throw new Error("usage: bun scripts/schedule-fixture.ts <out file> [plan id]");
const config = await loadConfig(process.env["CONFIG"]);
const ds = config.datasets.find((d) => d.id === (process.argv[3] ?? config.datasets[0].id)) ?? config.datasets[0];
const issues = ReviewFile.parse(await Bun.file(ds.review).json()).issues;
const proposal = ProposalFile.parse(await Bun.file(ds.proposal).json());
const id = (i: { plan: string; key: string }): string => `${i.plan}/${i.key}`;
const byId = new Map(issues.map((i) => [id(i), i]));
const kids = new Map<string, string[]>();
for (const i of issues) if (i.parent) kids.set(`${i.plan}/${i.parent}`, [...(kids.get(`${i.plan}/${i.parent}`) ?? []), id(i)]);
const leaves = (x: string): string[] => (kids.get(x)?.flatMap(leaves) ?? [x]);
const relaxed = new Set(proposal.relaxed.groups.flatMap((g) => g.pairs.map((p) => `${p.from}|${p.to}`)));
const needs = (x: string): string[] => {
  const i = byId.get(x);
  if (!i) return [];
  return [...new Set([...i.blocked_by.map((b) => `${i.plan}/${b}`), ...i.cross_blocked_by].flatMap(leaves))].filter((b) => !relaxed.has(`${x}|${b}`));
};
const tasks = issues.filter((i) => i.type === "Task").map(id);
const accounts = [
  { label: "Team account A", email: "builder-a@example.com", runtime: "claude", lanes: 10, weeklyHeadroom: 0.8, resets: "Monday" },
  { label: "Team account B", email: "builder-b@example.com", runtime: "codex", lanes: 6, weeklyHeadroom: 0.6, resets: "Thursday" },
];
const today = new Date();
const day = (n: number): string => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const end = new Map<string, number>();
const plan: Record<string, { start: string; end: string; p90end: string; lane: number; account: string }> = {};
const busy = new Map<number, number>();
const lanes = accounts.reduce((a, x) => a + x.lanes, 0);
const walk = (x: string, seen = new Set<string>()): number => {
  const known = end.get(x);
  if (known !== undefined) return known;
  if (seen.has(x)) return 0;
  seen.add(x);
  let s = Math.max(0, ...needs(x).filter((b) => byId.get(b)?.type === "Task").map((b) => walk(b, seen) + 1));
  while ((busy.get(s) ?? 0) >= lanes) s++;
  const len = 1 + (x.length % 3);
  for (let d = s; d < s + len; d++) busy.set(d, (busy.get(d) ?? 0) + 1);
  const lane = (busy.get(s) ?? 1) - 1;
  const acc = lane < (accounts[0]?.lanes ?? 0) ? accounts[0] : accounts[1];
  plan[x] = { start: day(s), end: day(s + len - 1), p90end: day(s + Math.ceil(len * 1.6)), lane, account: acc?.email ?? "" };
  end.set(x, s + len - 1);
  return s + len - 1;
};
for (const t of tasks) walk(t);
const milestones = proposal.steps.flatMap((s) => {
  const ids = s.epics.flatMap((e) => e.taskIds ?? kids.get(e.id) ?? []);
  const m = (list: string[], release: string | null) => {
    const ends = list.flatMap((x) => (plan[x] ? [plan[x]] : []));
    if (ends.length === 0) return [];
    return [{ wave: s.phase, release, p50: ends.map((e) => e.end).sort().at(-1) ?? "", p90: ends.map((e) => e.p90end).sort().at(-1) ?? "" }];
  };
  return [...s.releases.flatMap((r) => m(r.taskIds, r.label)), ...m(ids, null)];
});
await Bun.write(out, JSON.stringify({ assumptions: { "hours per task": 4, contact: "ops@example.com", note: "Fixture: not a real estimate" }, accounts, tasks: plan, milestones }, null, 2) + "\n");
console.log(`${Object.keys(plan).length} tasks, ${milestones.length} milestones -> ${out}`);
