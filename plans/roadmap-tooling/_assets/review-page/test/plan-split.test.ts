// The plan chart is three modules and an entry: a model that computes (no DOM, no view), the drawing, and the page's behaviour.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = async (name: string): Promise<string> => Bun.file(join(ROOT, `src/${name}.ts`)).text();

const FILES = ["gantt", "plan-model", "plan-view", "plan-events"] as const;
const DOM = /\b(document|window|location|localStorage|HTMLElement|matchMedia|requestAnimationFrame|CSS|ResizeObserver)\b/;
/** What the pure modules may import: data and words, never a module that draws or listens. */
const PURE_IMPORTS = ["ctx", "dates", "html", "labels", "mapdata", "model", "router", "schema"];
const importsOf = (text: string): string[] => [...text.matchAll(/^import (?:type )?(?:[^'"]*? from )?"\.\/([\w-]+)"/gm)].map((m) => m[1] ?? "");
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("the plan chart is split by what changes together", () => {
  test("no file is over 400 lines, and the entry is under 200", async () => {
    const sizes = Object.fromEntries(await Promise.all(FILES.map(async (f) => [f, (await read(f)).split("\n").length] as const)));
    expect(Object.entries(sizes).filter(([, n]) => n > 400)).toEqual([]);
    expect(sizes["gantt"]).toBeLessThan(200);
  });
  test("the model imports no view and names no DOM", async () => {
    const bad: string[] = [];
    for (const f of ["plan-model"]) {
      const text = await read(f);
      for (const dep of importsOf(text)) if (!PURE_IMPORTS.includes(dep)) bad.push(`${f} imports ${dep}`);
      const hit = DOM.exec(codeOf(text));
      if (hit) bad.push(`${f} names ${hit[0]}`);
    }
    expect(bad).toEqual([]);
  });
  test("the entry keeps its three names and holds no logic of its own", async () => {
    const mod = await import("../src/gantt");
    expect(Object.keys(mod).sort()).toEqual(["planAction", "planHrefFor", "planView"]);
    const text = codeOf(await read("gantt"));
    expect(text).not.toMatch(/\bdocument\b|\bnew Map\b|\.querySelector/);
  });
});
