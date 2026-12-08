// The shape of the code, kept by tests: the pure model never reaches into a view or the DOM, and no function is longer than a reader can hold.
import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = async (f: string): Promise<string> => Bun.file(join(ROOT, f)).text();

/** Modules that compute and decide, and are tested without a page: they import no view and touch no DOM. */
const PURE = ["groups", "facts", "cut", "dates", "diff", "targets", "gates", "labels", "hidden", "names", "applied", "plan-model"];
/** Modules that draw, or hold the page's state. */
const VIEWS = ["map", "gantt", "plan-view", "plan-events", "story", "review-ui", "review", "changes-ui", "cut-view", "issue", "issues", "main", "app-shell", "health-ui", "tour", "ui", "focus", "md", "mode", "sections", "map-edges", "handoff"];
const DOM = /\b(document|window|location|localStorage|HTMLElement|matchMedia|requestAnimationFrame)\b/;

const importsOf = (text: string): string[] => [...text.matchAll(/^import (?:type )?(?:[^'"]*? from )?"\.\/([\w-]+)"/gm)].map((m) => m[1] ?? "");

describe("import direction", () => {
  test("a pure module imports no view and uses no DOM", async () => {
    const bad: string[] = [];
    for (const name of PURE) {
      if (!(await Bun.file(join(ROOT, `src/${name}.ts`)).exists())) continue;
      const text = await read(`src/${name}.ts`);
      for (const dep of importsOf(text)) if (VIEWS.includes(dep)) bad.push(`${name} imports the view ${dep}`);
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      if (DOM.test(code)) bad.push(`${name} uses the DOM`);
    }
    expect(bad).toEqual([]);
  });
  test("the server never imports a module of the page that draws", async () => {
    const bad: string[] = [];
    for (const f of await Array.fromAsync(new Glob("server/**/*.ts").scan({ cwd: ROOT }))) {
      for (const m of (await read(f)).matchAll(/from "\.\.\/(?:\.\.\/)?src\/([\w-]+)"/g)) if (!["schema", "targets", "hidden"].includes(m[1] ?? "")) bad.push(`${f} imports src/${m[1]}`);
    }
    expect(bad).toEqual([]);
  });
});

/** Functions longer than this are split: `function name(...) {` and `const name = (...) => {` at the top of a line, counted to their closing brace. */
const MAX_LINES = 120;
describe("function length", () => {
  test(`no function in src/ or server/ is longer than ${MAX_LINES} lines`, async () => {
    const long: string[] = [];
    for (const f of await Array.fromAsync(new Glob("{src,server}/**/*.ts").scan({ cwd: ROOT }))) {
      const lines = (await read(f)).split("\n");
      lines.forEach((l, i) => {
        const m = /^(?:export )?(?:async )?function\*? (\w+)|^(?:export )?const (\w+)(?::[^=]+)? = (?:async )?(?:\([^)]*\)|\w+)(?:: [^=]+)? =>\s*\{$/.exec(l);
        if (!m) return;
        let depth = 0;
        for (let j = i; j < lines.length; j++) {
          const code = (lines[j] ?? "").replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\/(?:[^/\\\n]|\\.)+\/[gimsuy]*/g, "");
          for (const c of code) {
            if (c === "{") depth++;
            else if (c === "}") depth--;
          }
          if (depth <= 0 && (lines[j] ?? "").includes("}")) {
            if (j - i + 1 > MAX_LINES) long.push(`${f}:${i + 1} ${m[1] ?? m[2]} is ${j - i + 1} lines`);
            return;
          }
        }
      });
    }
    expect(long).toEqual([]);
  });
});

/** The boot file stays small: the header, the keys, the clicks and the polling live in app-shell.ts. */
describe("boot file size", () => {
  test("main.ts holds the boot and the routes, at most 400 lines", async () => {
    expect((await read("src/main.ts")).split("\n").length).toBeLessThanOrEqual(400);
  });
});
