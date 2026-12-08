// Back and Forward, the plan switch, render count, layout shift, search and the plan chart's keyboard.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite } from "../journey";

journeys("navigation journeys", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 800);
    await app().reset();
  });

  test("Back returns to where the list was scrolled", async () => {
    const a = app();
    await a.width(1280, "light", 500);
    await a.go("#/milestones", "advanced");
    await a.browser.evaluate(`window.scrollTo(0, 1200)`);
    await a.waitFor(`Math.abs(scrollY - 1200) < 5 && history.state && history.state.y > 1000`, "scroll saved");
    const before = await a.num("scrollY");
    expect(before).toBeGreaterThan(1000);
    await a.click(`.ms-row h3 a`);
    await a.waitFor(`location.hash.startsWith("#/milestones/")`, "item opened");
    await a.waitFor(`!!document.querySelector(".ms-head")`, "item drawn");
    expect(await a.num("scrollY")).toBeLessThan(50);
    await a.browser.evaluate(`history.back()`);
    await a.waitFor(`location.hash === "#/milestones" && !!document.querySelector(".ms-row")`, "list back");
    await Bun.sleep(300);
    expect(Math.abs((await a.num("scrollY")) - before)).toBeLessThanOrEqual(5);
  }, 60_000);

  test("switch plan, then Back: the selector shows the plan that is drawn", async () => {
    const a = app();
    await a.go("#/", "simple");
    await a.browser.evaluate(`(() => { const s = document.getElementById("ds"); s.value = "taskrock"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await a.click("#ds-go");
    await a.waitFor(`new URLSearchParams(location.search).get("ds") === "taskrock" && !!document.querySelector("#ds") && !document.querySelector(".loading")`, "taskrock drawn");
    await a.browser.evaluate(`history.back()`);
    await a.waitFor(`new URLSearchParams(location.search).get("ds") === null && !!document.querySelector(".st-hero") && !document.querySelector(".loading")`, "demo drawn");
    await Bun.sleep(300);
    expect(await a.str(`document.getElementById("ds").value`)).toBe("demo");
    expect(await a.str(`document.querySelector(".st-hero h1").textContent`)).toContain("demo");
    expect(await a.str(`document.getElementById("ds").getAttribute("autocomplete")`)).toBe("off");
  }, 60_000);

  test("an unknown plan in the address falls back to the first plan, rewrites the address and says so", async () => {
    const a = app();
    await a.browser.send("Page.navigate", { url: `${a.base}?ds=nope#/` });
    await a.waitFor(`!!document.querySelector(".st-hero")`, "page");
    expect(await a.str("location.search")).toBe("");
    expect(await a.str(`document.querySelector(".notice").textContent`)).toContain('There is no plan called "nope"');
    expect(await a.str(`document.getElementById("ds").value`)).toBe("demo");
  });

  test("opening or closing a row does not add a history entry: Back leaves the page", async () => {
    const a = app();
    await a.go("#/", "advanced");
    await a.click(`a[data-nav="plan"]`);
    await a.waitFor(`location.hash.startsWith("#/plan")`, "plan");
    await a.waitFor(`!!document.querySelector('[data-key="set:all"]')`, "chart");
    const entries = await a.num("history.length");
    await a.click(`[data-key="set:all"]`);
    await Bun.sleep(300);
    await a.click(`.gt-tog`);
    await Bun.sleep(300);
    expect(await a.num("history.length")).toBe(entries);
    await a.browser.evaluate(`history.back()`);
    await a.waitFor(`location.hash === "#/"`, "back to the overview");
  });

  test("boot draws the page once; the marks do not redraw it (the Review page, which is made of the marks, draws a skeleton first and its content once)", async () => {
    const a = app();
    await a.go("#/review", "simple");
    expect(await a.num("window.__mainFills")).toBeLessThanOrEqual(3);
    expect(await a.num(`document.querySelectorAll(".rv-skeleton").length`)).toBe(0);
    await a.go("#/milestones", "advanced");
    expect(await a.num("window.__mainFills")).toBeLessThanOrEqual(2);
  });

  test("an issue page does not move once drawn, and has one h1", async () => {
    const a = app();
    await a.go("#/issue/00-workspace-foundation/F0-1", "advanced");
    await Bun.sleep(500);
    expect(await a.num("window.__cls")).toBeLessThan(0.05);
    expect(await a.num(`document.querySelectorAll("#main h1").length`)).toBe(1);
  });

  test("selecting a bar at 1280x633 keeps the chart's selected row in view", async () => {
    const a = app();
    await a.width(1280, "light", 633);
    await a.go("#/plan", "simple");
    await a.click(`.gt-name[data-id="s:W2"]`);
    await a.waitFor(`!!document.querySelector(".gt-panel:not(.is-empty)")`, "details");
    await Bun.sleep(400);
    const visible = await a.bool(`(() => { const r = document.querySelector('.gt-row[data-row="s:W2"] .gt-name'); const b = r.getBoundingClientRect(); const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return b.bottom > 0 && b.top < innerHeight && !!top && r.contains(top); })()`);
    expect(visible).toBe(true);
    const panel = await a.num(`document.querySelector(".gt-panel").getBoundingClientRect().height`);
    expect(panel).toBeLessThanOrEqual(633 * 0.4 + 2);
  });

  test("selecting a bar never moves the chart: a side column from 1600 px that is there before the first click, a bottom sheet below", async () => {
    const a = app();
    // Where the chart is, and where the clicked row is: the chart may grow downward when a part opens its rows, but nothing moves sideways or up.
    const box = `(() => { const r = document.querySelector(".gt-scroll").getBoundingClientRect(); const row = document.querySelector('.gt-row[data-row="s:W3"]').getBoundingClientRect(); return JSON.stringify([r.left, r.top, r.width, row.top, scrollY]); })()`;
    for (const [w, side] of [[1280, false], [1600, true], [1900, true]] as const) {
      await a.width(w, "light", 900);
      await a.go("#/plan", "simple");
      const before = await a.str(box);
      expect([w, await a.bool(`getComputedStyle(document.querySelector(".gt-panel")).display !== "none" && getComputedStyle(document.querySelector(".gt-panel")).position !== "fixed"`)]).toEqual([w, side]);
      await a.click(`.gt-name[data-id="s:W3"]`);
      await a.waitFor(`!!document.querySelector(".gt-panel:not(.is-empty)")`, "details");
      await Bun.sleep(300);
      expect([w, await a.str(box)]).toEqual([w, before]);
      expect([w, await a.bool(`getComputedStyle(document.querySelector(".gt-panel")).position === (innerWidth >= 1600 ? "sticky" : "fixed")`)]).toEqual([w, true]);
    }
  });

  test("the thin line of an estimate is a whisker with enough contrast against the page, in both themes, and the axis ends near the real finish", async () => {
    const a = app();
    const contrast = `(() => { const rgb = (c) => c.match(/[\\d.]+/g).slice(0, 3).map(Number); const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }; const t = document.querySelector(".gt-tail"); const cs = getComputedStyle(t); const bg = getComputedStyle(document.body).backgroundColor; const [l1, l2] = [lum(cs.backgroundColor), lum(bg)].sort((x, y) => y - x); return JSON.stringify({ h: t.getBoundingClientRect().height, ratio: (l1 + 0.05) / (l2 + 0.05), alpha: cs.backgroundColor.includes("rgba") }); })()`;
    for (const theme of ["light", "dark"] as const) {
      await a.width(1280, theme, 900);
      await a.go("#/plan", "simple");
      const r = JSON.parse(await a.str(contrast)) as { h: number; ratio: number; alpha: boolean };
      expect([theme, r.alpha, r.h]).toEqual([theme, false, 2]);
      expect([theme, r.ratio >= 3]).toEqual([theme, true]);
    }
    // Dec 8 to the end of March: the later pace's typical finish, not the 9-in-10 tail of Aug 1.
    expect(await a.num(`Number(document.querySelector(".gt").style.getPropertyValue("--steps"))`)).toBeLessThan(130);
    expect(await a.num(`document.querySelectorAll(".gt-tail.is-clipped").length`)).toBeGreaterThan(0);
  });

  test("Esc closes the details and puts focus on the row; Enter on a bar moves focus to the details; one tab stop in the chart", async () => {
    const a = app();
    await a.go("#/plan", "simple");
    await a.browser.evaluate(`document.querySelector('.gt-name[data-id="s:W2"]').focus()`);
    await a.browser.press("Enter");
    await a.waitFor(`!!document.querySelector(".gt-panel h2") && document.activeElement === document.querySelector(".gt-panel h2")`, "focus on the details heading");
    await a.browser.evaluate(`document.activeElement.blur()`);
    await a.browser.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await a.waitFor(`document.activeElement?.classList.contains("gt-name") && document.activeElement.dataset.id === "s:W2"`, "focus back on the row");
    expect(await a.num(`document.querySelectorAll('.gt-rows [tabindex="0"]').length`)).toBe(1);
    expect(await a.str(`document.querySelector(".gt-rows").getAttribute("aria-rowcount")`)).toMatch(/^\d+$/);
  });

  test("search, organisation, project and repository pages are gone (D7): no search box in the header, '/' only opens the Milestones filter, and their addresses say not found", async () => {
    const a = app();
    await a.go("#/", "advanced");
    expect(await a.num(`document.querySelectorAll("#gsearch, .hdr-search").length`)).toBe(0);
    await a.browser.evaluate(`document.body.focus(); document.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }))`);
    await Bun.sleep(150);
    // The one search the plan keeps is the filter on the Milestones page: / goes there and focuses it, and no page of its own exists.
    await a.waitFor(`location.hash === "#/milestones" && document.activeElement.id === "ms-filter"`, "the Milestones filter");
    for (const hash of ["#/search?q=F0-4", "#/demo", "#/orgs/demo/projects", "#/orgs/demo/projects/1", "#/demo/platform/issues"]) {
      await a.go(hash, "advanced");
      expect([hash, await a.str(`document.querySelector("#main h1").textContent`)]).toEqual([hash, "Not found"]);
    }
  });

  test("the written proposal is gone (D8): its addresses open the overview; the Map is a place of its own in Advanced (R5-28)", async () => {
    const a = app();
    for (const hash of ["#/proposal", "#/browse"]) {
      await a.go(hash, "advanced");
      expect([hash, await a.num(`document.querySelectorAll(".st-hero").length`)]).toEqual([hash, 1]);
    }
    for (const hash of ["#/map", "#/map/W1"]) {
      await a.go(hash, "advanced");
      expect([hash, await a.str("location.hash")]).toEqual([hash, hash]);
      expect([hash, await a.num(`document.querySelectorAll(".hdr-nav a[data-nav='map'][aria-current='page']").length`)]).toEqual([hash, 1]);
      expect([hash, await a.num(`document.querySelectorAll(".hdr-nav a[aria-current='page']").length`)]).toEqual([hash, 1]);
    }
    await a.go("#/map", "advanced");
    expect(await a.str(`document.querySelector("#main h1").textContent`)).toBe("Map");
    expect(await a.str(`document.querySelector(".hdr-nav a[data-nav='map']").getAttribute("href")`)).toBe("#/map");
    const picks = await a.str(`JSON.stringify([...document.querySelectorAll("#main .mp-pick a")].map((l) => l.getAttribute("href")))`);
    expect(JSON.parse(picks)).toContain("#/map/W1");
    for (const [hash, mode] of [["#/", "advanced"], ["#/outcome/W1", "advanced"], ["#/plan", "advanced"], ["#/review", "advanced"], ["#/map/W1", "advanced"], ["#/map/W1/01-alpha/A1", "advanced"], ["#/milestones", "advanced"], ["#/issue/00-workspace-foundation/F0-1", "advanced"]] as const) {
      await a.go(hash, mode);
      const links = await a.str(`[...document.querySelectorAll("a[href]")].map((l) => l.getAttribute("href")).filter((h) => /^#\\/(proposal|browse|search|orgs)(\\/|\\?|$)/.test(h)).join()`);
      expect([hash, links]).toEqual([hash, ""]);
    }
    // Switching to Simple on the Map leaves for the overview: Simple has no Map.
    await a.go("#/map", "advanced");
    await a.click(`[data-act="mode-set"][data-mode="simple"]`);
    await a.waitFor(`location.hash === "#/" && !!document.querySelector(".st-hero")`, "the overview after the switch to Simple");
    // Simple keeps its three places: no Map tab, no Browse.
    await a.go("#/", "simple");
    expect(await a.str(`document.querySelector(".hdr-nav").textContent`)).not.toMatch(/Map|Browse/);
  });

  test("a page that is not found does not offer the Advanced switch in Simple", async () => {
    const a = app();
    await a.go("#/issue/zz/yy", "simple");
    expect(await a.str(`document.querySelector("#main h1").textContent`)).toBe("Not found");
    expect(await a.num(`document.querySelectorAll(".tech-note").length`)).toBe(0);
  });
});

journeys("real input", () => {
  const app = suite();
  test("a Map card opens with a real mouse click, with motion on", async () => {
    const a = app();
    await a.browser.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    try {
      await a.go("#/outcome/W1", "advanced");
      await a.browser.mouseClick(`.st-adv-links a[href^="#/map/W1"]`);
      await a.waitFor(`location.hash.startsWith("#/map/W1")`, "the part opened");
      await a.waitFor(`!!document.querySelector(".mp-l1")`, "part drawn");
      // The zoom animation is 0.3 s; a person waits for it, and so does the test.
      await Bun.sleep(900);
      await a.browser.mouseClick(`.mp-tile .mp-tile-link`);
      await a.waitFor(`location.hash.startsWith("#/map/W1/")`, "the task group opened");
    } finally {
      await a.width(1280, "light", 800);
    }
  }, 60_000);
});
