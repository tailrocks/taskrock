import { describe, expect, test } from "bun:test";
import { askedIssues, countIssues, groupState, partsApproved, withAsks, type Mark } from "../src/groups";
import type { AskStatus } from "../src/schema";

const ids = ["a", "b", "c", "d"];
const marks = (m: Record<string, Mark>) => (id: string): Mark | undefined => m[id];
const ok: Mark = { status: "approved", outdated: false };
const asks = (a: Record<string, AskStatus> = {}) => (g: string): AskStatus | undefined => a[g];
const all = Object.fromEntries(ids.map((i) => [i, ok]));

describe("counts", () => {
  test("every issue is in exactly one of approved, stale, change, question, unmarked", () => {
    const c = countIssues(ids, marks({ a: ok, b: { status: "approved", outdated: true }, c: { status: "change", outdated: false } }));
    expect(c).toEqual({ total: 4, approved: 1, stale: 1, change: 1, question: 0, unmarked: 1 });
    expect(c.approved + c.stale + c.change + c.question + c.unmarked).toBe(c.total);
  });
  test("a verdict that is out of date counts as out of date, whatever it said", () => {
    expect(countIssues(["a", "b"], marks({ a: { status: "question", outdated: true }, b: { status: "change", outdated: true } }))).toMatchObject({ stale: 2, question: 0, change: 0 });
  });
  test("an empty group has nothing in it", () => {
    expect(countIssues([], marks({}))).toEqual({ total: 0, approved: 0, stale: 0, change: 0, question: 0, unmarked: 0 });
  });
  test("marks on ids outside the group, orphans included, count for nothing", () => {
    expect(countIssues(["a"], marks({ a: ok, gone: { status: "change", outdated: false } })).change).toBe(0);
  });
});

describe("the one verdict of a group", () => {
  test("all approved is approved; none marked is none; some approved is partial", () => {
    expect(groupState(ids, marks(all), asks(), "g").verdict).toBe("approved");
    expect(groupState(ids, marks({}), asks(), "g").verdict).toBe("none");
    expect(groupState(ids, marks({ a: ok }), asks(), "g").verdict).toBe("partial");
  });
  test("one stale issue makes the group out of date, even when every other issue is approved", () => {
    const s = groupState(ids, marks({ ...all, d: { status: "approved", outdated: true } }), asks(), "g");
    expect(s.verdict).toBe("stale");
    expect(s.counts.stale).toBe(1);
  });
  test("an open ask beats approved: every issue approved and a question open reads as a question", () => {
    expect(groupState(ids, marks(all), asks({ g: "question" }), "g")).toMatchObject({ verdict: "question", ask: "question" });
    expect(groupState(ids, marks(all), asks({ g: "change" }), "g").verdict).toBe("change");
  });
  test("an ask beats stale; a question beats a change; an ask on another group is nobody's business", () => {
    expect(groupState(ids, marks({ ...all, a: { status: "approved", outdated: true } }), asks({ g: "change" }), "g").verdict).toBe("change");
    expect(groupState(ids, marks({ a: { status: "change", outdated: false } }), asks({ g: "question" }), "g").verdict).toBe("question");
    expect(groupState(ids, marks(all), asks({ other: "question" }), "g").verdict).toBe("approved");
  });
  test("an issue marked for a change or a question is an open ask too", () => {
    expect(groupState(ids, marks({ ...all, b: { status: "change", outdated: false } }), asks(), "g").verdict).toBe("change");
    expect(groupState(ids, marks({ ...all, b: { status: "question", outdated: false } }), asks(), "g").verdict).toBe("question");
  });
  test("an empty group is never approved", () => {
    expect(groupState([], marks({}), asks(), "g").verdict).toBe("none");
  });
});

describe("progress", () => {
  test("parts approved counts parts with every issue approved and no ask open", () => {
    const parts = [{ id: "p1", issueIds: ["a", "b"] }, { id: "p2", issueIds: ["c", "d"] }, { id: "p3", issueIds: ["e"] }];
    expect(partsApproved(parts, marks({ a: ok, b: ok, c: ok, d: ok }), asks({ p2: "question" }))).toEqual({ approved: 1, total: 3 });
    expect(partsApproved(parts, marks({ a: ok, b: ok, c: ok, d: ok, e: ok }), asks())).toEqual({ approved: 3, total: 3 });
  });
});

describe("a milestone counts what the ring counts", () => {
  test("milestoneStats keeps the stale count: an approval that went out of date is neither approved nor unmarked", async () => {
    const { milestoneStats } = await import("../src/issues");
    const lookup = marks({ a: ok, b: { status: "approved", outdated: true }, c: { status: "question", outdated: false } });
    const ctx = { reviews: { markLookup: lookup } } as unknown as Parameters<typeof milestoneStats>[0];
    const got = milestoneStats(ctx, { issues: ["a", "b", "c", "d"].map((id) => ({ id })) as never });
    expect(got).toEqual({ total: 4, approved: 1, stale: 1, change: 0, question: 1, unmarked: 1 });
    expect(got).toEqual(countIssues(["a", "b", "c", "d"], lookup));
  });
});

describe("an open request on a group takes its approvals out of the counts (R4-10)", () => {
  const groups = new Map<string, readonly string[]>([["part", ["a", "b"]], ["other", ["c", "d"]]]);
  test("issues under a group with an open ask count as asked, not approved; the stored marks do not change", () => {
    const m = marks(all);
    const asked = askedIssues(groups, [["part", { status: "change" }]]);
    expect([...asked]).toEqual([["a", "change"], ["b", "change"]]);
    expect(countIssues(ids, withAsks(m, asked))).toEqual({ total: 4, approved: 2, stale: 0, change: 2, question: 0, unmarked: 0 });
    expect(m("a")).toEqual(ok);
  });
  test("a question outranks a change; stale and unmarked issues stay what they are; no ask changes nothing", () => {
    const asked = askedIssues(groups, [["part", { status: "change" }], ["part", { status: "question" }]]);
    expect(asked.get("a")).toBe("question");
    const c = countIssues(ids, withAsks(marks({ a: { status: "approved", outdated: true }, c: ok }), asked));
    expect(c).toMatchObject({ stale: 1, approved: 1, unmarked: 2, question: 0 });
    const m = marks(all);
    expect(withAsks(m, askedIssues(groups, []))).toBe(m);
  });
});
