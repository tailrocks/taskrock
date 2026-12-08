// The reviews' P0 and P1 repros, replayed in headless Chrome against a managed server (test/journey.ts).
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite } from "../journey";

journeys("core journeys", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 800);
    await app().reset();
  });

  test("tour: every lit section is on screen, and Esc stays on the overview in Simple", async () => {
    const a = app();
    const misses: string[] = [];
    for (let n = 1; n <= 8; n++) {
      await a.go(`#/?tour=${n}`);
      await Bun.sleep(250);
      const r = await a.str(`(() => { const e = document.querySelector(".tour-hl"); if (!e) return "none"; const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight ? "in" : "out:" + Math.round(r.top) + " y=" + scrollY; })()`);
      if (r !== "in" && r !== "none") misses.push(`step ${n} ${r}`);
    }
    expect(misses).toEqual([]);
    await a.go("#/?tour=2");
    await a.browser.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await Bun.sleep(300);
    expect(await a.str("location.hash")).toBe("#/");
    expect(await a.str("document.documentElement.dataset.mode")).toBe("simple");
  }, 60_000);

  test("Simple part: Approve, Ask for change and Ask a question sit side by side; Ask for change opens the comment box", async () => {
    const a = app();
    await a.go("#/outcome/W1");
    const buttons = await a.str(`[...document.querySelectorAll(".st-verdict .rv-btns > .btn")].map((e) => e.textContent.trim()).join("|")`);
    expect(buttons).toMatch(/^Approve.*\|Ask for change\|Ask a question$/);
    await a.click(`.st-verdict [data-status="change"]`);
    await Bun.sleep(400);
    expect(await a.bool(`document.getElementById("pdrawer").open`)).toBe(true);
  });

  test("the map icons are upright and no page scrolls sideways at 400 px in Advanced", async () => {
    const a = app();
    await a.go("#/map/W1", "advanced");
    expect(await a.str(`getComputedStyle(document.querySelector(".mp-ic svg")).transform`)).toBe("none");
    for (const ds of [undefined, "taskrock"] as const) {
      await a.width(400, "light", 800);
      await a.go("#/plan", "advanced", ds);
      expect(await a.num("document.documentElement.scrollWidth")).toBe(400);
    }
  });

  test("a mode switch keeps your place; Plan keeps its selection", async () => {
    const a = app();
    const A = "01-alpha/A1-1";
    await a.go(`#/plan?sel=${encodeURIComponent(`t:${A}`)}&open=${encodeURIComponent("e:W1:01-alpha/A1")}`, "advanced");
    await a.click(`[data-act="mode-set"][data-mode="simple"]`);
    await Bun.sleep(400);
    expect(decodeURIComponent(await a.str("location.hash"))).toContain("sel=a:W1:Alpha");
    expect(await a.bool(`!!document.querySelector('.gt-name[aria-pressed="true"]')`)).toBe(true);
    await a.go("#/map/W3", "advanced");
    await a.click(`[data-act="mode-set"][data-mode="simple"]`);
    await Bun.sleep(400);
    expect(await a.str("location.hash")).toBe("#/outcome/W3");
  });

  test("focus stays on the control after Collapse all; following a name in the panel focuses its row", async () => {
    const a = app();
    await a.go("#/plan", "advanced");
    // Collapse all lives in the View menu: after it is used the menu closes and focus is on the menu's own button, not on the page.
    for (const key of ["set:all"]) {
      await a.browser.evaluate(`document.querySelector(".gt-view").open = true; document.querySelector('[data-key="${key}"]').focus(); document.querySelector('[data-key="${key}"]').click()`);
      await Bun.sleep(400);
      expect(await a.str(`document.activeElement?.dataset?.key`)).toBe("view-menu");
    }
    await a.go(`#/plan?sel=${encodeURIComponent("s:W2")}`, "simple");
    await a.click(".gt-panel .gt-links .btn-link");
    await Bun.sleep(400);
    expect(await a.bool(`document.activeElement?.classList.contains("gt-name") && document.activeElement.getAttribute("aria-pressed") === "true"`)).toBe(true);
  });

  test("plan rows carry no addresses", async () => {
    const a = app();
    await a.go("#/plan", "advanced");
    expect(await a.num(`document.querySelectorAll("#main [data-href]").length`)).toBe(0);
  });

  test("every route loads with no console error and no sideways scroll at 400 px", async () => {
    const a = app();
    await a.width(400, "light", 800);
    for (const ds of [undefined, "taskrock"] as const) {
      for (const mode of ["simple", "advanced"] as const) {
        for (const hash of ["#/", "#/plan", "#/review", "#/cut?off=W3", ...(mode === "advanced" ? ["#/map/W1", "#/milestones"] : [])]) {
          await a.go(hash, mode, ds);
          expect([hash, mode, ds, await a.num("document.documentElement.scrollWidth")]).toEqual([hash, mode, ds, 400]);
        }
      }
    }
  }, 120_000);

  test("races A, B, C: the later verdict wins, a removed review stays removed, two comments both save", async () => {
    const a = app();
    const A = "01-alpha/A1-1";
    await a.go("#/issue/00-workspace-foundation/F0-1", "advanced");
    const id = await a.str(`document.querySelector("[data-review-for]").dataset.reviewFor`);
    await a.click(`.review-box [data-status="change"]`);
    await a.type(`.review-box textarea.rv-comment`, "please change X");
    await a.click(`.review-box [data-status="question"]`);
    await Bun.sleep(1200);
    expect((await a.marks())[id]).toMatchObject({ status: "question", comment: "please change X" });
    await a.type(`.review-box textarea.rv-comment`, "more");
    await a.click(`.review-box [data-act="r-clear"]`);
    await Bun.sleep(1200);
    expect((await a.marks())[id]).toBeUndefined();
    await a.reset();
    await a.go(`#/map/W1/01-alpha/A1?t=${encodeURIComponent(A)}`, "advanced");
    await a.click(`.mp-card [data-status="change"]`);
    await Bun.sleep(200);
    await a.type(`#pdrawer textarea.rv-comment`, "comment for A");
    await a.browser.evaluate(`document.getElementById("pdrawer").close()`);
    await a.go("#/issue/00-workspace-foundation/F0-1", "advanced");
    await a.click(`.review-box [data-status="change"]`);
    await a.type(`.review-box textarea.rv-comment`, "comment for B");
    await Bun.sleep(1200);
    const c = await a.marks();
    expect([c[A]?.comment, c[id]?.comment]).toEqual(["comment for A", "comment for B"]);
  }, 60_000);
});
