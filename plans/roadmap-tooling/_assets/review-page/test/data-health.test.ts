import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataHealth } from "../scripts/data-health";
import { ProposalFile, ReviewFile, type RawIssueT } from "../src/schema";
import { DATA } from "./fixture";

const task = (o: Partial<RawIssueT> & { key: string }): RawIssueT => ({ plan: "p", type: "Task", title: "01 A1.1: Do it", parent: null, blocked_by: [], cross_blocked_by: [], repo: "o/r", milestone: "m", agent: "x", model: null, effort: null, review_agent: null, review_model: null, review_effort: null, sections: [], ...o });
const sec = (heading: string, text: string): { heading: string; body: string } => ({ heading, body: text });

describe("the report on a small plan", () => {
  const plan = [
    task({ key: "A1-1", title: "01 A1.1: Write the long title that stops...", sections: [sec("Steps", "None. The plan gives no steps."), sec("Out of scope", "None. The plan states no exclusion."), sec("Done when", "- [ ] `rg -n x redesign/decisions.md` prints 1")] }),
    task({ key: "A1-2", title: "01 A1.2: In `org/repo`", agent: "Owner", blocked_by: ["A1-1"] }),
    task({ key: "A1-3", title: "01 A1.3: Owner task", agent: "Owner", sections: [sec("Outcome", "Ship it after A1-1 and after A1-2."), sec("Done when", "- [ ] the audit is complete")], parent: "E" }),
  ];
  test("each count finds what it names, and only that", () => {
    expect(dataHealth(plan)).toEqual({ tasks: 3, titlesEndingInDots: 1, titlesOnlySayingWhere: 1, ownerTitlesWithoutVerb: 2, stepsNone: 1, boilerplateOutOfScope: 1, doneWhenReadsPlanFiles: 1, gatesWithoutBlocker: 1, proseOrderWithoutBlocker: 2 });
  });
  test("an order claim that the blockers give is not counted", () => {
    const ok = plan.map((t) => (t.key === "A1-3" ? { ...t, blocked_by: ["A1-2"] } : t));
    expect(dataHealth(ok).proseOrderWithoutBlocker).toBe(0);
  });
});

describe("the real plan", () => {
  test("after the converter fixes (D4) no title stops in dots or only names a repository, and no task has empty Steps", async () => {
    const h = dataHealth(ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json()).issues);
    expect(h.tasks).toBe(730);
    expect(h.titlesEndingInDots).toBe(0);
    expect(h.titlesOnlySayingWhere).toBe(0);
    expect(h.stepsNone).toBe(0);
    // What is left is what the strip shows as "to look at": one Done-when that reads a plan file, three gates that claim completion with no blocker.
    expect(h.doneWhenReadsPlanFiles).toBe(1);
    expect(h.gatesWithoutBlocker).toBe(3);
  });
});

// R5-39: a plan whose draft folder has an INIT (the Initiative) is introduced in the Initiative's own words, not in a sentence made of its milestone names.
describe("the proposal of a plan with an Initiative", () => {
  test("its headline is the Initiative's title and its problem is the first sentences of its Why; nothing is a date or a count of milestones", async () => {
    const dir = mkdtempSync(join(tmpdir(), "taskrock-proposal-"));
    try {
      const out = join(dir, "proposal.json");
      await Bun.write(join(dir, "config.json"), JSON.stringify({ datasets: [{ id: "tr", name: "tr", review: join(DATA, "taskrock-review.json"), proposal: out, reviews: join(dir, "rv.json") }] }));
      const run = Bun.spawnSync(["bun", join(import.meta.dir, "../scripts/gen-proposal.ts")], { env: { ...process.env, CONFIG: join(dir, "config.json") } });
      expect(run.exitCode).toBe(0);
      const proposal = ProposalFile.parse(await Bun.file(out).json());
      const init = ReviewFile.parse(await Bun.file(join(DATA, "taskrock-review.json")).json()).issues.find((i) => i.type === "Initiative");
      const why = init?.sections.find((s) => s.heading === "Why")?.body.replace(/[`*]/g, "").replace(/\s+/g, " ") ?? "";
      expect(proposal.intro.paragraph).toBe(`${init?.title}.`);
      const problem = proposal.intro.problem ?? [];
      expect(problem.length).toBeGreaterThan(0);
      expect(problem.length).toBeLessThanOrEqual(3);
      for (const sentence of problem) expect(why).toContain(sentence);
      expect(problem[0]).toStartWith("A 1,000-issue, multi-organization roadmap");
      expect(JSON.stringify(proposal.intro)).not.toMatch(/Ship \d+ milestones|\b20\d\d-\d\d-\d\d\b/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
