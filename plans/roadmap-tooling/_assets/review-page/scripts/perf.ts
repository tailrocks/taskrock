// Usage: bun scripts/perf.ts <base url>
// Boot time and plan-chart interaction latency (click to the second frame after the change), at 1x and 4x CPU,
// with every task group open, by wave and by repository. Reads only: it selects bars and toggles rows, no reviews.
import { launch, viewport } from "./cdp";

const base = process.argv[2] ?? "http://127.0.0.1:4392/";
const b = await launch();
await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("review-tour-seen", "1"); localStorage.setItem("review-mode", new URLSearchParams(location.search).get("mode") || "simple"); } catch (e) {}` });
await viewport(b, 1280, "light");
const ms = (v: unknown): number => (typeof v === "number" ? Math.round(v) : NaN);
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

for (const rate of [1, 4]) {
  await b.send("Emulation.setCPUThrottlingRate", { rate });
  const rows: string[] = [];
  // Boot: navigation start to the first page content.
  const boots: number[] = [];
  for (let i = 0; i < 3; i++) {
    await b.send("Page.navigate", { url: `${base}?mode=simple&r=${Math.random()}#/` });
    await b.waitFor(ready, "boot", 400);
    boots.push(ms(await b.evaluate(`performance.getEntriesByType("navigation")[0] ? performance.now() : 0`)));
  }
  rows.push(`boot to first content: ${Math.min(...boots)} ms`);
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
    rows.push(`plan by ${by}, all open (${String(n)}): select ${sel.join("/")} ms, scroll 2000 px ${scroll} ms, follow a name ${follow} ms, Esc ${esc} ms, toggle a group ${tog} ms, to Simple ${toSimple} ms, to Advanced ${toAdv} ms`);
  }
  await b.send("Page.navigate", { url: `${base}?mode=simple#/plan` });
  await b.waitFor(ready, "plan", 400);
  rows.push(`plan, Simple default: select ${await median(async () => { const t = await b.evaluate(act(".gt-row:nth-child(2) .gt-name")); await b.evaluate(act('.gt-panel [data-key="g-clear"]')); return t; })} ms, open a part ${await median(() => b.evaluate(act('.gt-row [data-act="g-tog"]')))} ms`);
  await b.send("Page.navigate", { url: `${base}?mode=simple#/outcome/W1` });
  await b.waitFor(ready, "part", 400);
  rows.push(`theme switch ${await median(() => b.evaluate(sync('[data-act="theme"]')))} ms`);
  console.log(`CPU ${rate}x\n  ${rows.join("\n  ")}`);
}
const heap = await b.send("Performance.enable").then(() => b.send("Performance.getMetrics"));
const used = typeof heap === "object" && heap !== null && "metrics" in heap && Array.isArray(heap.metrics) ? heap.metrics.find((m: { name: string }) => m.name === "JSHeapUsedSize") : null;
console.log(`JS heap ${used ? Math.round(used.value / 1048576) : "?"} MB`);
for (const p of b.problems) console.log(`PROBLEM ${p}`);
await b.close();
