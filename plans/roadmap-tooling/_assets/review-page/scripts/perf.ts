// Usage: bun scripts/perf.ts [base url]
// 1. Four budgets at 859 issues, on a private server it starts itself over copies of the test plan and an empty store (never a live one):
//    first content at 4x CPU under 350 ms, LCP on Slow 4G (4x CPU) under 2.2 s, one PUT that changes a mark (a real write: the status of 30
//    marks differs afterwards, checked in the store) with 859 marks stored under 5 ms, the store file under 500 KB. One budget missed is
//    exit code 1. The 5,000-issue plan is measured and printed, with no budget (R4-38): its six copies compress to one plan's bytes, so
//    it is a CPU figure only.
// 2. Boot time (from the page's own first-content probe) and plan-chart interaction latency (click to the second frame after the change),
//    at 1x and 4x CPU, with every task group open, by wave and by repository. An interaction is reported as "<= 2 frames" when it is
//    within two animation frames: the harness cannot resolve less, so a smaller number would claim a precision it does not have. Reads
//    only: it selects bars and toggles rows, no reviews. It runs on [base url], or on the private server when none is given.
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, MAX_REQUEST } from "../server/app";
import { loadConfig } from "../server/config";
import { PlanPayload, ReviewFile } from "../src/schema";
import { launch, viewport, type Browser } from "./cdp";

const ROOT = join(import.meta.dir, "..");
const DATA = join(ROOT, "test/data");

const ms = (v: unknown): number => (typeof v === "number" ? Math.round(v) : NaN);
/** Two animation frames at 60 Hz, and a few ms of jitter: below this an interaction is only "within two frames". */
const TWO_FRAMES_MS = 40;
const lat = (v: number): string => (v <= TWO_FRAMES_MS ? "<= 2 frames" : `${v} ms`);
/** The median of three runs: one run on a busy machine says little. */
async function median(run: () => Promise<unknown>): Promise<number> {
  const xs: number[] = [];
  for (let i = 0; i < 3; i++) xs.push(ms(await run()));
  return xs.sort((a, b) => a - b)[1] ?? NaN;
}
const ready = `!!document.querySelector("#main > *") && !document.querySelector("#main .loading")`;

/** Click an element and wait for the hash change it causes to be painted (two frames after its handler ran). */
const act = (sel: string): string => `new Promise((ok) => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return ok(-1);
  const t0 = performance.now();
  const done = () => requestAnimationFrame(() => requestAnimationFrame(() => ok(performance.now() - t0)));
  const before = location.hash;
  addEventListener("hashchange", done, { once: true });
  el.click();
  // An action that re-renders without a new address (a mode switch that keeps it) is done with the click.
  if (location.hash === before) { removeEventListener("hashchange", done); done(); }
})`;
const sync = (sel: string): string => `new Promise((ok) => { const el = document.querySelector(${JSON.stringify(sel)}); const t0 = performance.now(); el.click(); requestAnimationFrame(() => requestAnimationFrame(() => ok(performance.now() - t0))); })`;

/** The plan-chart interactions and the boot, at 1x and 4x CPU, on `base`. */
async function interactions(b: Browser, base: string): Promise<void> {
  for (const rate of [1, 4]) {
    await b.send("Emulation.setCPUThrottlingRate", { rate });
    const rows: string[] = [];
    // Boot: navigation start to the first page content, as the page's own MutationObserver probe saw it (the polling `waitFor` only quantises to 50 ms).
    const boots: number[] = [];
    for (let i = 0; i < 5; i++) {
      await b.send("Page.navigate", { url: `${base}?mode=simple&r=${Math.random()}#/` });
      await b.waitFor("window.__fc > 0", "first content", 400);
      boots.push(ms(await b.evaluate("window.__fc")));
    }
    rows.push(`boot to first content: ${middle(boots)} ms (median of 5)`);
    for (const by of ["wave", "repo"] as const) {
      await b.send("Page.navigate", { url: `${base}?mode=advanced#/plan${by === "repo" ? "?by=repo" : ""}` });
      await b.waitFor(ready, "plan", 400);
      // Every task group, from the data: the page draws only the rows in view, so their toggles are not all there.
      const open = await b.evaluate(`fetch("/data/plan.json").then((r) => r.json()).then((p) => {
        const repo = new Map(p.issues.map((i) => [i.plan + "/" + i.key, i.repo]));
        const kids = new Map();
        for (const i of p.issues) if (i.parent) kids.set(i.plan + "/" + i.parent, [...(kids.get(i.plan + "/" + i.parent) || []), i.plan + "/" + i.key]);
        const ids = new Set();
        for (const s of p.proposal.steps) for (const e of s.epics) {
          if ("${by}" === "wave") ids.add("e:" + s.phase + ":" + e.id);
          else for (const t of e.taskIds || kids.get(e.id) || []) ids.add("e:" + repo.get(t) + ":slice/" + s.phase + "/" + e.id);
        }
        return [...ids].join(",");
      })`);
      await b.send("Page.navigate", { url: `${base}?mode=advanced#/plan?${by === "repo" ? "by=repo&" : ""}open=${encodeURIComponent(String(open))}` });
      await b.waitFor(`${ready} && Number(document.querySelector(".gt").style.getPropertyValue("--rows")) > 300`, "all open", 400);
      const n = await b.evaluate(`document.querySelector(".gt").style.getPropertyValue("--rows") + " rows, " + document.querySelectorAll(".gt-row").length + " drawn, " + Math.round(document.getElementById("main").innerHTML.length / 1024) + " KB of HTML"`);
      // Select near the top, the middle and the end: scroll there first, as a viewer would.
      const sel: number[] = [];
      for (const at of [0, 0.5, 0.95]) {
        await b.evaluate(`new Promise((ok) => { const sc = document.querySelector(".gt-scroll"); sc.scrollTop = (sc.scrollHeight - sc.clientHeight) * ${at}; requestAnimationFrame(() => requestAnimationFrame(ok)); })`);
        sel.push(ms(await b.evaluate(act(`.gt-win .gt-row:nth-child(${at === 0 ? 5 : 20}) .gt-name`))));
      }
      const scroll = ms(await b.evaluate(`new Promise((ok) => { const sc = document.querySelector(".gt-scroll"); const t0 = performance.now(); sc.scrollTop = sc.scrollTop - 2000; requestAnimationFrame(() => requestAnimationFrame(() => ok(performance.now() - t0))); })`));
      const follow = await median(() => b.evaluate(act(".gt-panel .gt-links .btn-link")));
      const esc = await median(async () => {
        await b.evaluate(act(".gt-win .gt-row:nth-child(10) .gt-name"));
        return b.evaluate(`new Promise((ok) => { const t0 = performance.now(); addEventListener("hashchange", () => requestAnimationFrame(() => requestAnimationFrame(() => ok(performance.now() - t0))), { once: true }); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); })`);
      });
      const tog = await median(() => b.evaluate(act('.gt-row.lv-1 [data-act="g-tog"]')));
      const pair: number[][] = [];
      for (let i = 0; i < 3; i++) pair.push([ms(await b.evaluate(act('[data-act="mode-set"][data-mode="simple"]'))), ms(await b.evaluate(act('[data-act="mode-set"][data-mode="advanced"]')))]);
      const toSimple = pair.map((p) => p[0] ?? 0).sort((x, y) => x - y)[1];
      const toAdv = pair.map((p) => p[1] ?? 0).sort((x, y) => x - y)[1];
      rows.push(`plan by ${by}, all open (${String(n)}): select ${sel.map(lat).join("/")}, scroll 2000 px ${lat(scroll)}, follow a name ${lat(follow)}, Esc ${lat(esc)}, toggle a group ${lat(tog)}, to Simple ${lat(toSimple ?? NaN)}, to Advanced ${lat(toAdv ?? NaN)}`);
    }
    await b.send("Page.navigate", { url: `${base}?mode=simple#/plan` });
    await b.waitFor(ready, "plan", 400);
    rows.push(`plan, Simple default: select ${lat(await median(async () => { const t = await b.evaluate(act(".gt-row:nth-child(2) .gt-name")); await b.evaluate(act('.gt-panel [data-key="g-clear"]')); return t; }))}, open a part ${lat(await median(() => b.evaluate(act('.gt-row [data-act="g-tog"]'))))}`);
    await b.send("Page.navigate", { url: `${base}?mode=simple#/outcome/W1` });
    await b.waitFor(ready, "part", 400);
    rows.push(`theme switch ${lat(await median(() => b.evaluate(sync('[data-act="theme"]'))))}`);
    console.log(`CPU ${rate}x\n  ${rows.join("\n  ")}`);
  }
}

// ---- a private server
interface Private {
  readonly base: string;
  readonly dir: string;
  readonly store: string;
  readonly issues: number;
  stop(): Promise<void>;
}
/** The test plan (or `copies` clones of it under new plan names) served from the production bundle, over an empty store in a temp folder. */
async function privateServer(copies: number, dist: string): Promise<Private> {
  const dir = mkdtempSync(join(tmpdir(), "taskrock-perf-"));
  const src = ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json());
  const issues = Array.from({ length: copies }, (_, c) => {
    const rename = (p: string): string => (c === 0 ? p : `${p}-c${c}`);
    return src.issues.map((i) => ({ ...i, plan: rename(i.plan), cross_blocked_by: i.cross_blocked_by.map((x) => `${rename(x.split("/")[0] ?? "")}/${x.split("/").slice(1).join("/")}`) }));
  }).flat();
  const review = join(dir, "review.json");
  await Bun.write(review, JSON.stringify({ issues }));
  const store = join(dir, "reviews.json");
  const entry = { id: "perf", name: "perf", review, proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(DATA, "schedule.json"), reviews: store };
  await Bun.write(join(dir, "config.json"), JSON.stringify({ datasets: [entry] }));
  const app = await createApp({ config: await loadConfig(join(dir, "config.json")), dev: false, dist, log: () => undefined });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, maxRequestBodySize: MAX_REQUEST, fetch: app.fetch });
  return {
    base: `http://127.0.0.1:${server.port}/`,
    dir,
    store,
    issues: issues.length,
    stop: async () => {
      await server.stop(true);
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

// ---- budgets
const middle = (xs: readonly number[]): number => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)] ?? NaN;
/** What the page says about itself: when its first content was there (two frames after #main held a page) and its largest paint. */
const PROBE = `(() => {
  window.__fc = null; window.__lcp = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  const check = () => {
    if (window.__fc !== null || !document.querySelector("#main > *") || document.querySelector("#main .loading")) return;
    window.__fc = -1;
    requestAnimationFrame(() => requestAnimationFrame(() => { window.__fc = performance.now(); }));
  };
  new MutationObserver(check).observe(document, { childList: true, subtree: true });
})()`;
const SLOW_4G = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };
/** First content and LCP of a cold load of `url` at 4x CPU, median of `runs`; on Slow 4G when asked. */
async function coldLoads(b: Browser, url: string, runs: number, slow: boolean): Promise<{ first: number; lcp: number }> {
  await b.send("Network.enable");
  await b.send("Network.setCacheDisabled", { cacheDisabled: true });
  await b.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await b.send("Network.emulateNetworkConditions", slow ? SLOW_4G : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const first: number[] = [];
  const lcp: number[] = [];
  for (let i = 0; i < runs; i++) {
    await b.send("Page.navigate", { url: `${url}?mode=simple&cold=${Math.random()}#/` });
    await b.waitFor("window.__fc > 0", "first content", 400);
    await Bun.sleep(300);
    first.push(Number(await b.evaluate("window.__fc")));
    lcp.push(Number(await b.evaluate("window.__lcp")));
  }
  await b.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await b.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await b.send("Network.setCacheDisabled", { cacheDisabled: false });
  return { first: Math.round(middle(first)), lcp: Math.round(middle(lcp)) };
}
/**
 * Approve every issue, then change 30 of them one by one (approved to a question, with words): the median time of one PUT that really
 * writes the store with all the marks in it, and the store file's size. A PUT that repeats a mark the store already holds writes nothing, so
 * the status must differ; the run fails unless the store file was rewritten and 30 marks hold the new status afterwards.
 */
async function storeCost(p: Private): Promise<{ put: number; bytes: number; changed: number }> {
  const plan = PlanPayload.parse(await (await fetch(`${p.base}data/plan.json`)).json());
  const seen = Object.fromEntries(plan.issues.map((i) => [`${i.plan}/${i.key}`, i.hash]));
  const headers = { "content-type": "application/json", origin: new URL(p.base).origin };
  const bulk = await fetch(`${p.base}api/reviews`, { method: "POST", headers, body: JSON.stringify({ op: "approve", opId: "perf-budget-1", seen, base: Object.fromEntries(Object.keys(seen).map((id) => [id, null])) }) });
  if (!bulk.ok) throw new Error(`approve all: ${bulk.status} ${await bulk.text()}`);
  const marks = ((await (await fetch(`${p.base}api/reviews`)).json()) as { marks: Record<string, { updatedAt: number }> }).marks;
  const times: number[] = [];
  const storedAt = statSync(p.store).mtimeMs;
  for (const id of Object.keys(seen).slice(0, 30)) {
    const t0 = performance.now();
    const res = await fetch(`${p.base}api/reviews/${encodeURIComponent(id)}`, { method: "PUT", headers, body: JSON.stringify({ status: "question", comment: "perf budget", seen: seen[id], base: marks[id]?.updatedAt ?? null }) });
    times.push(performance.now() - t0);
    if (!res.ok) throw new Error(`PUT ${id}: ${res.status}`);
  }
  const after = ((await (await fetch(`${p.base}api/reviews`)).json()) as { marks: Record<string, { status: string }> }).marks;
  const changed = Object.values(after).filter((m) => m.status === "question").length;
  if (changed !== 30 || statSync(p.store).mtimeMs <= storedAt) throw new Error(`the budget PUTs did not write the store: ${changed} of 30 marks changed, file ${statSync(p.store).mtimeMs <= storedAt ? "not " : ""}rewritten`);
  return { put: Math.round(middle(times) * 10) / 10, bytes: statSync(p.store).size, changed };
}

interface Budget {
  readonly name: string;
  readonly value: number;
  readonly limit: number;
  readonly unit: string;
}
async function budgets(b: Browser, dist: string): Promise<boolean> {
  await b.addInitScript(PROBE);
  const small = await privateServer(1, dist);
  const rows: Budget[] = [];
  try {
    const fast = await coldLoads(b, small.base, 5, false);
    const slow = await coldLoads(b, small.base, 3, true);
    const store = await storeCost(small);
    rows.push({ name: "first content, 4x CPU, cold", value: fast.first, limit: 350, unit: "ms" }, { name: "LCP, 4x CPU, Slow 4G, cold", value: slow.lcp, limit: 2200, unit: "ms" }, { name: `one PUT that changes a mark (${store.changed} verified in the store), 859 marks stored, ${process.platform} ${process.arch}`, value: store.put, limit: 5, unit: "ms" }, { name: "store file with 859 marks", value: Math.round(store.bytes / 1024), limit: 500, unit: "KB" });
  } finally {
    await small.stop();
  }
  console.log(`Budgets at 859 issues`);
  for (const r of rows) console.log(`  ${r.value <= r.limit ? "ok  " : "OVER"} ${r.name}: ${r.value} ${r.unit} (limit ${r.limit})`);
  const big = await privateServer(6, dist);
  try {
    const fast = await coldLoads(b, big.base, 3, false);
    const slow = await coldLoads(b, big.base, 3, true);
    console.log(`For information, ${big.issues} issues (no budget; R4-38), CPU only: the copies compress to the bytes of one plan, so transfer time is not in these numbers. First content at 4x ${fast.first} ms, LCP on Slow 4G at 4x ${slow.lcp} ms`);
  } finally {
    await big.stop();
  }
  return rows.every((r) => r.value <= r.limit);
}

/** The production bundle of the code as it is now, in a temp folder (the server serves a built site). */
function buildSite(): string {
  const dist = join(mkdtempSync(join(tmpdir(), "taskrock-perf-dist-")), "dist");
  mkdirSync(dist, { recursive: true });
  const r = Bun.spawnSync(["bun", join(ROOT, "scripts/build.ts"), dist], { cwd: ROOT, stdout: "ignore", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`build failed: ${r.stderr.toString()}`);
  return dist;
}

const dist = buildSite();
const b = await launch();
await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("review-tour-seen", "1"); localStorage.setItem("review-mode", new URLSearchParams(location.search).get("mode") || "simple"); } catch (e) {}` });
// Motion on: Map view transitions and animations run, as for a person; tests that need a still page ask for reduced motion.
await viewport(b, 1280, "light", 900, true);
const ok = await budgets(b, dist);
const own = process.argv[2] ? null : await privateServer(1, dist);
await interactions(b, process.argv[2] ?? own?.base ?? "");
await own?.stop();
const heap = await b.send("Performance.enable").then(() => b.send("Performance.getMetrics"));
const used = typeof heap === "object" && heap !== null && "metrics" in heap && Array.isArray(heap.metrics) ? heap.metrics.find((m: { name: string }) => m.name === "JSHeapUsedSize") : null;
console.log(`JS heap ${used ? Math.round(used.value / 1048576) : "?"} MB`);
for (const p of b.problems) console.log(`PROBLEM ${p}`);
await b.close();
rmSync(join(dist, ".."), { recursive: true, force: true });
if (!ok) {
  console.log("A budget is over its limit.");
  process.exit(1);
}
