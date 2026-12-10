// Usage: bun scripts/shoot-reference.ts <base url> [out dir]
// The screenshots of the reference: every level of the map (plan, part, area when the plan has one, task-group board), a selected block with its side panel, the task-group dialog, a task card,
// an issue page, Plan and Review. Light and dark, 1440 and 390 px. The addresses are found by following the page's own links.
// Run it against `bun server.ts --config reference.config.json --port <n>`. It clicks only blocks, never a review control.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, viewport, type Browser } from "./cdp";

const base = process.argv[2] ?? "http://127.0.0.1:4185/";
const out = process.argv[3] ?? join(import.meta.dir, "..", "screenshots");
mkdirSync(out, { recursive: true });

const READY = `!!document.querySelector("#main > *") && !document.querySelector("#main .loading") && document.fonts.status === "loaded" && !!document.querySelector(".zv, .mp, .gh, .rv, main")`;
const b: Browser = await launch();
await b.addInitScript(`try { localStorage.setItem("review-tour-seen", "1"); localStorage.setItem("review-mode", "advanced"); } catch (e) {}`);

async function open(hash: string, width: number, theme: "light" | "dark"): Promise<void> {
  await viewport(b, width, theme, width < 700 ? 844 : 900);
  await b.send("Page.navigate", { url: `${base}${hash}` });
  await b.waitFor(READY, `the page of ${hash}`, 200);
  await Bun.sleep(700);
}
async function strings(expression: string): Promise<string[]> {
  const raw = await b.evaluate(`JSON.stringify(${expression})`);
  return typeof raw === "string" ? (JSON.parse(raw) as string[]) : [];
}
/** The addresses of the blocks of the canvas now on screen, from its list view (which holds the same blocks). */
async function links(hash: string): Promise<string[]> {
  await open(`${hash}${hash.includes("?") ? "&" : "?"}view=list`, 1440, "light");
  const hrefs = await strings(`[...document.querySelectorAll(".zl-item .zb-link")].map((a) => a.getAttribute("href"))`);
  return hrefs.map((h) => h.split("?")[0] ?? h);
}
const first = <T>(xs: readonly T[], what: string): T => {
  const x = xs[0];
  if (x === undefined) throw new Error(`nothing to shoot for ${what}`);
  return x;
};
const depth = (h: string): number => h.split("/").length;

const parts = await links("#/");
const part = first(parts.filter((h) => depth(h) === 3), "a part with a canvas");
const below = await links(part);
const area = below.find((h) => depth(h) === 4) ?? null;
const groups = area ? await links(area) : below;
const group = first(groups.filter((h) => depth(h) === 5), "a task group");
const dialog = `${area ?? part}?open=${encodeURIComponent(group.replace("#/map/", "group/"))}`;
await open(group, 1440, "light");
const task = first(await strings(`[document.querySelector("a[data-t]")?.getAttribute("href") ?? ""]`).then((x) => x.filter((h) => h !== "")), "a task card");
const card = `${dialog}&t=${task.split("?t=")[1] ?? ""}`;
await open(card, 1440, "light");
const issue = first(await strings(`[...document.querySelectorAll('a[href^="#/issue/"]')].map((a) => a.getAttribute("href")?.split("?")[0] ?? "")`), "an issue link");

interface Shot {
  readonly name: string;
  readonly hash: string;
  /** A real click on this selector after the page is drawn (a block, to select it). */
  readonly click?: string;
}
const shots: Shot[] = [
  { name: "map-1-plan", hash: "#/" },
  { name: "map-2-part", hash: part },
  ...(area ? [{ name: "map-3-area", hash: area }] : []),
  { name: "map-3-group-board", hash: group },
  { name: "map-selected-panel", hash: part, click: ".zn-block .zb-counts" },
  { name: "task-group-dialog", hash: dialog },
  { name: "task-card", hash: card },
  { name: "issue-page", hash: issue },
  { name: "plan", hash: "#/plan" },
  { name: "review", hash: "#/review" },
];

const problems: string[] = [];
for (const shot of shots) {
  for (const width of [1440, 390]) {
    for (const theme of ["light", "dark"] as const) {
      const file = `${shot.name}-${width}-${theme}`;
      b.label = file;
      await open(shot.hash, width, theme);
      if (shot.click) {
        await b.mouseClick(shot.click);
        await Bun.sleep(500);
      }
      await b.screenshot(join(out, `${file}.png`));
      if ((await b.evaluate(`document.documentElement.scrollWidth > innerWidth + 1`)) === true) problems.push(`${file}: the page scrolls sideways`);
    }
  }
}
await b.close();
for (const p of [...problems, ...b.problems]) console.log(`PROBLEM ${p}`);
console.log(`${shots.length * 4} shots in ${out}`);
if (problems.length + b.problems.length > 0) process.exit(1);
