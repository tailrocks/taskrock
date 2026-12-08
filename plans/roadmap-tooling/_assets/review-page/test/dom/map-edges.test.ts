// The map's lines: drawn between boxes only where they cross no other box; a focused box lights what it needs and unlocks.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CHROME, domPage, type DomPage } from "./harness";

let page: DomPage;
beforeAll(async () => {
  if (CHROME) page = await domPage();
});
afterAll(async () => {
  if (CHROME) await page.close();
});

/** Three boxes in a row (a, b, c) and a canvas around them; `layout` and the links are the test's. */
const SETUP = `
  document.body.innerHTML = '<div class="mp-note"></div><div id="root"><div class="mp-canvas" style="position:relative;width:900px;height:200px"><svg class="mp-edges"></svg>' +
    '<div data-node="a" style="position:absolute;left:0;top:60px;width:100px;height:60px"></div>' +
    '<div data-node="b" style="position:absolute;left:300px;top:60px;width:100px;height:60px"></div>' +
    '<div data-node="c" style="position:absolute;left:600px;top:60px;width:100px;height:60px"></div></div></div>';
  const root = document.getElementById("root");
  const paths = () => [...root.querySelectorAll("svg.mp-edges path[class]")].map((p) => p.getAttribute("class"));
  const graph = (over) => ({ base: [], links: new Map(), layout: "cols", selected: null, note: () => ({ value: "" }), ...over });
`;

describe.skipIf(!CHROME)("map lines", () => {
  test("a line between neighbours is drawn; one that would run through a box between them is not", async () => {
    const r = await page.run<{ clear: string[]; blocked: string[] }>(
      'import { wireCanvas } from "SRC/map-edges";',
      `${SETUP}
      wireCanvas(root, graph({ base: [{ from: "a", to: "b", kind: "route" }] }));
      const clear = paths();
      wireCanvas(root, graph({ base: [{ from: "a", to: "c", kind: "route" }] }));
      return { clear, blocked: paths() };`,
    );
    expect(r.clear).toEqual(["e-route"]);
    expect(r.blocked).toEqual([]);
  });
  test("in a flow layout every link is a straight line, even across a box", async () => {
    const r = await page.run<string[]>('import { wireCanvas } from "SRC/map-edges";', `${SETUP} wireCanvas(root, graph({ layout: "flow", base: [{ from: "a", to: "c", kind: "seq" }] })); return paths();`);
    expect(r).toEqual(["e-seq"]);
  });
  test("a selected box lights what it needs and unlocks, and a line is drawn to each that is clear", async () => {
    const r = await page.run<{ focus: string[]; lit: string[]; edges: string[] }>(
      'import { wireCanvas } from "SRC/map-edges";',
      `${SETUP}
      wireCanvas(root, graph({ selected: "b", links: new Map([["a", new Map([["b", 1]])], ["b", new Map([["c", 1]])]]) }));
      const cls = (id) => root.querySelector('[data-node="' + id + '"]').className;
      return { focus: [cls("b")], lit: [cls("a"), cls("c")], edges: paths() };`,
    );
    expect(r.focus[0]).toContain("is-focus");
    expect(r.lit[0]).toContain("is-lit");
    expect(r.lit[1]).toContain("is-lit");
    expect(r.edges.sort()).toEqual(["e-need", "e-unlock"]);
  });
});
