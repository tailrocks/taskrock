// Computed styles in a real browser: what the style sheet must keep true (contrast, sizes, overflow, a sticky header that does not eat a small window).
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite } from "../journey";
import { contrast, over, parseColor, style } from "../support/colour";

journeys("layout journeys", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
    await app().reset();
  });

  test("a link in the Undo toast is white, underlined and readable on the toast, in both themes", async () => {
    const a = app();
    for (const theme of ["light", "dark"] as const) {
      await a.reset();
      await a.width(1280, theme, 900);
      await a.go("#/outcome/W2", "simple");
      await a.click(`.st-verdict [data-act="r-approve-group"]`);
      await a.waitFor(`/^Approved/.test(document.querySelector("#undo .undo-text")?.textContent ?? "")`, "the banner");
      await a.browser.evaluate(`document.querySelector("#undo .undo-text").insertAdjacentHTML("beforeend", ' <a id="z-link" href="#/review">Look at them</a>')`);
      const fg = parseColor(await style(a, "#undo a", "color"));
      const bg = parseColor(await style(a, "#undo", "backgroundColor"));
      expect(contrast(fg, over(bg, [255, 255, 255, 1]))).toBeGreaterThanOrEqual(4.5);
      expect(await style(a, "#undo a", "textDecorationLine")).toContain("underline");
    }
  }, 90_000);

  test("the Undo banner closes by itself at 400 px, so it does not stay over the list", async () => {
    const a = app();
    await a.width(400, "dark", 800);
    await a.go("#/outcome/W2", "simple");
    await a.click(`.st-verdict [data-act="r-approve-group"]`);
    await a.waitFor(`!document.querySelector("#undo").hidden`, "the banner");
    // The pointer rests on the Approve button; the banner holds while the pointer is on it, so move away first.
    await a.browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    await a.browser.waitFor(`document.querySelector("#undo").hidden`, "the banner to close by itself", 300);
  }, 60_000);

  test("a changed word is highlighted against its line, readable, in both themes", async () => {
    const a = app();
    const id = "01-alpha/A1-1";
    await a.serverMark(id, "approved", "");
    await a.edit("review.next.json", (text) => {
      const plan: { issues: { title: string; plan: string; key: string }[] } = JSON.parse(text);
      const task = plan.issues.find((i) => `${i.plan}/${i.key}` === id);
      if (!task) throw new Error("no task");
      task.title += " (edited)";
      return JSON.stringify(plan);
    });
    for (const theme of ["light", "dark"] as const) {
      await a.width(1280, theme, 900);
      await a.go("#/review", "simple");
      await a.waitFor(`!!document.querySelector('[data-first-change="${id}"] mark.chg-w')`, "the changed word");
      const word = `[data-first-change="${id}"] mark.chg-w`;
      const page = parseColor(await style(a, "body", "backgroundColor"));
      const bg = over(parseColor(await style(a, word, "backgroundColor")), page);
      expect(contrast(bg, page)).toBeGreaterThan(1.15);
      expect(contrast(parseColor(await style(a, word, "color")), bg)).toBeGreaterThanOrEqual(4.5);
      expect(Number(await style(a, word, "fontWeight"))).toBeGreaterThanOrEqual(600);
      // Added and removed lines mark their words in their own colour, and keep the text readable.
      await a.click(`.chg [data-act="r-changes"]`);
      await a.waitFor(`!!document.querySelector(".chg-lines .chg-w")`, "the diff words");
      for (const kind of ["chg-add", "chg-del"]) {
        const sel = `.${kind} .chg-w`;
        if (!(await a.bool(`!!document.querySelector(${JSON.stringify(sel)})`))) continue;
        const line = over(parseColor(await style(a, `.${kind}`, "backgroundColor")), page);
        const mark = over(parseColor(await style(a, sel, "backgroundColor")), line);
        expect(contrast(mark, line)).toBeGreaterThan(1.1);
        expect(contrast(parseColor(await style(a, sel, "color")), mark)).toBeGreaterThanOrEqual(4.5);
      }
    }
  }, 90_000);

  test("long unbroken words never push a page wider than the window", async () => {
    const a = app();
    const A = "01-alpha/A1-1";
    const B = "01-alpha/A1-2";
    await a.edit("review.next.json", (text) => {
      const plan: { issues: { title: string; milestone: string; plan: string; key: string }[] } = JSON.parse(text);
      for (const i of plan.issues) {
        const id = `${i.plan}/${i.key}`;
        if (id === A) i.title = "T".repeat(400);
        if (id === A || id === B) i.milestone = "M".repeat(120);
      }
      return JSON.stringify(plan);
    });
    const routes = ["#/", "#/review", `#/issue/${A}`, `#/issue/${B}`, "#/milestones", "#/outcome/W1", `#/${"x".repeat(3000)}`];
    for (const w of [400, 1280]) {
      await a.width(w, "light", 900);
      for (const mode of ["simple", "advanced"] as const) {
        for (const r of routes) {
          await a.go(r, mode);
          const wide = await a.num("document.documentElement.scrollWidth");
          expect(`${w} ${mode} ${r.slice(0, 40)} ${wide <= w ? "fits" : wide}`).toBe(`${w} ${mode} ${r.slice(0, 40)} fits`);
        }
      }
    }
  }, 180_000);

  test("the header does not stick in a very narrow or a very short window, and the bars below it do not leave a gap", async () => {
    const a = app();
    await a.go("#/", "simple");
    expect(await style(a, ".gh-header", "position")).toBe("sticky");
    for (const [w, h] of [[320, 256], [1280, 400], [480, 800]] as const) {
      await a.width(w, "light", h);
      await a.go("#/", "simple");
      expect(`${w}x${h} ${await style(a, ".gh-header", "position")}`).toBe(`${w}x${h} static`);
      expect(await a.str(`document.documentElement.style.getPropertyValue("--hdr-h")`)).toBe("0px");
    }
    await a.width(1280, "light", 900);
    await a.go("#/", "simple");
    expect(await style(a, ".gh-header", "position")).toBe("sticky");
    expect(await a.str(`document.documentElement.style.getPropertyValue("--hdr-h")`)).not.toBe("0px");
  }, 60_000);

  test("an empty request marks its box invalid in the error colour", async () => {
    const a = app();
    await a.go("#/issue/01-alpha/A1-1", "advanced");
    await a.click('[data-act="r-verdict"][data-status="change"]');
    await a.waitFor(`!!document.querySelector('textarea.rv-comment[aria-invalid="true"]')`, "the box to be marked invalid");
    const border = parseColor(await style(a, "textarea.rv-comment", "borderTopColor"));
    const danger = parseColor(await a.str(`(() => { const e = document.createElement("i"); e.style.color = "var(--danger)"; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; })()`));
    expect(border.slice(0, 3)).toEqual(danger.slice(0, 3));
  }, 60_000);

  test("a decision card keeps its map link a 24 px target, and the year line has room above its numbers", async () => {
    const a = app();
    await a.go("#/", "advanced");
    expect(await a.num(`document.querySelector(".rv-gate-main .muted > a").getBoundingClientRect().height`)).toBeGreaterThanOrEqual(24);
    const lead = `.st-year .st-lead`;
    if (await a.bool(`!!document.querySelector(${JSON.stringify(lead)})`)) {
      expect(await style(a, lead, "marginTop")).toBe("4px");
      expect(await style(a, lead, "marginBottom")).toBe("8px");
    }
  }, 60_000);
});
