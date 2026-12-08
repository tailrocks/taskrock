// What the pages leave out and what they say: a short overview, a tour that waits to be asked, no empty lines on the map.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite } from "../journey";

journeys("declutter and copy", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
  });

  test("the overview is short and has exactly one primary button", async () => {
    const a = app();
    await a.go("#/", "simple");
    // The ask, the year in one sentence, the decisions and the seven parts in one table: a budget, not a record of the page.
    // 1400 plus one line: the reason the two numbers differ is said before them (R4-13); plus the line of the status that says what the
    // conversion keeps (R5-10) and the line that says who reviews (R5-08). The row of actions stays one row.
    expect(await a.num(`document.querySelector("#main").scrollHeight`)).toBeLessThanOrEqual(1490);
    expect(await a.num(`document.querySelector(".st-cta").getBoundingClientRect().height`)).toBeLessThanOrEqual(40);
    expect(await a.num(`document.querySelectorAll("#main .btn-primary").length`)).toBe(1);
    expect(await a.str(`document.querySelector("#main .btn-primary").textContent.trim()`)).toBe("Start review");
    const all = await a.str(`document.querySelector("#main").textContent`);
    expect(all).not.toContain("The order, and why");
    expect(await a.bool(`!!document.querySelector(".st-side")`)).toBe(false);
  });

  test("the Overview and the Review page both say what the review decides, in the plan's own words (R5-10)", async () => {
    const a = app();
    const line = "The conversion into issues keeps every key and milestone title, so your approvals carry over";
    for (const mode of ["simple", "advanced"] as const) {
      await a.go("#/", mode);
      expect([mode, await a.str(`document.querySelector(".st-hero .st-status").textContent`)]).toEqual([mode, expect.stringContaining(line)]);
      await a.go("#/review", mode);
      expect([mode, await a.str(`document.getElementById("rv-decides").textContent`)]).toEqual([mode, expect.stringContaining(line)]);
    }
    // A plan with no written words says what it can: that it is a plan for approval, and nothing about a conversion.
    await a.go("#/review", "simple", "taskrock");
    expect(await a.str(`document.getElementById("rv-decides").textContent`)).toContain("This is a plan for your approval.");
    expect(await a.str(`document.getElementById("rv-decides").textContent`)).not.toContain("conversion");
  });

  test("the Words dialog holds only the plan's own words: the taskrock plan has no pace, no decision of another plan and no demo part (R5-21)", async () => {
    const a = app();
    for (const mode of ["simple", "advanced"] as const) {
      await a.go("#/", mode, "taskrock");
      await a.click(`[data-act="words"]`);
      await a.waitFor(`document.getElementById("glossary").open`, "the Words dialog");
      const terms = await a.str(`document.getElementById("gl-terms").textContent`);
      expect([mode, /accepted|0\.5 day|Alpha|Beta|your decision/i.test(terms)]).toEqual([mode, false]);
      await a.browser.evaluate(`document.getElementById("glossary").close()`);
    }
    // The demo plan has a schedule, so its glossary names its two paces as the schedule does, and gives its own parts as examples.
    await a.go("#/", "simple");
    await a.click(`[data-act="words"]`);
    await a.waitFor(`document.getElementById("glossary").open`, "the Words dialog");
    const terms = await a.str(`document.getElementById("gl-terms").textContent`);
    expect(terms).toContain("At the accepted 0.5 day per task");
    expect(terms).toContain("such as Alpha or AI agent");
  });

  test("no tour starts by itself; ?tour=1 opens it, step 7 says what the Plan is, and Esc returns focus to its link", async () => {
    const a = app();
    await a.go("#/", "simple");
    expect(await a.bool(`document.getElementById("tour").open`)).toBe(false);
    await a.go("#/?tour=7", "simple");
    await a.waitFor(`document.getElementById("tour").open`, "tour");
    expect(await a.str(`document.getElementById("tour-b").textContent`)).toContain("the same parts on a calendar estimate");
    expect(await a.str(`document.getElementById("tour-b").textContent`)).not.toContain("without dates");
    await a.go("#/?tour=1", "simple");
    await a.waitFor(`document.getElementById("tour").open`, "tour");
    await a.browser.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await a.waitFor(`!document.getElementById("tour").open && document.activeElement?.dataset?.key === "tour-start"`, "focus on the opener");
  });

  test("the map has no tour button and no 'nothing here' lines", async () => {
    const a = app();
    for (const hash of ["#/map/W0", "#/map/W1"]) {
      await a.go(hash, "advanced");
      const text = await a.str(`document.querySelector("#main").textContent`);
      expect(text).not.toContain("Walk me through it");
      expect(text).not.toContain("Needs nothing here");
      expect(text).not.toContain("nothing here");
    }
    await a.go("#/map/W0", "advanced");
    expect(await a.bool(`document.querySelector("#main").textContent.includes("Independent")`)).toBe(true);
  });

  test("the 'Proposal' pill is on screen at every width, in both modes", async () => {
    const a = app();
    for (const mode of ["simple", "advanced"] as const) {
      for (const w of [400, 800, 1024, 1280]) {
        await a.width(w, "light", 800);
        await a.go("#/", mode);
        expect([mode, w, await a.bool(`(() => { const p = document.querySelector(".preview-pill"); return !!p && p.offsetParent !== null && p.getBoundingClientRect().width > 0; })()`)]).toEqual([mode, w, true]);
      }
    }
    // "Proposal, not built" stays whole down to 360 px (D7: visible everywhere); only a narrower screen gets the short word.
    await a.width(400, "light", 800);
    await a.go("#/", "simple");
    expect(await a.str(`document.querySelector(".preview-pill").innerText.trim()`)).toBe("Proposal, not built");
    await a.width(340, "light", 800);
    await a.go("#/", "simple");
    expect(await a.str(`document.querySelector(".preview-pill").innerText.trim()`)).toBe("Proposal");
  }, 60_000);

  test("the plan's first fold: the chart starts high, with few controls before it, and the legend is short", async () => {
    const a = app();
    await a.width(1440, "light", 900);
    await a.go("#/plan", "simple");
    // Both paces are in the header with equal weight (D2), so the chart starts a little lower than with one: two short blocks, not a page of them.
    expect(await a.num(`document.querySelector(".gt").getBoundingClientRect().top`)).toBeLessThanOrEqual(200);
    expect(await a.num(`[...document.querySelectorAll("#main a, #main button, #main summary")].filter((e) => e.compareDocumentPosition(document.querySelector(".gt")) & Node.DOCUMENT_POSITION_FOLLOWING).length`)).toBeLessThanOrEqual(13);
    // No legend lines, no histograms, no zoom: the two pace keys are the legend.
    expect(await a.num(`document.querySelectorAll(".gt-legend, .gt-hist").length`)).toBe(0);
    expect(await a.num(`document.querySelectorAll(".gt-est").length`)).toBe(0);
    expect(await a.bool(`/^Estimate made Dec \\d+/.test(document.querySelector(".gt-badge")?.textContent.trim() ?? "")`)).toBe(true);
    expect(await a.bool(`document.querySelector('[data-k="path"]').getAttribute("aria-pressed") === "false"`)).toBe(true);
    expect(await a.num(`document.querySelectorAll(".gt-keys").length`)).toBe(0);
  });

  test("Simple has no keyboard button; the Review page has no tiles and the same progress line in Advanced", async () => {
    const a = app();
    await a.go("#/", "simple");
    expect(await a.bool(`document.getElementById("help-btn").offsetParent === null`)).toBe(true);
    await a.go("#/review", "advanced");
    expect(await a.num(`document.querySelectorAll(".stat").length`)).toBe(0);
    // With nothing asked and nothing out of date there is no list to show: no empty heading.
    expect(await a.num(`document.querySelectorAll("#att-h, #stale-h").length`)).toBe(0);
    expect(await a.bool(`document.querySelector(".rv-split-main h2").textContent.trim() === "The parts of the plan"`)).toBe(true);
  });

  test("owner words (R4-15): one name per part, no repository file path, no '1 yours', no bad plural, in every route of both plans", async () => {
    const a = app();
    for (const ds of [undefined, "taskrock"] as const) {
      await a.go("#/", "simple", ds);
      const names = (await a.str(`[...document.querySelectorAll(".st-card-name")].map((e) => e.textContent.trim()).join("|")`)).split("|");
      const ids = (await a.str(`[...document.querySelectorAll("a.st-prow")].map((e) => e.getAttribute("href").split("/").pop()).join("|")`)).split("|");
      const routes = ["#/", "#/review", "#/cut", "#/plan", ...ids.map((id) => `#/outcome/${id}`)];
      for (const hash of routes) {
        await a.go(hash, "simple", ds);
        const text = await a.str(`document.querySelector("#main").textContent.replace(/\\s+/g, " ")`);
        expect([ds, hash, /step6\/decisions\.md|decisions\.md/.test(text)]).toEqual([ds, hash, false]);
        expect([ds, hash, /\b1 (?:[\w-]+ )?lines\b/.test(text)]).toEqual([ds, hash, false]);
        expect([ds, hash, /\b1 yours\b|\b1 tasks? wait\b|\b1 decisions? wait\b/.test(text)]).toEqual([ds, hash, false]);
      }
      // The part page's heading is the name the Overview gives it.
      for (const [k, id] of ids.entries()) {
        await a.go(`#/outcome/${id}`, "simple", ds);
        expect([ds, id, await a.str(`document.querySelector("#main h1").textContent.trim()`)]).toEqual([ds, id, names[k]]);
      }
    }
  }, 120_000);
});
