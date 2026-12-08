// The plan chart's model without a page: the address, the rows, the marks a selection puts on them and the axis, on the real demo plan.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { scheduleFacts } from "../src/facts";
import { isOwner, mapData } from "../src/mapdata";
import { buildModel, type Issue } from "../src/model";
import { planHrefIn } from "../src/plan-events";
import { hrefOf, holderOf, layoutOf, marksFor, neighboursOf, optsOf, rowName, same, sectionOpen, sections, timelineOf, toggled, type Layout, type Naming, type Row, type Section } from "../src/plan-model";
import { ContentFile, ProposalFile, ReviewFile, type PlanScheduleT } from "../src/schema";
import { parseHash } from "../src/router";
import { loadDataset } from "../server/data";
import { DATA } from "./fixture";

const issues = ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json()).issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "" }));
const base = { model: buildModel(issues), proposal: ProposalFile.parse(await Bun.file(join(DATA, "proposal.json")).json()), content: ContentFile.parse(await Bun.file(join(DATA, "content/demo.json")).json()) };
const D = mapData(base);
/** The part's id stands for its name, so these tests do not need the story's words. */
const names: Naming = { nameOf: (w) => `Part ${w.id}`, areas: {} };
const params = (href: string): URLSearchParams => {
  const r = parseHash(href);
  if (r.kind !== "plan") throw new Error(href);
  return r.params;
};
const secsOf = (by: "part" | "wave" | "repo"): ReturnType<typeof sections> => sections(D, names, by);

describe("the address", () => {
  test("an address reads back as the options that wrote it", () => {
    const o = optsOf(params(hrefs({ by: "repo", shut: "s:W1,s:W2", open: "e:W1:x", sel: "s:W3", path: "1", x: "steps", cal: "1" })), true);
    expect([o.by, [...o.shut], [...o.open], o.sel, o.path, o.x, o.cal]).toEqual(["repo", ["s:W1", "s:W2"], ["e:W1:x"], "s:W3", true, "steps", true]);
    expect(optsOf(params(hrefOf(o)), true)).toEqual(o);
  });
  test("Simple has one grouping and no hidden sections, whatever the address says", () => {
    const o = optsOf(params(hrefs({ by: "repo", shut: "s:W1" })), false);
    expect([o.by, o.shut.size]).toEqual(["part", 0]);
  });
  test("a default option leaves the address, and toggled adds then removes", () => {
    expect(hrefOf(optsOf(new URLSearchParams(), true))).toBe("#/plan");
    const a = toggled(new Set(["x"]), "y");
    expect([...a]).toEqual(["x", "y"]);
    expect([...toggled(a, "x")]).toEqual(["y"]);
    const o = optsOf(new URLSearchParams(), true);
    expect(same(o, { ...o, path: false })).toBe(true);
    expect(same(o, { ...o, cal: true })).toBe(false);
    expect(same(o, { ...o, open: new Set(["e:1"]) })).toBe(false);
  });
});
function hrefs(p: Record<string, string>): string {
  return `#/plan?${new URLSearchParams(p).toString()}`;
}

describe("the rows", () => {
  test("every grouping holds every task of the plan once", () => {
    for (const by of ["part", "wave", "repo"] as const) {
      const ids = secsOf(by).flatMap((s) => s.tasks.map((t) => t.id));
      expect([by, ids.length, new Set(ids).size]).toEqual([by, D.steps.tasks.length, D.steps.tasks.length]);
    }
  });
  test("the sections are built once per plan and grouping, and a part takes its name from the story", () => {
    expect(secsOf("wave")).toBe(secsOf("wave"));
    expect(secsOf("part").map((s) => s.label)).toEqual(D.waves.map((w) => `Part ${w.id}`));
    expect(secsOf("repo").every((s) => s.id.startsWith("r:") && s.wave === null)).toBe(true);
  });
  test("Advanced draws every section, and a group opens into one row per task", () => {
    const secs = secsOf("wave");
    const closed = layoutOf(D, secs, optsOf(new URLSearchParams(), true), true);
    expect(closed.rows.filter((r) => r.level === 0).length).toBe(secs.length);
    expect(closed.rows.some((r) => r.level === 2)).toBe(false);
    const group = secs.flatMap((s) => s.groups).find((g) => g.expandable);
    if (!group) throw new Error("no group");
    const opened = layoutOf(D, secs, optsOf(params(hrefs({ open: group.id })), true), true);
    expect(opened.rows.filter((r) => r.level === 2).map((r) => r.tasks.length)).toEqual(group.tasks.map(() => 1));
    expect(opened.rows.length).toBe(closed.rows.length + group.tasks.length);
  });
  test("a section that is shut draws its own row only", () => {
    const secs = secsOf("wave");
    const first = secs[0];
    if (!first) throw new Error("no section");
    const lay = layoutOf(D, secs, optsOf(params(hrefs({ shut: first.id })), true), true);
    expect(lay.rows.some((r) => r.level > 0 && r.section === first)).toBe(false);
    expect(sectionOpen(first, optsOf(params(hrefs({ shut: first.id })), true), true, null)).toBe(false);
  });
  test("Simple shows a part as one row until it is opened or holds the selection", () => {
    const secs = secsOf("part");
    const many = secs.find((s) => s.groups.length > 0);
    if (!many) throw new Error("no part with areas");
    const shut = layoutOf(D, secs, optsOf(new URLSearchParams(), false), false);
    expect(shut.rows.length).toBe(secs.length);
    const picked = layoutOf(D, secs, optsOf(params(hrefs({ sel: many.groups[0]?.id ?? "" })), false), false);
    expect(picked.holder).toBe(many);
    expect(picked.rows.length).toBe(secs.length + many.groups.length);
    expect(holderOf(secs, "nothing")).toBeNull();
    expect(holderOf(secs, null)).toBeNull();
    const task = many.tasks[0];
    expect(holderOf(secs, `t:${task?.id}`)).toBe(many);
  });
  test("a task row is named after its section, a section by itself", () => {
    const secs = secsOf("wave");
    const lay = layoutOf(D, secs, optsOf(new URLSearchParams(), true), true);
    const sec = lay.rows.find((r) => r.level === 0);
    const grp = lay.rows.find((r) => r.level === 1);
    if (!sec || !grp) throw new Error("no rows");
    expect(rowName(sec)).toBe(sec.label);
    expect(rowName(grp)).toBe(`${grp.section.short}: ${grp.label}`);
  });
});

describe("a selection", () => {
  const secs = secsOf("wave");
  const lay = layoutOf(D, secs, optsOf(new URLSearchParams(), true), true);
  const group = lay.rows.find((r) => r.level === 1 && D.needs(r.tasks[0] as never).length > 0);
  test("without one nothing is marked", () => {
    const M = marksFor(D, lay, null);
    expect([M.sel, M.marks.size, M.up, M.down]).toEqual([null, 0, null, null]);
    expect(neighboursOf(lay, M)).toBeNull();
    expect(marksFor(D, lay, "no such row").sel).toBeNull();
  });
  test("it marks itself, what it waits for and what it unlocks, and its own section", () => {
    if (!group) throw new Error("no row with needs");
    const M = marksFor(D, lay, group.id);
    expect(M.sel).toBe(group);
    expect(M.marks.get(group.id)).toBe("sel");
    expect(M.marks.get(group.section.id)).toBe("in");
    const marks = new Set(M.marks.values());
    expect(marks.has("up1") || marks.has("both")).toBe(true);
    const near = neighboursOf(lay, M);
    expect(near?.upD.length).toBeGreaterThan(0);
    expect(near?.upD.includes(group)).toBe(false);
    for (const r of near?.upD ?? []) expect(M.marks.get(r.id)).toMatch(/^(up1|both)$/);
  });
});

// A small graph with one row of every mark, so each mark is pinned by an exact set: the real plan cannot say which row is meant to be "both".
//   U -> A -> S1 <- X <- S2 -> B -> V     S1 also needs S2; N is unrelated; the selected row holds S1 and S2, the row In holds S1 alone.
describe("the marks of a selection, exactly", () => {
  const edges: Readonly<Record<string, readonly string[]>> = { S1: ["A", "X", "S2"], S2: [], A: ["U"], U: [], X: ["S2"], B: ["S2"], V: ["B"], N: [] };
  const small = buildModel(Object.entries(edges).map(([key, blocked_by]) => ({
    key, plan: "p", type: "Task" as const, title: key, parent: null, blocked_by: [...blocked_by], cross_blocked_by: [], repo: "o/r", milestone: "m",
    agent: null, model: null, effort: null, review_agent: null, review_model: null, review_effort: null, stage2: false, hash: "",
  })));
  const task = (k: string) => {
    const t = small.byId.get(`p/${k}`);
    if (!t) throw new Error(k);
    return t;
  };
  const section: Section = { id: "s:x", label: "X", short: "X", hue: null, tasks: [], groups: [], wave: null };
  const row = (id: string, level: 0 | 1 | 2, keys: readonly string[]): Row => ({ id, level, label: id, sub: "", tasks: keys.map(task), hue: null, section, group: null });
  const rows = [row("sel", 1, ["S1", "S2"]), row("In", 2, ["S1"]), ...["A", "U", "X", "B", "V", "N"].map((k) => row(k, 1, [k]))];
  const owner = new Map<string, Row>();
  for (const r of rows) for (const t of r.tasks) if ((owner.get(t.id)?.level ?? -1) < r.level) owner.set(t.id, r);
  const lay: Layout = { rows, owner, byId: new Map(rows.map((r) => [r.id, r])), holder: null };
  const stub = { needs: (t: Issue) => t.blockedBy, unlocks: (t: Issue) => t.blocking };
  const ids = (set: ReadonlySet<string> | undefined): string[] => [...(set ?? [])].map((i) => i.replace("p/", "")).sort();
  const M = marksFor(stub, lay, "sel");
  test("every row carries exactly its own mark, a row that waits for the selection and is waited for by it is both, and a row with no link carries none", () => {
    expect([...M.marks].sort(([a], [b]) => (a < b ? -1 : 1))).toEqual([["A", "up1"], ["B", "down1"], ["In", "in"], ["U", "up"], ["V", "down"], ["X", "both"], ["sel", "sel"]]);
  });
  test("the first hop is only what lies outside the selection: a task inside it is never a direct neighbour", () => {
    expect([ids(M.up?.direct), ids(M.up?.all)]).toEqual([["A", "X"], ["A", "U", "X"]]);
    expect([ids(M.down?.direct), ids(M.down?.all)]).toEqual([["B", "X"], ["B", "V", "X"]]);
  });
  test("the panel's rows are the direct neighbours outside the selection, and the farther rows are counted", () => {
    const near = neighboursOf(lay, M);
    expect([near?.upD.map((r) => r.id).sort(), near?.downD.map((r) => r.id).sort(), near?.upFar, near?.downFar]).toEqual([["A", "X"], ["B", "X"], 1, 1]);
  });
});

describe("the axis", () => {
  test("by steps a task sits in one column, and a span reads as steps", () => {
    const tl = timelineOf({ facts: null, schedule: null }, D.steps, optsOf(new URLSearchParams(), false), false);
    expect([tl.dated, tl.count, tl.lines.length]).toEqual([false, D.steps.count, 1]);
    const t = D.steps.tasks[0];
    if (!t) throw new Error("no task");
    const step = D.steps.of.get(t.id) ?? 1;
    expect(tl.span([t])).toEqual([step, step]);
    expect(tl.rangeText(tl.span([t]))).toBe(`Step ${step}`);
    expect(tl.rangeText([Infinity, 0])).toBe("No step");
    expect(tl.nine(3)).toBe("");
    expect(tl.estimateLine([t])).toContain("Steps: estimate Step");
  });
  test("on the calendar a bar has an estimate per pace, a P90 tail and a day for 31 December", async () => {
    const loaded = await loadDataset({ id: "plan-model", name: "plan-model", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(DATA, "schedule.json"), reviews: join(DATA, "none.json"), waves: null, plan: null, check: null, applied: null });
    const schedule = (JSON.parse(new TextDecoder().decode(loaded.plan.body)) as { schedule: PlanScheduleT }).schedule;
    const facts = scheduleFacts({ schedule, parts: D.waves.map((w) => ({ id: w.id, releases: w.releases.map((r) => r.label), taskIds: w.tasks.map((t) => t.id), ownerTaskIds: w.tasks.filter(isOwner).map((t) => t.id) })), cutIds: new Set(base.proposal.cuts.map((c) => c.id)), planTaskIds: new Set(D.steps.tasks.map((t) => t.id)), now: new Date(2026, 11, 8), scenario: "Baseline" });
    const o = optsOf(new URLSearchParams(), true);
    const tl = timelineOf({ facts, schedule }, D.steps, o, true);
    expect([tl.dated, tl.lines.length]).toEqual([true, schedule.paces.length]);
    expect(tl.count).toBeGreaterThanOrEqual(tl.yeIdx + 7);
    const ts = D.steps.tasks.slice(0, 20);
    const [a, b] = tl.span(ts);
    expect(a).toBeLessThanOrEqual(b);
    expect(tl.tail(ts)).toBeGreaterThanOrEqual(b);
    expect(tl.nine(b)).toMatch(/^, 9 in 10 by /);
    expect(tl.estimateLine(ts).split("; ").length).toBe(schedule.paces.length);
    expect(tl.rangeText([a, b])).toMatch(/ to |^[A-Z][a-z]{2} \d+$/);
  });
});

describe("crossing between detail levels (plan-events.ts builds the address)", () => {
  test("a selection moves to the row that holds it in the new mode", () => {
    const secs = secsOf("wave");
    const group = secs.flatMap((s) => s.groups)[0];
    if (!group) throw new Error("no group");
    const toSimple = params(planHrefIn(D, names, base.model.byId, params(hrefs({ sel: group.id })), "advanced", "simple"));
    expect(toSimple.get("sel")?.startsWith("a:")).toBe(true);
    const back = params(planHrefIn(D, names, base.model.byId, params(hrefs({ sel: "s:W2" })), "simple", "advanced"));
    expect(back.get("sel")).toBe("s:W2");
  });
});
