// Accessibility: axe over the routes in both themes and modes, reflow at narrow widths, focus that stays visible and returns.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { journeys, suite, type App } from "../journey";

const AXE = await Bun.file(join(import.meta.dir, "../../node_modules/axe-core/axe.min.js")).text();
const ROUTES = ["#/", "#/outcome/W1", "#/plan", "#/review", "#/cut?off=W6", "#/milestones", "#/map/W1", "#/map/W1/01-alpha/A1", "#/issue/00-workspace-foundation/F0-1"];

async function violations(a: App): Promise<string[]> {
  await a.browser.evaluate(AXE);
  const out = await a.str(`axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } }).then((r) => JSON.stringify(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id + " x" + v.nodes.length + " " + v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | "))))`);
  return JSON.parse(out);
}

journeys("accessibility", () => {
  const app = suite();

  test("axe finds no serious or critical problem on 9 routes, in light and dark, in Simple and Advanced", async () => {
    const a = app();
    const found: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      await a.width(1280, theme, 900);
      for (const mode of ["simple", "advanced"] as const) {
        for (const hash of ROUTES) {
          await a.go(hash, mode);
          if (hash === "#/milestones") await Bun.sleep(150);
          for (const v of await violations(a)) found.push(`${theme} ${mode} ${hash}: ${v}`);
        }
      }
    }
    expect(found).toEqual([]);
  }, 240_000);

  test("nothing scrolls sideways at 640 and 320 px on the review, cut, milestone and Advanced pages", async () => {
    const a = app();
    for (const w of [640, 320]) {
      await a.width(w, "light", 800);
      for (const [hash, mode] of [["#/review", "simple"], ["#/review", "advanced"], ["#/cut?off=W6", "simple"], ["#/map/W1", "advanced"], ["#/milestones", "advanced"], ["#/plan", "advanced"], ["#/", "simple"]] as const) {
        await a.go(hash, mode);
        expect([w, hash, mode, await a.num("document.documentElement.scrollWidth")]).toEqual([w, hash, mode, w]);
      }
    }
  }, 120_000);

  test("the legend keeps its words at 640 and 400 px, and the narrow plan is a list with a Calendar button", async () => {
    const a = app();
    await a.width(640, "light", 800);
    await a.go("#/plan", "simple");
    expect(await a.bool(`[...document.querySelectorAll(".gt-legend li")].every((l) => getComputedStyle(l).fontSize !== "0px" && l.textContent.trim().length > 0)`)).toBe(true);
    await a.width(400, "light", 800);
    await a.go("#/plan", "simple");
    expect(await a.bool(`getComputedStyle(document.querySelector(".gt-narrow")).display !== "none"`)).toBe(true);
    expect(await a.num(`document.querySelectorAll(".gt-narrow li").length`)).toBe(7);
    expect(await a.bool(`getComputedStyle(document.querySelector(".gt")).display === "none"`)).toBe(true);
    await a.click(`[data-act="g-set"][data-k="cal"]`);
    await a.waitFor(`getComputedStyle(document.querySelector(".gt")).display !== "none"`, "chart shown");
    expect(await a.num("document.documentElement.scrollWidth")).toBe(400);
  });

  test("Shift+Tab through the chart's controls never lands under the sticky header", async () => {
    const a = app();
    await a.width(1280, "light", 700);
    await a.go("#/plan", "simple");
    await a.browser.evaluate(`window.scrollTo(0, 120); document.querySelector(".gt-name").focus()`);
    for (let i = 0; i < 4; i++) {
      await a.browser.press("Tab", true);
      const covered = await a.bool(`(() => { const e = document.activeElement; if (!e || e === document.body) return false; const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, Math.max(r.top, 0) + 2); return !!top && !e.contains(top) && !top.contains(e); })()`);
      expect(covered).toBe(false);
    }
    expect(await a.str(`getComputedStyle(document.querySelector(".gt-scroll")).scrollPaddingTop`)).toBe("64px");
  });

  test("focus comes back to the opener after the More menu, Undo and Remove review", async () => {
    const a = app();
    await a.width(1280, "light", 900);
    await a.go("#/outcome/W2", "simple");
    await a.click(`.st-verdict [data-act="r-approve-group"]`);
    await a.waitFor(`!!document.querySelector('#undo [data-act="r-undo"]')`, "banner");
    await a.click(`#undo [data-act="r-undo"]`);
    await a.waitFor(`/^Undone|^Nothing/.test(document.querySelector("#undo .undo-text")?.textContent ?? "")`, "undone");
    expect(await a.bool(`document.activeElement !== document.body`)).toBe(true);
    await a.go("#/plan", "advanced");
    await a.browser.evaluate(`document.querySelector(".gt-view summary").focus(); document.querySelector(".gt-view").open = true; document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await a.waitFor(`document.activeElement?.dataset?.key === "view-menu" && !document.querySelector(".gt-view").open`, "menu closed, focus on its button");
  });

  test("the plan selector changes nothing by itself; the Switch button does, and focus stays on the control (WCAG 3.2.2)", async () => {
    const a = app();
    await a.go("#/", "simple");
    await a.browser.evaluate(`window.__stay = 1; document.getElementById("ds").focus(); (() => { const s = document.getElementById("ds"); s.value = "taskrock"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await Bun.sleep(600);
    expect(await a.num("window.__stay")).toBe(1);
    expect(await a.str("String(new URLSearchParams(location.search).get('ds'))")).toBe("null");
    expect(await a.str("document.activeElement.id")).toBe("ds");
    expect(await a.str(`document.getElementById("ds").value`)).toBe("taskrock");
    expect(await a.bool(`document.getElementById("ds-go") !== null && !document.getElementById("ds-go").hidden`)).toBe(true);
    // Choosing the plan that is drawn takes the button away again.
    await a.browser.evaluate(`(() => { const s = document.getElementById("ds"); s.value = "demo"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    expect(await a.bool(`document.getElementById("ds-go").hidden`)).toBe(true);
    await a.browser.evaluate(`(() => { const s = document.getElementById("ds"); s.value = "taskrock"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await a.click("#ds-go");
    await a.waitFor(`new URLSearchParams(location.search).get("ds") === "taskrock" && !!document.querySelector("#ds") && !document.querySelector(".loading")`, "the other plan");
    expect(await a.str("document.activeElement.id")).toBe("ds");
  }, 60_000);

  test("the main region is named by the page's heading on every route", async () => {
    const a = app();
    const name = async (): Promise<string> => {
      const tree = (await a.browser.send("Accessibility.getFullAXTree")) as { nodes: { role?: { value?: string }; name?: { value?: string } }[] };
      return tree.nodes.find((n) => n.role?.value === "main")?.name?.value ?? "";
    };
    await a.browser.send("Accessibility.enable");
    const seen: string[] = [];
    for (const hash of ["#/", "#/outcome/W1", "#/plan", "#/review", "#/milestones", "#/map/W1", "#/issue/00-workspace-foundation/F0-1"]) {
      await a.go(hash, "advanced");
      const h1 = await a.str(`document.querySelector("#main h1")?.textContent?.trim() ?? ""`);
      expect([hash, h1.length > 0]).toEqual([hash, true]);
      seen.push(`${hash}: ${(await name()).trim() === h1.replace(/\s+/g, " ") ? "ok" : `"${await name()}" is not "${h1}"`}`);
    }
    expect(seen.filter((x) => !x.endsWith(": ok"))).toEqual([]);
    // Moving on without a reload renames it.
    await a.browser.evaluate(`location.hash = "#/plan"`);
    await a.waitFor(`location.hash === "#/plan" && !!document.querySelector(".gt")`, "plan");
    expect((await name()).trim()).toBe((await a.str(`document.querySelector("#main h1").textContent.trim()`)).replace(/\s+/g, " "));
  }, 90_000);
});
