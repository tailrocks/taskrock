// The journey harness: a real server (dev bundle) on a free port, over copies of the plan files and empty review stores in a
// temp folder, driven by headless Chrome. It never touches port 4173 or the real reviews*.json, and it cleans up after itself.
// Without Chrome (set CHROME_PATH) every journey suite is skipped with one line.
import { afterAll, afterEach, beforeAll, describe, expect } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createApp } from "../server/app";
import { loadConfig } from "../server/config";
import { chromePath, launch, viewport, type Browser } from "../scripts/cdp";

const ROOT = join(import.meta.dir, "..");
const CHROME = chromePath();
if (!CHROME) console.log("journeys skipped: Chrome not found (set CHROME_PATH to run them)");
/** `describe` for a browser journey suite: skipped when Chrome is missing. */
export const journeys = describe.skipIf(!CHROME);

export type Mode = "simple" | "advanced";
export interface AppOptions {
  /** Plan files to change before the server starts: path relative to the plan folder, new text. */
  readonly files?: Readonly<Record<string, string>>;
}

export interface App {
  readonly dir: string;
  readonly base: string;
  readonly browser: Browser;
  /** The review store file of a plan (default: the first). */
  store(ds?: string): string;
  /** Empty every review store. */
  reset(): Promise<void>;
  marks(ds?: string): Promise<Record<string, { status: string; comment: string; contentHash?: string }>>;
  asks(ds?: string): Promise<Record<string, { status: string; comment: string }>>;
  /** Open `hash` fresh (a new document) and wait until the page has drawn. */
  go(hash: string, mode?: Mode, ds?: string): Promise<void>;
  width(w: number, theme?: "light" | "dark", h?: number): Promise<void>;
  click(sel: string): Promise<void>;
  type(sel: string, text: string): Promise<void>;
  /** Evaluate an expression in the page; each reader checks the type of the answer. */
  str(expr: string): Promise<string>;
  num(expr: string): Promise<number>;
  bool(expr: string): Promise<boolean>;
  waitFor(expr: string, what?: string): Promise<void>;
  /** Rewrite a plan file of this run (path relative to the plan folder) through `fn`. */
  edit(file: string, fn: (text: string) => string): Promise<void>;
}

const READY = `!!document.querySelector("#main > *") && !document.querySelector("#main .loading") && !document.querySelector(".hdr-review")?.textContent?.includes("…")`;
const sleep = (ms: number): Promise<void> => Bun.sleep(ms);

/** Copy the plan files, start the server and the browser. `stop` removes everything it made. */
export async function startApp(o: AppOptions = {}): Promise<{ app: App; stop: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), "taskrock-journey-"));
  const plans = join(dir, "plans");
  const copy = (from: string, to: string): void => {
    mkdirSync(dirname(join(plans, to)), { recursive: true });
    cpSync(join(ROOT, from), join(plans, to));
  };
  copy("review.next.json", "review.next.json");
  copy("proposal.json", "proposal.json");
  copy("content/chainargos.json", "content/chainargos.json");
  copy("../schedule/schedule.json", "schedule.json");
  copy("../taskrock-proposal/review.json", "taskrock-review.json");
  copy("proposal-taskrock.json", "proposal-taskrock.json");
  for (const [f, text] of Object.entries(o.files ?? {})) await Bun.write(join(plans, f), text);
  const stores = { chainargos: join(dir, "reviews.json"), taskrock: join(dir, "reviews-taskrock.json") };
  const config = {
    datasets: [
      { id: "chainargos", name: "ChainArgos roadmap", review: "plans/review.next.json", proposal: "plans/proposal.json", content: "plans/content/chainargos.json", reviews: "reviews.json", schedule: "plans/schedule.json" },
      { id: "taskrock", name: "taskrock roadmap tooling", review: "plans/taskrock-review.json", proposal: "plans/proposal-taskrock.json", reviews: "reviews-taskrock.json" },
    ],
  };
  await Bun.write(join(dir, "config.json"), JSON.stringify(config));
  const server = await (async () => {
    const fetchApp = await createApp({ config: await loadConfig(join(dir, "config.json")), dev: true, log: () => undefined });
    return Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: fetchApp.fetch });
  })();
  const base = `http://127.0.0.1:${server.port}/`;
  const browser = await launch();
  await browser.addInitScript(`try { localStorage.setItem("review-tour-seen", "1"); const m = new URLSearchParams(location.search).get("mode"); if (m) localStorage.setItem("review-mode", m); } catch (e) {}`);
  await viewport(browser, 1280, "light", 800);
  const storeOf = (ds?: string): string => (ds === "taskrock" ? stores.taskrock : stores.chainargos);
  const readJson = async (path: string): Promise<unknown> => ((await Bun.file(path).exists()) ? Bun.file(path).json() : {});
  const app: App = {
    dir,
    base,
    browser,
    store: storeOf,
    reset: async () => {
      await Bun.write(stores.chainargos, "{}");
      await Bun.write(stores.taskrock, "{}");
    },
    marks: async (ds) => {
      const f = await readJson(storeOf(ds));
      const m = typeof f === "object" && f !== null && "marks" in f ? f.marks : f;
      return typeof m === "object" && m !== null ? Object.fromEntries(Object.entries(m)) : {};
    },
    asks: async (ds) => {
      const f = await readJson(storeOf(ds));
      const m = typeof f === "object" && f !== null && "asks" in f ? f.asks : {};
      return typeof m === "object" && m !== null ? Object.fromEntries(Object.entries(m)) : {};
    },
    go: async (hash, mode = "simple", ds) => {
      browser.label = hash;
      const q = `?mode=${mode}${ds ? `&ds=${ds}` : ""}&r=${Math.random()}`;
      await browser.send("Page.navigate", { url: `${base}${q}${hash}` });
      await browser.waitFor(READY, "render", 200);
      await sleep(100);
    },
    width: (w, theme = "light", h = 800) => viewport(browser, w, theme, h),
    click: async (sel) => void (await browser.evaluate(`document.querySelector(${JSON.stringify(sel)})?.click()`)),
    type: async (sel, text) => void (await browser.evaluate(`(() => { const t = document.querySelector(${JSON.stringify(sel)}); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event("input", { bubbles: true })); })()`)),
    str: async (expr) => String(await browser.evaluate(expr)),
    num: async (expr) => Number(await browser.evaluate(expr)),
    bool: async (expr) => (await browser.evaluate(expr)) === true,
    waitFor: (expr, what) => browser.waitFor(expr, what ?? expr, 100),
    edit: async (file, fn) => {
      const path = join(plans, file);
      await Bun.write(path, fn(await Bun.file(path).text()));
    },
  };
  return {
    app,
    stop: async () => {
      await browser.close();
      await server.stop(true);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** One server and one browser for a whole `journeys(...)` block; every test must end with no console error or exception. */
export function suite(o: AppOptions = {}): () => App {
  let running: Awaited<ReturnType<typeof startApp>> | null = null;
  beforeAll(async () => {
    running = await startApp(o);
  }, 60_000);
  afterEach(() => {
    const p = running?.app.browser.problems.splice(0) ?? [];
    expect(p).toEqual([]);
  });
  afterAll(async () => {
    await running?.stop();
    running = null;
  });
  return () => {
    if (!running) throw new Error("the journey app is not running");
    return running.app;
  };
}

/** Start the app, run `fn`, stop the app. */
export async function withApp<T>(o: AppOptions, fn: (app: App) => Promise<T>): Promise<T> {
  const { app, stop } = await startApp(o);
  try {
    return await fn(app);
  } finally {
    await stop();
  }
}
