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
// Two paces, as the scheduler writes them: the accepted pace is the same plan stretched to twice the days.
const stretch = (day0: string, stretchBy: number): string => {
  const first = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const d = new Date(`${day0}T00:00:00`);
  const n = Math.round((d.getTime() - first.getTime()) / 86_400_000);
  return day(n * stretchBy);
};
const stretched = <T extends { start: string; end: string; p90end: string }>(t: Record<string, T>): Record<string, { start: string; end: string; p90end: string }> =>
  Object.fromEntries(Object.entries(t).map(([k, v]) => [k, { start: stretch(v.start, 2), end: stretch(v.end, 2), p90end: stretch(v.p90end, 2) }]));
const paceMilestones = (by: number): typeof milestones => milestones.map((m) => ({ ...m, p50: stretch(m.p50, by), p90: stretch(m.p90, by) }));
const finishOf = (by: number): { p50: string; p90: string } => ({ p50: stretch(milestones.map((m) => m.p50).sort().at(-1) ?? day(0), by), p90: stretch(milestones.map((m) => m.p90).sort().at(-1) ?? day(0), by) });
const paces = {
  agent: { label: "Agent pace", tasks: plan, milestones, doneBy1231: { p10: 0, p50: Object.values(plan).filter((t) => t.end <= `${today.getFullYear()}-12-31`).length, p90: 0, of: tasks.length }, finishAll: finishOf(1) },
  accepted: { label: "Accepted pace", tasks: stretched(plan), milestones: paceMilestones(2), doneBy1231: { p10: 0, p50: Object.values(stretched(plan)).filter((t) => t.end <= `${today.getFullYear()}-12-31`).length, p90: 0, of: tasks.length }, finishAll: finishOf(2) },
};
// `notes` are the plain sentences the page shows under the estimate; `generated` is when it was made (the calendar starts there).
await Bun.write(out, JSON.stringify({ generated: new Date().toISOString(), assumptions: { "hours per task": 4, contact: "ops@example.com" }, notes: ["Fixture: not a real estimate.", "Each task takes one to three days."], accounts, tasks: plan, milestones, legacyFieldsPace: "agent", paces, range: { note: "Fixture: neither pace is measured." } }, null, 2) + "\n");
console.log(`${Object.keys(plan).length} tasks, ${milestones.length} milestones -> ${out}`);
