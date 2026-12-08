// One name per part on every page, no invented issue numbers, the counts said once, and a plan without prose still reads.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite } from "../journey";

const NAMES = ["Your answers", "Alpha", "AI agent", "Investigations", "Beta", "Kubernetes", "Later"];

journeys("names journeys", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
  });

  test("a part has the same name on the overview, the plan, the map, the review page and its own page, in both modes", async () => {
    const a = app();
    const clean = (s: string): string => s.replace(/^W\d+\s*/, "").trim();
    for (const mode of ["simple", "advanced"] as const) {
      await a.go("#/", mode);
      const overview = (await a.str(`[...document.querySelectorAll(".st-card-name")].map((e) => e.textContent.trim()).join("|")`)).split("|");
      expect(overview).toEqual(NAMES);
      await a.go("#/review", mode);
      expect((await a.str(`[...document.querySelectorAll(".rv-wave .rv-wave-text .row-link")].map((e) => e.textContent.trim()).join("|")`)).split("|").map(clean)).toEqual(NAMES);
      await a.go("#/plan", mode);
      const plan = (await a.str(`[...document.querySelectorAll(".gt-name")].map((e) => e.textContent.replace(/\\s+/g, " ").trim()).join("|")`)).split("|").filter(Boolean).map(clean);
      // Advanced opens every task group, and the chart draws only the rows near the top: the first parts are enough there.
      for (const n of (mode === "simple" ? NAMES : NAMES.slice(0, 2)).filter((x) => x !== "Your answers")) expect(plan.some((p) => p.startsWith(n))).toBe(true);
    }
    await a.go("#/cut", "simple");
    expect((await a.str(`[...document.querySelectorAll(".cut-part-name")].map((e) => e.textContent.trim()).join("|")`)).split("|")).toEqual(NAMES);
    await a.go("#/cut", "advanced");
    expect((await a.str(`[...document.querySelectorAll(".cut-part-name")].map((e) => e.textContent.trim()).join("|")`)).split("|").map(clean)).toEqual(NAMES);
    for (const [id, name] of [["W1", "Alpha"], ["W2", "AI agent"]] as const) {
      await a.go(`#/outcome/${id}`, "simple");
      expect(await a.str(`document.querySelector(".st-crumbs [aria-current]").textContent.trim()`)).toBe(name);
      expect(await a.str(`document.querySelector(".st-verdict h2").textContent.trim()`)).toBe(`Your verdict on ${name}`);
      await a.go(`#/map/${id}`, "advanced");
      expect(await a.str(`document.querySelector(".mp-head h1").textContent.trim()`)).toBe(name);
    }
  }, 90_000);

  test("no page prints an issue number for an unapplied issue, and issue addresses are by key", async () => {
    const a = app();
    for (const hash of ["#/milestones", "#/issue/00-workspace-foundation/F0-1", "#/map/W1/01-alpha/A1"]) {
      await a.go(hash, "advanced");
      expect([hash, await a.num(`[...document.querySelectorAll("#main [data-issue] *, #main .issue-head *, #main .issue-sub *, #main .card-meta *, #main .row-meta *")].filter((e) => e.children.length === 0 && /#\\d+/.test(e.textContent)).length`)]).toEqual([hash, 0]);
    }
    await a.go("#/milestones/demo/platform/1", "advanced");
    expect(await a.str(`document.querySelector(".row-title a.row-link").getAttribute("href")`)).toMatch(/^#\/issue\/[^/]+\/[^/]+$/);
    expect(await a.str(`document.querySelector(".row-meta .key").textContent`)).toMatch(/\w/);
    await a.go("#/demo/platform/issues/1", "advanced");
    expect(await a.str(`document.querySelector("#main h1").textContent`)).toBe("Not found");
  });

  test("the review page says the issue count once", async () => {
    const a = app();
    await a.go("#/review", "advanced");
    const text = await a.str(`document.querySelector("#main").textContent.replace(/\\s+/g, " ")`);
    expect(text).toContain("859 issues");
    expect(text).not.toContain("planned issues");
  });

  test("a plan without prose: a one-line headline, its epics on the part page, its owner tasks by name, and a glossary link", async () => {
    const a = app();
    await a.go("#/", "simple", "taskrock");
    expect(await a.str(`document.querySelector(".st-hero h1").textContent`)).toBe("Ship 4 milestones: v0.5.3, v0.6.0, v0.7.0, v0.8.0.");
    expect(await a.bool(`!!document.querySelector('.st-cta [data-act="words"]')`)).toBe(true);
    expect(await a.str(`document.querySelector(".st-lead").textContent`)).not.toContain("before and after");
    await a.go("#/outcome/v0.6.0", "simple", "taskrock");
    expect(await a.num(`document.querySelectorAll(".st-epic-list > li").length`)).toBe(5);
    const tasks = await a.str(`document.querySelector(".st-epic-list").textContent`);
    expect(tasks).toMatch(/13 tasks|\d+ tasks?/);
    expect(await a.str(`[...document.querySelectorAll(".st-epic-list .muted")].map((e) => +e.textContent.match(/(\\d+) task/)[1]).reduce((x, y) => x + y, 0)`)).toBe("18");
    const owner = await a.str(`document.querySelector(".st-facts-grid > div:last-child").textContent.replace(/\\s+/g, " ")`);
    expect(owner).toContain("An answer is a decision or an action that only you can take");
    expect(await a.num(`document.querySelectorAll(".st-facts-grid > div:last-child a").length`)).toBe(1);
  });
});
