import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { mapData } from "../src/mapdata";
import { buildModel } from "../src/model";
import { issuesText, partName } from "../src/names";
import { ContentFile, ProposalFile, ReviewFile } from "../src/schema";
import { DATA } from "./fixture";

async function load(review: string, proposal: string, content: string | null) {
  const issues = ReviewFile.parse(await Bun.file(join(DATA, review)).json()).issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "" }));
  const c = ContentFile.parse(content ? await Bun.file(join(DATA, content)).json() : {});
  const model = buildModel(issues);
  return { model, content: c, D: mapData({ model, proposal: ProposalFile.parse(await Bun.file(join(DATA, proposal)).json()), content: c }) };
}
const ca = await load("review.next.json", "proposal.json", "content/demo.json");
const tr = await load("taskrock-review.json", "proposal-taskrock.json", null);

describe("one title for a part", () => {
  test("every part has exactly one name: the plan's written one, else the step's own", () => {
    for (const w of ca.D.waves) {
      expect(partName(ca, w)).toBe(ca.content.story?.parts[w.id]?.name ?? w.text.label);
      expect(w.text.label).toBe(partName(ca, w));
    }
    expect(ca.D.waves.map((w) => partName(ca, w))).toEqual(["Your answers", "Alpha", "AI agent", "Investigations", "Beta", "Kubernetes", "Later"]);
    expect(new Set(ca.D.waves.map((w) => partName(ca, w))).size).toBe(ca.D.waves.length);
    expect(tr.D.waves.map((w) => partName(tr, w))).toEqual(["v0.5.3", "v0.6.0", "v0.7.0", "v0.8.0"]);
  });
});

describe("the count of issues", () => {
  test("one sentence for it: the total", () => {
    expect(issuesText(ca.model)).toBe("859 issues");
    expect(issuesText(tr.model)).toBe("90 issues");
    expect(issuesText({ issues: [1] })).toBe("1 issue");
  });
});
