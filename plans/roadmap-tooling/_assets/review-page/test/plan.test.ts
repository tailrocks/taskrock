// The dependency math and the review model, on the real ChainArgos and taskrock data.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { mapData, prepOf, type MapData } from "../src/mapdata";
import { buildModel } from "../src/model";
import { ContentFile, ProposalFile, ReviewFile, type Content, type Proposal, type RawIssueT } from "../src/schema";
import { reviewTargets } from "../src/targets";
import { ROOT } from "./fixture";

interface Plan {
  readonly D: MapData;
  readonly issues: readonly RawIssueT[];
  readonly proposal: Proposal;
  readonly content: Content;
}
async function plan(review: string, proposal: string, content: string | null): Promise<Plan> {
  const issues = ReviewFile.parse(await Bun.file(review).json()).issues;
  const p = ProposalFile.parse(await Bun.file(join(ROOT, proposal)).json());
  const c = ContentFile.parse(content ? await Bun.file(join(ROOT, content)).json() : {});
  const slim = issues.map(({ sections: _s, ...r }) => ({ ...r, summary: "", stage2: false }));
  const model = buildModel(slim, c.projects);
  return { D: mapData({ model, proposal: p, content: c }), issues, proposal: p, content: c };
}
const ca = await plan(join(ROOT, "review.next.json"), "proposal.json", "content/chainargos.json");
const tr = await plan(join(ROOT, "../taskrock-proposal/review.json"), "proposal-taskrock.json", null);

describe("steps (one source for every page)", () => {
  const S = ca.D.steps;
  test("ChainArgos: 46 steps, at most 128 tasks at once (step 1), 46 on the longest path, 64 for the owner", () => {
    expect(S.count).toBe(46);
    expect(Math.max(...S.width)).toBe(128);
    expect(S.width.indexOf(128) + 1).toBe(1);
    expect(S.chain.length).toBe(46);
    expect(S.tasks.filter((t) => t.agent === "Owner").length).toBe(64);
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
  test("every task sits in exactly one wave; the waves hold 888 tasks", () => {
    const seen = new Map<string, number>();
    for (const w of ca.D.waves) for (const t of w.tasks) seen.set(t.id, (seen.get(t.id) ?? 0) + 1);
    expect(seen.size).toBe(888);
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
  });
  test("an epic in several waves is a task group in each: approving one wave marks nothing in another", () => {
    const spans = new Map<string, number>();
    for (const w of ca.D.waves) for (const s of w.slices) spans.set(s.id, (spans.get(s.id) ?? 0) + 1);
    expect([...spans.values()].filter((n) => n > 1).length).toBe(42);
    expect(ca.D.sliceIds.length).toBe(170);
    for (const w of ca.D.waves) {
      const mine = new Set(w.reviewIds);
      for (const other of ca.D.waves) if (other !== w) for (const id of other.reviewIds) expect(mine.has(id)).toBe(false);
    }
  });
  test("the client's review ids are exactly the server's review targets", () => {
    for (const p of [ca, tr]) {
      const targets = reviewTargets(p.issues, p.proposal, p.content);
      for (const w of p.D.waves) for (const id of w.reviewIds) expect(targets.has(id)).toBe(true);
    }
  });
  test("Kubernetes: its early work is preparation, and the move itself starts after Atlas, the AI agent and Investigations", () => {
    const w5 = ca.D.waves.find((w) => w.id === "W5");
    if (!w5) throw new Error("no W5");
    const prep = prepOf(ca.D, w5, ["W1", "W2", "W3"]);
    expect(prep).not.toBeNull();
    expect(prep?.prep).toBeGreaterThan(0);
    expect(prep?.start).toBeGreaterThan(1);
    expect(prep?.after.map((w) => w.id)).toEqual(["W1", "W2", "W3"]);
  });
  test("taskrock: three milestones, steps over its own tasks", () => {
    expect(tr.D.waves.map((w) => w.id)).toEqual(["v0.5.3", "v0.6.0", "v0.7.0"]);
    expect(tr.D.steps.tasks.length).toBe(54);
  });
});
