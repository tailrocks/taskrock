// What the plan's own words may claim. A number in prose goes stale; a claim about the owner needs the record of it.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { glossaryOf, simpleGlossaryOf } from "../src/map-content";
import { ContentFile } from "../src/schema";
import { DATA, ROOT } from "./fixture";

const files = [join(DATA, "content/demo.json"), join(ROOT, "content/demo.json")];
const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : typeof v === "object" && v !== null ? Object.values(v).flatMap(strings) : []);
const COUNTED = /\b(three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b(?:\s+[\w-]+){0,2}\s+(answers?|tasks?|steps?|decisions?|issues?|parts?)\b/i;

describe("the plan's prose", () => {
  for (const file of files) {
    test(`${file.endsWith("test/data/content/demo.json") ? "pinned copy" : "live file"}: it parses, spells no count of what the data counts, and says "you accepted" only with a recorded decision`, async () => {
      const raw = await Bun.file(file).json();
      const content = ContentFile.parse(raw);
      // "Sixteen answers" was true of an old plan and false of the data: counts of tasks and answers come from the data, never from the words.
      const counted = strings(content).filter((s) => COUNTED.test(s));
      expect(counted).toEqual([]);
      for (const r of content.story?.risks ?? []) {
        if (/\byou (accepted|decided|approved|chose|agreed)\b/i.test(r.action)) {
          expect([r.risk, r.decision?.when, r.decision?.ref]).toEqual([r.risk, expect.any(String), expect.stringContaining("decisions.md")]);
        }
      }
    });
  }
  test("the hero says what the review decides and that the converted draft keeps every key (R5-10)", async () => {
    for (const file of files) {
      const content = ContentFile.parse(await Bun.file(file).json());
      expect(content.story?.status).toContain("This is a plan for your approval.");
      expect(content.story?.status).toContain("keeps every key and milestone title, so your approvals carry over");
    }
  });
});

describe("the app holds no plan's words (R5-21)", () => {
  const WORDS = /\b(Alpha|Beta|Investigations|Kubernetes|demo)\b/;
  test("no module of src names a demo part or product, in code, a string or a comment", async () => {
    const hits: string[] = [];
    for (const f of await Array.fromAsync(new Bun.Glob("src/*.ts").scan({ cwd: ROOT }))) {
      const lines = (await Bun.file(join(ROOT, f)).text()).split("\n");
      lines.forEach((line, i) => {
        if (WORDS.test(line)) hits.push(`${f}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
  test("a plan with no schedule has no estimate words in its glossary, and no glossary entry names another plan's parts", () => {
    const none = { paces: null, parts: [], areas: [] };
    const all = [...glossaryOf({ noun: "milestone", Noun: "Milestone", ordered: "in order" }, "v0.1", "v0.3", false, none), ...simpleGlossaryOf(none)];
    const text = all.map((g) => `${g.term} ${g.plain}`).join("\n");
    expect(text).not.toMatch(/accepted|0\.5 day|full speed|Estimate/i);
    expect(text).not.toMatch(WORDS);
  });
  test("with a schedule the estimate words come from the paces the schedule names, and the examples from the plan's own parts", () => {
    const data = { paces: [{ id: "agent", label: "If agents build at full speed", mLaneDays: 0.12 }, { id: "accepted", label: "At the accepted 0.5 day per task", mLaneDays: 0.5 }], parts: ["Billing", "Search"], areas: ["Checkout", "Catalogue"] };
    const text = [...glossaryOf({ noun: "part", Noun: "Part", ordered: "in priority order" }, "W0", "W6", false, data), ...simpleGlossaryOf(data)].map((g) => `${g.term} ${g.plain}`).join("\n");
    expect(text).toContain("At the accepted 0.5 day per task");
    expect(text).toContain("half a day");
    expect(text).toContain("such as Billing or Search");
    expect(text).toContain("such as Checkout or Catalogue");
    expect(text).not.toContain("your decision");
  });
});
