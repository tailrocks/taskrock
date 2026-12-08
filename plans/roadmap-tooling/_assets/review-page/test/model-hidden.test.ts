// What the page shows of an issue's own fields (title, repo, milestone, agent, model, effort) is what the agent reads: a character the screen
// would hide is written out as its code point, and the issue says it holds one.
import { describe, expect, test } from "bun:test";
import { buildModel } from "../src/model";
import type { SlimIssueT } from "../src/schema";

const cp = (n: number): string => String.fromCodePoint(n);
const slim = (over: Partial<SlimIssueT> = {}): SlimIssueT => ({
  key: "A1", plan: "01-alpha", type: "Task", title: "Add the table", parent: null, blocked_by: [], cross_blocked_by: [],
  repo: "acme/app", milestone: "W1 First", agent: "builder", model: "sonnet", effort: "high", review_agent: null, review_model: null, review_effort: null,
  stage2: false, hash: "sha256:abc", ...over,
});
const only = (over: Partial<SlimIssueT>) => {
  const i = buildModel([slim(over)]).issues[0];
  if (!i) throw new Error("no issue");
  return i;
};

describe("the estimate of an epic that stands for tasks not yet written", () => {
  test("the model keeps the count for an epic that has one, and null for every other issue", () => {
    expect(only({ type: "Epic", estimate_tasks: 7 }).estimateTasks).toBe(7);
    expect(only({ estimate_tasks: null }).estimateTasks).toBeNull();
    expect(only({}).estimateTasks).toBeNull();
  });
});

describe("hidden characters in an issue's own fields", () => {
  test("a title with a bidi override and a zero-width space shows both as code points, and says it holds one", () => {
    const i = only({ title: `Release ${cp(0x202e)}evil.js${cp(0x202c)} now${cp(0x200b)}` });
    expect(i.title).toBe("Release ‹U+202E›evil.js‹U+202C› now‹U+200B›");
    expect(i.hits).toEqual([{ field: "title", class: "invisible-character", what: "U+202E bidirectional control", line: 1 }]);
  });
  test("every field the contract names is scanned, one hit for each", () => {
    const i = only({ title: `a${cp(0x200b)}`, milestone: `W1${cp(0xe0041)}`, agent: `b${cp(0x00ad)}`, model: `m${cp(0x2062)}`, effort: `h${cp(0x200e)}`, review_agent: `r${cp(0x202e)}`, repo: `acme/ap${cp(0x200c)}p` });
    expect(i.hits.map((h) => h.field)).toEqual(["title", "repo", "milestone", "agent", "model", "effort", "review_agent"]);
    expect(i.milestone).toBe("W1‹U+E0041›");
    expect(i.agent).toBe("b‹U+00AD›");
    expect(i.repoFull).toBe("acme/ap‹U+200C›p");
    expect(i.repoName).toBe("ap‹U+200C›p");
  });
  test("the id, the key and the hash are the server's own and are not rewritten", () => {
    const i = only({ title: `a${cp(0x200b)}` });
    expect([i.id, i.key, i.hash]).toEqual(["01-alpha/A1", "A1", "sha256:abc"]);
  });
  test("a clean issue has no hit and its strings are the strings it was given", () => {
    const i = only({ title: "Café → naïve ⚠ 日本語" });
    expect(i.title).toBe("Café → naïve ⚠ 日本語");
    expect(i.hits).toEqual([]);
    expect(i.milestone).toBe("W1 First");
  });
  test("two milestones that differ only by a hidden character stay two milestones", () => {
    const m = buildModel([slim(), slim({ key: "A2", milestone: `W1${cp(0x200b)} First` })]);
    expect(m.repos.get("acme/app")?.milestones.map((x) => x.title)).toEqual(["W1 First", "W1‹U+200B› First"]);
  });
});
