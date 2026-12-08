// Browser-only modules (the sanitiser, focus, the map's lines) need a real DOM. This runs a piece of code against the real source in
// headless Chrome: the code is bundled with its imports, evaluated in a blank page, and what it returns (JSON) comes back.
// `bun test test/dom` runs these suites; `bun test` (the unit suite) never starts Chrome.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromePath, launch, type Browser } from "../../scripts/cdp";

const SRC = join(import.meta.dir, "..", "..", "src");
export const CHROME = chromePath();
if (!CHROME) console.log("DOM suites skipped: Chrome not found (set CHROME_PATH to run them)");

export interface DomPage {
  /** Run `body` (the text of an async function body) after `imports`, with `SRC` as the absolute path of src/. Its returned value comes back. */
  run<T>(imports: string, body: string): Promise<T>;
  close(): Promise<void>;
}

export async function domPage(): Promise<DomPage> {
  const browser: Browser = await launch();
  const dir = mkdtempSync(join(tmpdir(), "taskrock-dom-"));
  let n = 0;
  return {
    async run<T>(imports: string, body: string): Promise<T> {
      const entry = join(dir, `entry-${n++}.ts`);
      writeFileSync(entry, `${imports.replaceAll("SRC", JSON.stringify(SRC).slice(1, -1))}\n(window as unknown as { __r: Promise<unknown> }).__r = (async () => { ${body} })();\n`);
      const out = await Bun.build({ entrypoints: [entry], target: "browser" });
      const first = out.outputs[0];
      if (!out.success || !first) throw new Error(`bundle failed:\n${out.logs.join("\n")}`);
      await browser.send("Page.navigate", { url: "about:blank" });
      await browser.evaluate(await first.text());
      const r = await browser.evaluate("window.__r.then((v) => JSON.stringify(v === undefined ? null : v))");
      if (typeof r !== "string") throw new Error(`the page returned nothing: ${browser.problems.join("; ")}`);
      return JSON.parse(r) as T;
    },
    async close(): Promise<void> {
      await browser.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
