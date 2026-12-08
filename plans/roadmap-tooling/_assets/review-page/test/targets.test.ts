import { describe, expect, test } from "bun:test";
import { ReviewFile, ProposalFile } from "../src/schema";
import { groupId, groupIds, partIssueIds, partOwners, planLinks } from "../src/targets";
import { DATA } from "./fixture";
import { join } from "node:path";

describe("groups and parts", () => {
  test("groupIds holds each part and each task group by name, with no hash, and nothing else", async () => {
    const proposal = ProposalFile.parse(await Bun.file(join(DATA, "proposal.json")).json());
    const ids = groupIds(proposal);
    expect(ids.has("wave/W1")).toBe(true);
    expect(ids.has(groupId("W1", "01-alpha/A1"))).toBe(true);
    expect(ids.size).toBe(7 + 164);
    for (const id of ids) expect(id).not.toMatch(/sha256|:[0-9a-f]{16}/);
    expect([...ids].every((id) => id.startsWith("wave/") || id.startsWith("group/"))).toBe(true);
  });
  test("the parts hold every issue of the plan, each in exactly one part", async () => {
    for (const [review, proposalFile] of [["review.next.json", "proposal.json"], ["taskrock-review.json", "proposal-taskrock.json"]] as const) {
      const issues = ReviewFile.parse(await Bun.file(join(DATA, review)).json()).issues;
      const proposal = ProposalFile.parse(await Bun.file(join(DATA, proposalFile)).json());
      const owners = partOwners(proposal.steps, planLinks(issues));
      const parts = proposal.steps.map((s) => new Set(partIssueIds(s, owners)));
      const all = new Set(parts.flatMap((p) => [...p]));
      expect(all.size).toBe(issues.length);
      // Every issue, not only the tasks: the parts' sizes add up to the plan's.
      expect(parts.reduce((n, p) => n + p.size, 0)).toBe(issues.length);
      for (const i of issues) expect(parts.filter((p) => p.has(`${i.plan}/${i.key}`)).length).toBe(1);
    }
  });
});
