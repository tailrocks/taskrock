// The dependency math and the review model, on the real demo and taskrock data.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { Ctx } from "../src/ctx";
import { scheduleFacts } from "../src/facts";
import { planView } from "../src/gantt";
import { ReviewStore } from "../src/reviews";
import { loadDataset } from "../server/data";
import { isOwner, mapData, prepOf, type MapData } from "../src/mapdata";
import { buildModel } from "../src/model";
import { ContentFile, ProposalFile, ReviewFile, type Content, type PlanScheduleT, type Proposal, type RawIssueT } from "../src/schema";
import { groupIds, partIssueIds, partOwners, planLinks } from "../src/targets";
import { countIssues } from "../src/groups";
import { nextToReview, walkOf } from "../src/places";
import { findIssues } from "../src/search";
import { DATA } from "./fixture";

interface Plan {
  readonly D: MapData;
  readonly issues: readonly RawIssueT[];
  readonly proposal: Proposal;
  readonly content: Content;
}
async function plan(review: string, proposal: string, content: string | null): Promise<Plan> {
  const issues = ReviewFile.parse(await Bun.file(review).json()).issues;
  const p = ProposalFile.parse(await Bun.file(join(DATA, proposal)).json());
  const c = ContentFile.parse(content ? await Bun.file(join(DATA, content)).json() : {});
  const slim = issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "" }));
  const model = buildModel(slim);
  return { D: mapData({ model, proposal: p, content: c }), issues, proposal: p, content: c };
}
const ca = await plan(join(DATA, "review.next.json"), "proposal.json", "content/demo.json");
const tr = await plan(join(DATA, "taskrock-review.json"), "proposal-taskrock.json", null);

describe("steps (one source for every page)", () => {
  const S = ca.D.steps;
  test("demo: 49 steps, at most 83 tasks at once (step 1), 49 on the longest path, 10 for the owner", () => {
    expect(S.count).toBe(49);
    expect(Math.max(...S.width)).toBe(83);
    expect(S.width.indexOf(83) + 1).toBe(1);
    expect(S.chain.length).toBe(49);
    expect(S.tasks.filter((t) => t.agent === "Owner").length).toBe(10);
  });
  test("every link points backwards: a task's step is one more than its latest blocker's", () => {
    for (const t of S.tasks) {
      const need = ca.D.needs(t).map((b) => S.of.get(b.id) ?? 0);
      expect(S.of.get(t.id)).toBe(need.length === 0 ? 1 : Math.max(...need) + 1);
    }
  });
  test("the longest path is a chain of real links, one step apart", () => {
    S.chain.forEach((t, i) => {
      expect(S.of.get(t.id)).toBe(i + 1);
      const prev = S.chain[i - 1];
      if (prev) expect(ca.D.needs(t)).toContain(prev);
    });
  });
  test("a parent's span covers exactly its tasks' steps", () => {
    const epic = ca.D.waves[1]?.slices[0]?.epic;
    if (!epic) throw new Error("no epic");
    const kids = epic.children.map((c) => S.of.get(c.id) ?? 0);
    expect(ca.D.span(epic)).toEqual([Math.min(...kids), Math.max(...kids)]);
  });
});

describe("waves and task groups", () => {
  test("every task sits in exactly one wave; the waves hold 730 tasks", () => {
    const seen = new Map<string, number>();
    for (const w of ca.D.waves) for (const t of w.tasks) seen.set(t.id, (seen.get(t.id) ?? 0) + 1);
    expect(seen.size).toBe(730);
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
  });
  test("an epic in several waves is a task group in each, and no task is in two parts", () => {
    const spans = new Map<string, number>();
    for (const w of ca.D.waves) for (const s of w.slices) spans.set(s.id, (spans.get(s.id) ?? 0) + 1);
    expect([...spans.values()].filter((n) => n > 1).length).toBe(38);
    expect([...ca.D.groupIssues.keys()].filter((id) => id.startsWith("group/")).length).toBe(164);
    for (const w of ca.D.waves) {
      const mine = new Set(w.tasks.map((t) => t.id));
      for (const other of ca.D.waves) if (other !== w) for (const t of other.tasks) expect(mine.has(t.id)).toBe(false);
    }
  });
  test("a part holds every issue above and in it, and the parts together hold every issue of the plan", () => {
    for (const p of [ca, tr]) {
      const held = new Set(p.D.waves.flatMap((w) => w.issueIds));
      expect(held.size).toBe(p.issues.length);
      expect(p.D.allIssueIds.length).toBe(p.issues.length);
      for (const w of p.D.waves) for (const t of w.tasks) expect(w.issueIds.includes(t.id)).toBe(true);
    }
  });
  test("the client's part contents are exactly what the server computes, and its group ids are exactly the ones asks may use", () => {
    for (const p of [ca, tr]) {
      const owners = partOwners(p.proposal.steps, planLinks(p.issues));
      for (const [i, w] of p.D.waves.entries()) {
        const step = p.proposal.steps[i];
        if (!step) throw new Error("no step");
        expect(new Set(w.issueIds)).toEqual(new Set(partIssueIds(step, owners)));
      }
      expect(new Set(p.D.groupIssues.keys())).toEqual(new Set(groupIds(p.proposal)));
    }
  });
  test("parts never overlap: each issue is in exactly one part, so the parts' issue counts add up to the plan's", () => {
    for (const p of [ca, tr]) {
      const sizes = p.D.waves.map((w) => w.issueIds.length);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(p.issues.length);
      const seen = new Map<string, string>();
      for (const w of p.D.waves) for (const id of w.issueIds) {
        expect([id, seen.get(id)]).toEqual([id, undefined]);
        seen.set(id, w.id);
      }
    }
  });
  test("approving one part changes only that part's counts, and the parts' approved counts add up to the total", () => {
    for (const p of [ca, tr]) {
      for (const target of p.D.waves) {
        const done = new Set(target.issueIds);
        const marks = (id: string) => (done.has(id) ? { status: "approved" as const, outdated: false } : null);
        for (const w of p.D.waves) {
          const c = countIssues(w.issueIds, marks);
          expect([target.id, w.id, c.approved]).toEqual([target.id, w.id, w === target ? w.issueIds.length : 0]);
        }
        expect(countIssues(p.D.allIssueIds, marks).approved).toBe(target.issueIds.length);
      }
    }
  });
  test("a task group holds its epic only in the part that holds the epic", () => {
    for (const p of [ca, tr]) {
      const holders = new Map<string, number>();
      for (const w of p.D.waves) for (const s of w.slices) if (s.issueIds.includes(s.epic.id)) holders.set(s.epic.id, (holders.get(s.epic.id) ?? 0) + 1);
      for (const n of holders.values()) expect(n).toBe(1);
    }
  });
  test("Kubernetes: its early work is preparation, and the move itself starts after Alpha, the AI agent and Investigations", () => {
    const w5 = ca.D.waves.find((w) => w.id === "W5");
    if (!w5) throw new Error("no W5");
    const prep = prepOf(ca.D, w5, ["W1", "W2", "W3"]);
    expect(prep).not.toBeNull();
    expect(prep?.prep).toBeGreaterThan(0);
    expect(prep?.start).toBeGreaterThan(1);
    expect(prep?.after.map((w) => w.id)).toEqual(["W1", "W2", "W3"]);
  });
  test("taskrock: four milestones, steps over its own tasks", () => {
    expect(tr.D.waves.map((w) => w.id)).toEqual(["v0.5.3", "v0.6.0", "v0.7.0", "v0.8.0"]);
    expect(tr.D.steps.tasks.length).toBe(75);
  });
});

describe("the list an issue page walks", () => {
  const some = (ids: string[]): Parameters<typeof nextToReview>[0] => ids.map((id) => ({ id }) as Parameters<typeof nextToReview>[0][number]);
  const lookup = (m: Record<string, { status: "approved" | "change" | "question"; outdated: boolean }>) => (id: string) => m[id] ?? null;
  test("n skips every issue that has a verdict at its current text, wraps once, and ends with null", () => {
    const list = some(["a", "b", "c", "d", "e"]);
    const marks = lookup({ a: { status: "approved", outdated: false }, b: { status: "approved", outdated: false }, c: { status: "change", outdated: false }, d: { status: "question", outdated: true } });
    expect(nextToReview(list, 0, marks)?.id).toBe("d");
    expect(nextToReview(list, 3, marks)?.id).toBe("e");
    expect(nextToReview(list, 4, marks)?.id).toBe("d");
    expect(nextToReview(list, -1, marks)?.id).toBe("d");
    expect(nextToReview(some(["a", "b"]), 0, lookup({ a: { status: "approved", outdated: false }, b: { status: "approved", outdated: false } }))).toBeNull();
    expect(nextToReview(some(["a"]), 0, lookup({}))).toBeNull();
  });
  test("a task group's list holds its issues in plan order; a list the issue is not in is its milestone", async () => {
    const model = buildModel(ca.issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "" })));
    const ctx = { model, proposal: ca.proposal, content: ca.content, dataset: { id: "t", name: "t" } } as unknown as Parameters<typeof walkOf>[0];
    const slice = mapData(ctx).waves[0]?.slices[0];
    if (!slice) throw new Error("no task group");
    const first = model.byId.get(slice.issueIds[0] ?? "");
    if (!first) throw new Error("no issue");
    const inGroup = walkOf(ctx, first, new URLSearchParams({ in: `g:${slice.reviewId}` }));
    expect(inGroup.issues.map((i) => i.id)).toEqual([...slice.issueIds]);
    expect(inGroup.param).toBe(`g:${slice.reviewId}`);
    const elsewhere = [...model.byId.values()].find((i) => !slice.issueIds.includes(i.id));
    if (!elsewhere) throw new Error("no other issue");
    const fallback = walkOf(ctx, elsewhere, new URLSearchParams({ in: `g:${slice.reviewId}` }));
    expect(fallback.param).toBeNull();
    expect(fallback.issues).toBe(model.milestoneOf(elsewhere).issues);
  });
});

describe("finding issues by words", () => {
  const model = buildModel(ca.issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "" })));
  test("every word has to match; the key and the title both count; one character finds nothing; the list is cut to the limit with the full count", () => {
    expect(findIssues(model.issues, "Ory pin", 5).hits.map((i) => i.key)).toContain("F0-4");
    expect(findIssues(model.issues, "pin ory", 5).total).toBe(findIssues(model.issues, "ory pin", 5).total);
    expect(findIssues(model.issues, "F0.4", 50).hits.map((i) => i.key)).toContain("F0-4");
    expect(findIssues(model.issues, "f0-4", 50).hits.map((i) => i.key)).toContain("F0-4");
    expect(findIssues(model.issues, "x", 5)).toEqual({ hits: [], total: 0 });
    expect(findIssues(model.issues, "   ", 5)).toEqual({ hits: [], total: 0 });
    const some = findIssues(model.issues, "plan", 3);
    expect([some.hits.length, some.total > 3]).toEqual([3, true]);
    expect(findIssues(model.issues, "zzzz no such words", 5).total).toBe(0);
  });
});

// R5-29: the chart's key in Simple is three swatches, not a sentence about statistics; the "9 in 10" explanation is Advanced detail.
describe("the plan chart's key", () => {
  let mode: "simple" | "advanced" = "simple";
  beforeEach(() => {
    mode = "simple";
    // What the markup builders read: the mode on <html>, and a store for nothing.
    Reflect.set(globalThis, "document", { documentElement: { dataset: { get mode() { return mode; } } }, querySelector: () => null, getElementById: () => null, querySelectorAll: () => [] });
    Reflect.set(globalThis, "localStorage", { getItem: () => null, setItem: () => undefined });
    Reflect.set(globalThis, "matchMedia", () => ({ matches: false }));
    Reflect.set(globalThis, "CSS", { escape: (s: string) => s });
  });
  afterEach(() => {
    for (const k of ["document", "localStorage", "matchMedia", "CSS"]) Reflect.deleteProperty(globalThis, k);
  });
  async function ctxOf(): Promise<Ctx> {
    const loaded = await loadDataset({ id: "plan-key", name: "plan-key", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(DATA, "schedule.json"), reviews: join(DATA, "none.json"), waves: null, plan: null, check: null, applied: null });
    const payload: { schedule: PlanScheduleT; health: Ctx["health"] } = JSON.parse(new TextDecoder().decode(loaded.plan.body));
    const base = { model: buildModel(ca.issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "sha256:x" }))), proposal: ca.proposal, content: ca.content, dataset: { id: "demo", name: "demo" } };
    const D = mapData(base);
    const facts = scheduleFacts({ schedule: payload.schedule, parts: D.waves.map((w) => ({ id: w.id, releases: w.releases.map((r) => r.label), taskIds: w.tasks.map((t) => t.id), ownerTaskIds: w.tasks.filter(isOwner).map((t) => t.id) })), cutIds: new Set(ca.proposal.cuts.map((c) => c.id)), planTaskIds: new Set(D.steps.tasks.map((t) => t.id)), now: new Date(2026, 11, 8), scenario: "Baseline" });
    const reviews = new ReviewStore("plan-key", { fetch: async () => Response.json({ marks: {}, asks: {} }), hashOf: () => "sha256:x" });
    await reviews.init();
    return { ...base, reviews, schedule: payload.schedule, facts, applied: { kind: "none" }, health: payload.health, generated: "2026-12-08T00:00:00.000Z", unassigned: [] };
  }
  const text = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  test("Simple says nothing about 9 in 10 anywhere on the chart, and its key has three swatches: full speed, 0.5 day per task, yours", async () => {
    const view = planView(await ctxOf(), new URLSearchParams());
    expect(view.body.value).not.toContain("9 in 10");
    const key = /<ul class="gt-paces"[^>]*>([\s\S]*?)<\/ul>/.exec(view.body.value)?.[1] ?? "";
    const items = key.split("<li").slice(1);
    expect(items.length).toBe(3);
    expect(items.every((li) => li.includes("-key"))).toBe(true);
    expect(items.map((li) => text(li))).toEqual([expect.stringContaining("full speed"), expect.stringContaining("0.5 day per task"), expect.stringContaining("Yours")]);
  });
  test("a row's number says what it counts: all tasks, including yours and unscheduled, in Simple and in Advanced", async () => {
    for (const m of ["simple", "advanced"] as const) {
      mode = m;
      expect(text(planView(await ctxOf(), new URLSearchParams()).body.value)).toContain("counts all tasks, including yours and unscheduled");
    }
  });
  test("Advanced keeps the explanation: a bar runs until 9 in 10 of its tasks are done, the thin line to the date 9 in 10 estimates beat", async () => {
    mode = "advanced";
    const t = text(planView(await ctxOf(), new URLSearchParams()).body.value);
    expect(t).toContain("A bar runs until 9 in 10 of its tasks are done");
    expect(t).toContain("the date 9 in 10 estimates beat");
  });
});
