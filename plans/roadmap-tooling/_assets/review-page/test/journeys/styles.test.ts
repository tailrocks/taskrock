// What the style sheet must keep true for the controls and blocks the pages added in round 5, read as computed styles and boxes in a real
// browser. Each rule is checked by what a reader sees (a size, a place, a colour), so a rule that goes missing fails here.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite, type App } from "../journey";
import { contrast, over, parseColor, style } from "../support/colour";

interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
/** The boxes of the visible children of the first element matching `sel`. */
async function cells(a: App, sel: string): Promise<Box[]> {
  const json = await a.str(`JSON.stringify([...document.querySelector(${JSON.stringify(sel)}).children].filter((c) => !c.hidden).map((c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }))`);
  return JSON.parse(json) as Box[];
}
const box = async (a: App, sel: string): Promise<Box> => {
  const json = await a.str(`JSON.stringify((() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })())`);
  return JSON.parse(json) as Box;
};
const near = (x: number, y: number): boolean => Math.abs(x - y) <= 1.5;
const bannerText = `document.querySelector("#undo .undo-text")?.textContent ?? ""`;

journeys("style journeys", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
    await app().reset();
  });

  test("the three verdict controls of a part are three equal cells in one row; at 400 px Approve takes the whole row and the two Ask buttons share the next", async () => {
    const a = app();
    const trio = '.rv-wave[data-part="W2"] .rv-trio';
    await a.go("#/review", "simple");
    expect(await style(a, trio, "display")).toBe("grid");
    const wide = await cells(a, trio);
    expect(wide.length).toBe(3);
    expect(wide.every((c) => near(c.y, wide[0]?.y ?? 0) && near(c.w, wide[0]?.w ?? 0))).toBe(true);
    await a.width(400, "light", 800);
    await a.go("#/review", "simple");
    const t = await box(a, trio);
    const [approve, ask1, ask2] = await cells(a, trio);
    if (!approve || !ask1 || !ask2) throw new Error("three cells expected");
    expect(near(approve.w, t.w)).toBe(true);
    expect(ask1.y).toBeGreaterThan(approve.y + approve.h - 1);
    expect(near(ask1.y, ask2.y) && near(ask1.w, ask2.w) && ask2.x > ask1.x + ask1.w - 1).toBe(true);
    expect(await a.num("document.documentElement.scrollWidth")).toBeLessThanOrEqual(400);
  }, 60_000);

  test("an approved part's 'Approved.' line takes the first cell of the trio, flush left, on the part page and on the Review page", async () => {
    const a = app();
    await a.go("#/outcome/W2", "simple");
    await a.click(`.st-verdict [data-act="r-approve-group"]`);
    await a.waitFor(`/^Approved/.test(${bannerText})`, "the banner");
    for (const [route, trio] of [["#/outcome/W2", ".st-verdict .rv-trio"], ["#/review", '.rv-wave[data-part="W2"] .rv-trio']] as const) {
      await a.go(route, "simple");
      const t = await box(a, trio);
      const [first, ...rest] = await cells(a, trio);
      expect(rest.length).toBe(2);
      expect(await a.bool(`!!document.querySelector(${JSON.stringify(`${trio} > [data-done-for]:not([hidden])`)})`)).toBe(true);
      expect(await style(a, `${trio} > [data-done-for]`, "marginLeft")).toBe("0px");
      expect(near(first?.x ?? -1, t.x)).toBe(true);
    }
  }, 60_000);

  test("a held Approve and a Send request that waits for words read as off in both themes, and say why in small muted words", async () => {
    const a = app();
    for (const theme of ["light", "dark"] as const) {
      await a.reset();
      await a.width(1280, theme, 900);
      await a.go("#/outcome/W2", "simple");
      await a.click(`.st-verdict [data-act="r-ask"][data-status="change"]`);
      await a.waitFor(`document.getElementById("pdrawer").open`, "the drawer");
      const send = '#pdrawer [data-act="r-send"]';
      const page = parseColor(await style(a, "body", "backgroundColor"));
      const off = async (sel: string): Promise<void> => {
        expect(await style(a, sel, "opacity")).toBe("1");
        const bg = over(parseColor(await style(a, sel, "backgroundColor")), page);
        expect(contrast(parseColor(await style(a, sel, "color")), bg)).toBeGreaterThanOrEqual(4.5);
        expect(await style(a, sel, "cursor")).toBe("not-allowed");
      };
      await off(send);
      const sendBox = await box(a, send);
      const drawer = await box(a, "#pdrawer .pd-body");
      expect(drawer.x + drawer.w - (sendBox.x + sendBox.w)).toBeLessThan(40);
      expect(await style(a, "#pdrawer .pd-send", "justifyContent")).toMatch(/-end$/);
      await a.type("#pdrawer textarea.rv-comment", "Move this after Alpha.");
      await a.waitFor(`!document.querySelector('${send}').disabled`, "Send to turn on");
      expect(await style(a, send, "backgroundColor")).not.toBe(await style(a, "#pdrawer .pd-verdicts .btn", "backgroundColor"));
      await a.until(async () => (await a.asks())["wave/W2"]?.status === "change", "the request to be saved");
      await a.click(`#pdrawer [data-act="r-send"]`);
      await a.waitFor(`!document.getElementById("pdrawer").open`, "the drawer to close");
      await off('.st-verdict [data-act="r-approve-group"]');
      expect(await style(a, ".st-verdict .rv-held", "fontSize")).toBe("12px");
      // The sentence has a line of its own under the verdict's pill and counts.
      const held = await box(a, ".st-verdict .rv-held");
      const state = await box(a, ".st-verdict .rv-state");
      expect(held.w).toBeGreaterThan(state.w * 0.9);
    }
  }, 120_000);

  test("the Review page: the digest's Show full is a 24 px target and the unfinished-checks mark is neutral", async () => {
    const a = app();
    await a.go("#/review", "simple");
    expect((await box(a, ".rv-digest > summary")).h).toBeGreaterThanOrEqual(24);
    expect(await style(a, ".rv-digest > summary", "cursor")).toBe("pointer");
    expect(await style(a, ".rv-checks .wait .ic", "color")).toBe(await style(a, ".rv-ready .muted", "color"));
    await a.click(".rv-digest > summary");
    expect(await style(a, ".rv-digest code", "display")).toBe("block");
    expect(await a.num("document.documentElement.scrollWidth")).toBeLessThanOrEqual(1280);
  }, 60_000);

  test("a part page: group peeks are a muted second line, areas have a heading, Expand all is a row of links, and the closing verdict looks like the first", async () => {
    const a = app();
    await a.go("#/outcome/W1", "simple");
    expect(await style(a, "details.st-fold > summary .st-peek", "display")).toBe("block");
    expect(await style(a, "details.st-fold > summary .st-peek", "fontWeight")).toBe("400");
    expect(await style(a, "details.st-fold > summary .st-peek", "color")).toBe(await style(a, "#st-covers > p.muted", "color"));
    expect(await style(a, "h3.st-area", "fontSize")).toBe("14px");
    expect(await style(a, ".st-fold-all", "display")).toBe("flex");
    expect(await style(a, "details.st-fold > summary", "cursor")).toBe("pointer");
    const first = await style(a, ".st-verdict .rv-main", "alignItems");
    expect(first).toMatch(/-start$/);
    expect(await style(a, ".st-verdict-end .rv-main", "alignItems")).toBe(first);
  }, 60_000);

  test("an issue's embedded section opens as a block that scrolls inside the page, a code block's caption is quiet, and nothing widens the page", async () => {
    const a = app();
    const id = "01-alpha/A1-1";
    await a.edit("review.next.json", (text) => {
      const plan: { issues: { plan: string; key: string; sections: { heading: string; body: string }[] }[] } = JSON.parse(text);
      const task = plan.issues.find((i) => `${i.plan}/${i.key}` === id);
      if (!task) throw new Error("no task");
      task.sections.push({ heading: "Notes", body: "Run it:\n\n```sh SYSTEM-note\necho hi\n```\n" }, { heading: "Embedded from 07-example", body: `\`\`\`\`markdown\n| row | text |\n| --- | --- |\n${Array.from({ length: 60 }, (_, n) => `| row_${n} | ${"cell ".repeat(40)} |`).join("\n")}\n\`\`\`\`` });
      return JSON.stringify(plan);
    });
    for (const w of [400, 1280]) {
      await a.width(w, "light", 800);
      await a.go(`#/issue/${id}`, "advanced");
      expect(await style(a, "details.sec-embedded > summary", "cursor")).toBe("pointer");
      expect(await style(a, ".markdown > p:has(+ pre)", "fontSize")).toBe("12px");
      expect(await style(a, ".markdown > p:has(+ pre)", "color")).toBe(await style(a, ".muted", "color"));
      await a.browser.evaluate(`document.querySelector("details.sec-embedded").open = true`);
      const body = await box(a, ".sec-embedded-body");
      expect(body.h).toBeLessThanOrEqual(0.7 * 800 + 1);
      expect(await style(a, ".sec-embedded-body", "overflowY")).toBe("auto");
      expect(await a.num("document.documentElement.scrollWidth")).toBeLessThanOrEqual(w);
      // A table inside it keeps each word whole and scrolls sideways instead of breaking a word in the narrow first column.
      const lines = await a.num(`(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector(".sec-embedded-body td")); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; })()`);
      expect(lines).toBe(1);
    }
  }, 90_000);

  test("the Map's list of parts is a row per part with its colour, name and review state, and the owner key in the plan is as wide as the pace keys", async () => {
    const a = app();
    await a.go("#/map", "advanced");
    expect(await style(a, ".mp-picks", "listStyleType")).toBe("none");
    expect(await style(a, ".mp-pick", "display")).toBe("flex");
    expect(await style(a, ".mp-pick", "borderLeftWidth")).toBe("4px");
    expect(await style(a, ".mp-pick-name", "fontSize")).toBe("16px");
    expect(await style(a, ".mp-pick > a", "textDecorationLine")).toBe("none");
    expect(await a.num("document.querySelectorAll('.mp-pick').length")).toBeGreaterThan(1);
    await a.go("#/plan", "advanced");
    expect((await box(a, ".gt-owner-key")).w).toBeCloseTo((await box(a, ".gt-pace-key")).w, 0);
  }, 60_000);

  test("on the dated Plan the slower pace's preparation bar is an outline like the faster one's, while its work bar keeps the stripes", async () => {
    const a = app();
    // Part W2 is allowed only after W1, so its early work is drawn as preparation, apart from the move.
    await a.edit("content/demo.json", (text) => {
      const content: { story: { parts: Record<string, { waitsFor: string[] }> } } = JSON.parse(text);
      const part = content.story.parts["W2"];
      if (!part) throw new Error("no W2");
      part.waitsFor = ["W1"];
      return JSON.stringify(content);
    });
    await a.go("#/plan", "advanced");
    const prepSlow = ".gt.is-dated .gt-bar.is-prep.pace-1";
    const workSlow = ".gt.is-dated .gt-bar.pace-1:not(.is-prep)";
    expect(await a.bool(`!!document.querySelector(${JSON.stringify(prepSlow)})`)).toBe(true);
    expect(await style(a, prepSlow, "backgroundImage")).toBe("none");
    expect(await style(a, ".gt.is-dated .gt-bar.is-prep.pace-0", "backgroundImage")).toBe("none");
    expect(await style(a, workSlow, "backgroundImage")).toContain("repeating-linear-gradient");
  }, 60_000);
});
