// One number, one place: the overview and the plan chart show the same finish, the same counts and the same basis.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite, type App } from "../journey";

const text = (sel: string): string => `(document.querySelector(${JSON.stringify(sel)})?.textContent ?? "").replace(/\\s+/g, " ").trim()`;
const FINISH = /all done about [A-Za-z]+ \d+, \d{4}/g;
const DONE = /([\d,]+) of ([\d,]+) tasks done by 31 December/g;

async function numbers(a: App, hash: string, mode: "simple" | "advanced"): Promise<{ finish: string[]; done: string[] }> {
  await a.go(hash, mode);
  const all = await a.str(`document.querySelector("#main").textContent.replace(/\\s+/g, " ")`);
  return { finish: all.match(FINISH) ?? ["no finish"], done: all.match(DONE) ?? ["no count"] };
}

journeys("numbers journeys", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
  });

  test("the overview and the plan show the same finish and the same count at each pace, in both modes; the year's one sentence is on the overview only", async () => {
    const a = app();
    const seen = [await numbers(a, "#/", "simple"), await numbers(a, "#/plan", "simple"), await numbers(a, "#/", "advanced"), await numbers(a, "#/plan", "advanced")];
    const [first] = seen;
    if (!first) throw new Error("nothing seen");
    for (const n of seen) expect(n).toEqual(first);
    // Two of each: one per pace, in the same order, and neither is the answer.
    expect(first.done).toEqual(["655 of 704 tasks done by 31 December", "197 of 704 tasks done by 31 December"]);
    expect(first.finish).toEqual(["all done about Feb 2, 2027", "all done about Mar 28, 2027"]);
    await a.go("#/", "simple");
    expect(await a.str(text("#st-year .st-basis + .st-basis"))).toContain("704 tasks for agents, 10 for you, 16 not scheduled (cut, merged or conditional)");
    expect(await a.str(text("#st-numbers"))).toBe("Neither number is promised; the measured rate after the first release decides (day-2 check).");
    // The caveat is a note: no larger than the numbers it is about (R5-27).
    const size = (sel: string): Promise<number> => a.num(`parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(sel)})).fontSize)`);
    expect(await size("#st-numbers")).toBeLessThanOrEqual(await size("#st-year .st-paces2 strong"));
    // Simple says the typical date; the date 9 in 10 runs beat is Advanced detail.
    expect(await a.str(text("#st-year"))).not.toContain("9 in 10");
    await a.go("#/plan", "simple");
    expect(await a.str(text(".gt-page"))).not.toContain("Neither number is promised");
    expect(await a.str(text(".gt-page"))).not.toContain("Between");
    await a.go("#/", "advanced");
    expect(await a.str(text("#st-year"))).toContain("9 in 10 by Mar 3, 2027");
  });

  test("the paces are labelled in full wherever a date or a count appears, and never one alone", async () => {
    const a = app();
    for (const [hash, mode] of [["#/", "simple"], ["#/", "advanced"], ["#/plan", "simple"], ["#/plan", "advanced"], ["#/outcome/W1", "simple"], ["#/cut?off=W6", "simple"]] as const) {
      await a.go(hash, mode);
      const t = await a.str(`document.querySelector("#main").textContent.replace(/\\s+/g, " ")`);
      // A part's page names each pace by its short name (its two chips and the dates of each release); the other pages by its full name.
      const [first, second] = hash.startsWith("#/outcome") ? ["Full speed", "0.5 day per task"] : ["If agents build at full speed", "At the accepted 0.5 day per task"];
      expect([hash, mode, t.includes(first)]).toEqual([hash, mode, true]);
      expect([hash, mode, t.includes(second)]).toEqual([hash, mode, true]);
    }
  });

  test("each part says its tasks done by 31 December in tasks at each pace, the rows add up to the headline, and no page uses the old vocabulary", async () => {
    const a = app();
    await a.go("#/", "simple");
    expect(await a.num(`document.querySelectorAll(".st-prow:not(.st-prow-head):not(.st-prow-sub)").length`)).toBe(7);
    const sums = JSON.parse(await a.str(`JSON.stringify([0, 1].map((k) => [...document.querySelectorAll(".st-prow:not(.st-prow-head):not(.st-prow-sub)")].reduce((n, r) => n + Number(r.querySelectorAll(".st-pcols")[0].children[k].querySelector("strong")?.textContent ?? 0), 0)))`)) as number[];
    expect(sums).toEqual([655, 197]);
    expect(await a.str(`document.querySelector("#main").textContent`)).not.toMatch(/None by 31 Dec|All by 31 Dec|releases by 31 Dec/);
    await a.go("#/outcome/W1", "simple");
    const chips = await a.str(`[...document.querySelectorAll("#main .st-chip:not(.gt-badge)")].map((c) => c.textContent.trim()).join("|")`);
    expect(chips.split("|")).toHaveLength(2);
    for (const chip of chips.split("|")) expect(chip).toMatch(/^(Full speed|0\.5 day per task): \d+ of \d+ tasks by 31 Dec$/);
    // The part page does not say the same thing again in lines of its own.
    expect(await a.str(`document.querySelector("#main").textContent`)).not.toMatch(/of this part runs? past 31 Dec/);
    await a.go("#/plan", "simple");
    expect(await a.num(`document.querySelectorAll("#main .st-chip:not(.gt-badge)").length`)).toBe(0);
  });

  test("opened twelve days later, the bars keep their places and the page says the estimate is old", async () => {
    const a = app();
    const bars = (): Promise<string> => a.str(`[...document.querySelectorAll(".gt-bar")].slice(0, 16).map((b) => b.getAttribute("style")).join("|")`);
    await a.go("#/plan", "advanced");
    const before = await bars();
    expect(before).not.toBe("");
    expect(await a.str(text(".gt-badge"))).toBe("Estimate made Dec 8");
    expect(await a.str(text(".gt-badge"))).not.toContain("out of date");
    await a.browser.evaluate(`localStorage.setItem("test-clock", "2026-12-20T09:00:00")`);
    try {
      await a.go("#/plan", "advanced");
      expect(await bars()).toBe(before);
      expect(await a.str(text(".gt-badge"))).toContain("This estimate is out of date: regenerate it");
    } finally {
      await a.browser.evaluate(`localStorage.removeItem("test-clock")`);
    }
  });

  test("the Waits for rows name the blocking task's date and run in date order", async () => {
    const a = app();
    await a.go(`#/plan?sel=${encodeURIComponent("s:W5")}`, "simple");
    const rows = await a.str(`[...document.querySelectorAll(".gt-up .gt-links li")].map((li) => li.textContent.replace(/\\s+/g, " ").trim()).join("|")`);
    expect(rows).toMatch(/ends [A-Z][a-z]+ \d+/);
    expect(rows).not.toMatch(/ to [A-Z][a-z]+ \d+/);
    const days = rows.split("|").map((r) => /ends ([A-Z][a-z]{2}) (\d+)/.exec(r)).flatMap((m) => (m ? [new Date(`${m[1]} ${m[2]}, 2026`).getTime() + (m[1] === "Jan" ? 31_536_000_000 : 0)] : []));
    expect(days).toEqual([...days].sort((x, y) => x - y));
  });
});
