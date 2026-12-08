// The journey harness: a real server (dev bundle) on a free port, over copies of the plan files and empty review stores in a
// temp folder, driven by headless Chrome. It never touches port 4173 or the real reviews*.json, and it cleans up after itself.
// Without Chrome (set CHROME_PATH) every journey suite is skipped with one line.
import { afterAll, afterEach, beforeAll, describe, expect } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createApp } from "../server/app";
import { loadDataset } from "../server/data";
import { loadConfig } from "../server/config";
import { chromePath, launch, viewport, type Browser } from "../scripts/cdp";

const DATA = join(import.meta.dir, "data");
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
  /** The digest of the plan this run serves: what a result file or a check file names to say it is about this version. */
  readonly digest: string;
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
  /** Errors this test provokes on purpose (a refused write, a dead network): they are not problems. */
  allow(pattern: RegExp): void;
  /** Wait until `check` is true: the store files change a moment after the page says so. */
  until(check: () => Promise<boolean>, what?: string): Promise<void>;
  /** Cut the page off the network (or reconnect it). */
  offline(on: boolean): Promise<void>;
  /** Another tab's write: a mark saved straight to the server, as the page would send it. */
  serverMark(id: string, status: string, comment: string, ds?: string): Promise<void>;
  /** Rewrite a plan file of this run (path relative to the plan folder) through `fn`. */
  edit(file: string, fn: (text: string) => string): Promise<void>;
}

const READY = `!!document.querySelector("#main > *") && !document.querySelector("#main .loading") && !document.querySelector("#main .rv-skeleton") && !document.querySelector(".hdr-review")?.textContent?.includes("…")`;
const sleep = (ms: number): Promise<void> => Bun.sleep(ms);
const allowed: RegExp[] = [];

/** Copy the plan files, start the server and the browser. `stop` removes everything it made. */
export async function startApp(o: AppOptions = {}): Promise<{ app: App; stop: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), "taskrock-journey-"));
  const plans = join(dir, "plans");
  const copy = (from: string): void => {
    mkdirSync(dirname(join(plans, from)), { recursive: true });
    cpSync(join(DATA, from), join(plans, from));
  };
  for (const f of ["review.next.json", "proposal.json", "content/demo.json", "schedule.json", "taskrock-review.json", "proposal-taskrock.json"]) copy(f);
  // A result file names the version of the plan it is about: `@DIGEST@` in a file is the digest of this run's plan.
  const digest = (await loadDataset({ id: "demo", name: "c", review: join(plans, "review.next.json"), proposal: join(plans, "proposal.json"), content: join(plans, "content/demo.json"), reviews: join(dir, "digest-probe.json"), schedule: null, waves: null, plan: null, check: null, applied: null })).digest;
  for (const [f, text] of Object.entries(o.files ?? {})) await Bun.write(join(plans, f), text.replaceAll("@DIGEST@", digest));
  const stores = { demo: join(dir, "reviews.json"), taskrock: join(dir, "reviews-taskrock.json") };
  const config = {
    datasets: [
      // The optional files a test may add (applied.json: what `taskrock apply` wrote; check.json: `taskrock check --json`) are named in the config only when it brings them.
      { id: "demo", name: "demo roadmap", review: "plans/review.next.json", proposal: "plans/proposal.json", content: "plans/content/demo.json", reviews: "reviews.json", schedule: "plans/schedule.json", ...(o.files?.["applied.json"] !== undefined ? { applied: "plans/applied.json" } : {}), ...(o.files?.["check.json"] !== undefined ? { check: "plans/check.json" } : {}) },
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
  // Two meters every test can read: how many times #main was filled, and the layout shift of the page (CLS).
  await browser.addInitScript(`window.__mainFills = 0; window.__cls = 0; try { new MutationObserver(function (ms) { for (var i = 0; i < ms.length; i++) if (ms[i].target.id === "main" && ms[i].addedNodes.length > 0) window.__mainFills++; }).observe(document, { childList: true, subtree: true }); new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { if (!e.hadRecentInput) window.__cls += e.value; }); }).observe({ type: "layout-shift", buffered: true }); } catch (e) {}`);
  // A test can move the page's clock: localStorage["test-clock"] = an ISO time makes new Date() and Date.now() answer with it.
  await browser.addInitScript(`(function () { try { var c = localStorage.getItem("test-clock"); if (!c) return; var fixed = new Date(c).getTime(); var D = Date; function F() { if (!(this instanceof F)) return new D(fixed).toString(); return arguments.length === 0 ? new D(fixed) : new (Function.prototype.bind.apply(D, [null].concat([].slice.call(arguments))))(); } F.prototype = D.prototype; F.now = function () { return fixed; }; F.parse = D.parse; F.UTC = D.UTC; window.Date = F; } catch (e) {} })();`);
  await viewport(browser, 1280, "light", 800);
  const storeOf = (ds?: string): string => (ds === "taskrock" ? stores.taskrock : stores.demo);
  const readJson = async (path: string): Promise<unknown> => ((await Bun.file(path).exists()) ? Bun.file(path).json() : {});
  const app: App = {
    dir,
    base,
    browser,
    digest,
    store: storeOf,
    reset: async () => {
      await Bun.write(stores.demo, "{}");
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
    allow: (pattern) => void allowed.push(pattern),
    until: async (check, what = "a condition") => {
      for (let i = 0; i < 60; i++) {
        if (await check()) return;
        await sleep(50);
      }
      throw new Error(`timed out waiting for ${what}`);
    },
    offline: async (on) => {
      await browser.send("Network.enable");
      await browser.send("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    },
    serverMark: async (id, status, comment, ds) => {
      const q = ds ? `?ds=${ds}` : "";
      const plan: unknown = await (await fetch(`${base}data/plan.json${q}`)).json();
      const issues = typeof plan === "object" && plan !== null && "issues" in plan && Array.isArray(plan.issues) ? plan.issues : [];
      const hit = issues.find((i: unknown) => typeof i === "object" && i !== null && "plan" in i && "key" in i && `${String(i.plan)}/${String(i.key)}` === id);
      const seen = typeof hit === "object" && hit !== null && "hash" in hit ? hit.hash : undefined;
      const cur: unknown = await (await fetch(`${base}api/reviews${q}`)).json();
      const mark = typeof cur === "object" && cur !== null && "marks" in cur && typeof cur.marks === "object" && cur.marks !== null ? Reflect.get(cur.marks, id) : undefined;
      const prev = typeof mark === "object" && mark !== null && "updatedAt" in mark ? mark.updatedAt : null;
      const res = await fetch(`${base}api/reviews/${encodeURIComponent(id)}${q}`, { method: "PUT", headers: { "content-type": "application/json", origin: new URL(base).origin }, body: JSON.stringify({ status, comment, seen, base: prev }) });
      if (!res.ok) throw new Error(`serverMark ${id}: ${res.status} ${await res.text()}`);
    },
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
    const p = (running?.app.browser.problems.splice(0) ?? []).filter((x) => !allowed.some((re) => re.test(x)));
    allowed.length = 0;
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
