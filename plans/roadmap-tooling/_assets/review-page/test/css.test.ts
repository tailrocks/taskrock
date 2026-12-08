// app.css is read by people, so it must stay one definition per selector, with no class nobody uses.
import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";
import { classesOf, parseCss } from "./css";

const ROOT = join(import.meta.dir, "..");
const CSS = await Bun.file(join(ROOT, "app.css")).text();
const RULES = parseCss(CSS);

/**
 * Classes the code builds by joining a word to a value, so no source file spells them out. `template` is the text of the
 * template in `file` that builds them; the test fails when that text is gone, so an entry cannot outlive its code.
 */
const BUILT: readonly { readonly file: string; readonly template: string; readonly classes: readonly string[] }[] = [
  { file: "src/ui.ts", template: 'rv-pill rv-${status}', classes: ["rv-approved", "rv-change", "rv-question"] },
  { file: "src/ui.ts", template: "kind-${k.toLowerCase()}", classes: ["kind-initiative", "kind-epic", "kind-task"] },
  { file: "src/issue.ts", template: "btn v-${s}", classes: ["v-approved", "v-change", "v-question"] },
  { file: "src/map-edges.ts", template: 'class="e-${e.kind}"', classes: ["e-seq", "e-route", "e-dep", "e-need", "e-unlock"] },
  { file: "src/map-edges.ts", template: 'class="mk-${k}"', classes: ["mk-seq", "mk-route", "mk-dep", "mk-need", "mk-unlock"] },
  { file: "src/story.ts", template: "st-y-${y.kind}", classes: ["st-y-now", "st-y-fits", "st-y-stretch", "st-y-later"] },
  { file: "src/story.ts", template: "st-pn-${dir}", classes: ["st-pn-next"] },
  { file: "src/changes-ui.ts", template: "chg-${l.kind}", classes: ["chg-add", "chg-del"] },
  { file: "src/health-ui.ts", template: "hs-${c.status}", classes: ["hs-pass", "hs-warn", "hs-fail"] },
  { file: "src/plan-view.ts", template: "lv-${r.level}", classes: ["lv-0", "lv-1", "lv-2"] },
  { file: "src/plan-view.ts", template: "m-${mark}", classes: ["m-sel", "m-both", "m-up", "m-up1", "m-down", "m-down1"] },
  { file: "src/plan-view.ts", template: "pace-${k}", classes: ["pace-1"] },
];

const sources = async (): Promise<Map<string, string>> => {
  const names = [...new Glob("src/**/*.ts").scanSync({ cwd: ROOT }), "index.html"];
  return new Map(await Promise.all(names.map(async (f) => [f, await Bun.file(join(ROOT, f)).text()] as const)));
};
const mentions = (text: string, cls: string): boolean => new RegExp(`(?<![\\w-])${cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text);

describe("app.css classes", () => {
  test("every class has a user in src/ or index.html, or a template that builds it", async () => {
    const files = await sources();
    const all = [...files.values()].join("\n");
    const built = new Set(BUILT.flatMap((b) => b.classes));
    const dead = [...new Set(RULES.flatMap((r) => classesOf(r.selector)))].filter((c) => !built.has(c) && !mentions(all, c));
    expect(dead).toEqual([]);
  });

  test("every template in the allowlist still exists, and each class it lists is still styled", async () => {
    const files = await sources();
    const styled = new Set(RULES.flatMap((r) => classesOf(r.selector)));
    const stale = BUILT.flatMap((b) => [...(files.get(b.file)?.includes(b.template) ? [] : [`${b.file} no longer holds ${b.template}`]), ...b.classes.filter((c) => !styled.has(c)).map((c) => `${c} is not styled in app.css`)]);
    expect(stale).toEqual([]);
  });

  test("a selector is defined once per media context", () => {
    const seen = new Map<string, number>();
    for (const r of RULES) {
      for (const s of r.selector.split(/,(?![^(]*\))/).map((x) => x.trim())) {
        const key = `${r.context || "top level"}: ${s}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
    }
    expect([...seen].filter(([, n]) => n > 1).map(([k]) => k)).toEqual([]);
  });

  test("there is one :root rule per theme, and no work-in-progress labels", () => {
    expect(RULES.filter((r) => r.selector === ":root").length).toBe(1);
    expect(RULES.filter((r) => r.selector === ':root[data-theme="dark"]').length).toBe(1);
    expect(CSS.match(/\bround \d|this pass/gi) ?? []).toEqual([]);
  });

  test("!important appears once, with its reason on the same line", () => {
    const lines = CSS.split("\n").filter((l) => l.includes("!important"));
    expect(lines.length).toBeLessThanOrEqual(1);
    for (const l of lines) expect(l).toMatch(/\/\*.+\*\//);
  });
});
