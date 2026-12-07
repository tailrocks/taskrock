// Usage: bun scripts/shoot-map.ts <base url> [out dir]
// Renders the map (#/map) in headless Chrome at 400, 700 and 1280 px, light and dark, at every zoom level.
// Saves map-*.png, and fails on console errors, page exceptions or horizontal overflow.
// Point it at a test server (REVIEWS_FILE=<scratch file> PORT=4180 bun server.ts): the review check writes a mark.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = process.argv[2] ?? "http://127.0.0.1:4180/";
const out = process.argv[3] ?? join(import.meta.dir, "..", "shots");
const chrome = process.env["CHROME"] ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
mkdirSync(out, { recursive: true });

interface Shot {
  readonly name: string;
  readonly hash: string;
  /** CSS selector to focus first (focus mode). */
  readonly focus?: string;
  /** The page must fit the viewport height. */
  readonly fits?: boolean;
}
const SHOTS: readonly Shot[] = [
  { name: "l0", hash: "#/map", fits: true },
  { name: "l0-focus", hash: "#/map", focus: '[data-node="W3"] .mp-node', fits: true },
  { name: "l0-mine", hash: "#/map?mine=1", fits: true },
  { name: "l1-w1", hash: "#/map/W1" },
  { name: "l1-w1-focus", hash: "#/map/W1", focus: ".mp-tile.is-route .mp-node" },
  { name: "l1-w1-all", hash: "#/map/W1?r=all" },
  { name: "l1-w0-card", hash: "#/map/W0?t=09-chain-data%2FC0-14" },
  { name: "l1-w3", hash: "#/map/W3" },
  { name: "l2-a2", hash: "#/map/W1/01-atlas/A2?t=01-atlas%2FA2-6" },
  { name: "l2-n4", hash: "#/map/W5/07-naming/N4", focus: ".mp-chip" },
];
const WIDTHS = [400, 700, 1280] as const;
const THEMES = ["light", "dark"] as const;

const profile = mkdtempSync(join(tmpdir(), "shoot-map-"));
const port = 9333 + Math.floor(Math.random() * 500);
const proc = Bun.spawn([chrome, "--headless=new", `--remote-debugging-port=${port}`, "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });

async function wsUrl(): Promise<string> {
  for (let i = 0; i < 50; i++) {
    try {
      const list: unknown = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (Array.isArray(list)) {
        for (const t of list) if (typeof t === "object" && t !== null && "type" in t && t.type === "page" && "webSocketDebuggerUrl" in t && typeof t.webSocketDebuggerUrl === "string") return t.webSocketDebuggerUrl;
      }
    } catch {
      /* Chrome is still starting */
    }
    await Bun.sleep(200);
  }
  throw new Error("Chrome did not start");
}

const ws = new WebSocket(await wsUrl());
await new Promise((ok) => ws.addEventListener("open", ok, { once: true }));
let seq = 0;
const pending = new Map<number, (v: unknown) => void>();
const problems: string[] = [];
let current = "";
ws.addEventListener("message", (ev) => {
  const msg: unknown = JSON.parse(String(ev.data));
  if (typeof msg !== "object" || msg === null) return;
  if ("id" in msg && typeof msg.id === "number") {
    pending.get(msg.id)?.("result" in msg ? msg.result : msg);
    pending.delete(msg.id);
  } else if ("method" in msg) {
    const params = "params" in msg ? JSON.stringify(msg.params).slice(0, 300) : "";
    if (msg.method === "Runtime.exceptionThrown") problems.push(`${current}: exception ${params}`);
    if (msg.method === "Runtime.consoleAPICalled" && params.includes('"type":"error"')) problems.push(`${current}: console.error ${params}`);
    if (msg.method === "Log.entryAdded" && params.includes('"level":"error"')) problems.push(`${current}: log ${params}`);
  }
});
function send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((ok) => pending.set(id, ok));
}
async function evaluate(expression: string): Promise<unknown> {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return typeof r === "object" && r !== null && "result" in r && typeof r.result === "object" && r.result !== null && "value" in r.result ? r.result.value : undefined;
}
async function waitFor(expression: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if ((await evaluate(expression)) === true) return;
    await Bun.sleep(100);
  }
  throw new Error(`${current}: timed out waiting for ${expression}`);
}

await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
const report: string[] = [];
for (const theme of THEMES) {
  for (const width of WIDTHS) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: width < 700 });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }] });
    for (const s of SHOTS) {
      current = `${s.name}-${width}-${theme}`;
      await send("Page.navigate", { url: `${base}${s.hash}` });
      await waitFor(`document.querySelector(".mp, .blankslate") !== null && document.readyState === "complete"`);
      await evaluate("document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))");
      if (s.focus) {
        // Hover the node: focus events do not fire in a headless window without focus.
        const at = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(s.focus)})?.getBoundingClientRect(); return r ? [r.left + r.width / 2, r.top + Math.min(20, r.height / 2)] : null; })()`);
        if (Array.isArray(at) && typeof at[0] === "number" && typeof at[1] === "number") await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1] });
        else problems.push(`${current}: nothing matches ${s.focus}`);
      }
      await Bun.sleep(150);
      const m = await evaluate(`(() => {
        const w = innerWidth, wide = [...document.querySelectorAll("#main *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > w + 1 || r.left < -1) && getComputedStyle(e).position !== "fixed"; }).slice(0, 3).map((e) => e.className || e.tagName);
        return { sw: document.documentElement.scrollWidth, w, sh: document.documentElement.scrollHeight, h: innerHeight, wide, theme: document.documentElement.dataset.theme };
      })()`);
      if (typeof m !== "object" || m === null || !("sw" in m) || !("w" in m) || !("sh" in m) || !("h" in m) || !("wide" in m)) throw new Error(`${current}: no metrics`);
      const { sw, w, sh, h, wide } = m;
      if (typeof sw === "number" && typeof w === "number" && sw > w) problems.push(`${current}: horizontal overflow ${sw} > ${w} (${JSON.stringify(wide)})`);
      if (s.fits && typeof sh === "number" && typeof h === "number" && sh > h) problems.push(`${current}: needs scrolling (${sh} > ${h})`);
      const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: !s.fits && !s.focus });
      if (typeof shot !== "object" || shot === null || !("data" in shot) || typeof shot.data !== "string") throw new Error(`${current}: no screenshot`);
      const file = join(out, `map-${current}.png`);
      await Bun.write(file, Buffer.from(shot.data, "base64"));
      report.push(`${file} (${w}x${sh})`);
    }
  }
}

// One review round trip through the UI: Approve on W1 from the big picture, then read the store back.
current = "review";
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `${base}#/map` });
await waitFor(`document.querySelector('[data-rv-id="wave/W1"] [data-status="approved"]') !== null`);
await evaluate(`document.querySelector('[data-rv-id="wave/W1"] [data-status="approved"]').click()`);
await waitFor(`fetch("/api/reviews").then((r) => r.json()).then((j) => j["wave/W1"]?.status === "approved")`);
const pressed = await evaluate(`document.querySelector('[data-rv-id="wave/W1"] [data-status="approved"]').getAttribute("aria-pressed")`);
const progress = await evaluate(`document.getElementById("mp-progress").textContent.replace(/\\s+/g, " ").trim()`);
if (pressed !== "true") problems.push(`review: Approve is not pressed after the click (${String(pressed)})`);
report.push(`review: wave/W1 saved as approved; progress line: ${String(progress)}`);

// Zoom with motion on, then the keys: Esc goes up, y toggles Your tasks, arrows move between boxes, Esc closes a card.
current = "keys";
const key = (k: string, code: number): Promise<unknown> => send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: code, ...(k.length === 1 ? { text: k } : {}) });
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
await evaluate(`document.querySelector('[data-node="W1"] .mp-node').click()`);
await waitFor(`location.hash === "#/map/W1" && document.querySelector(".mp-l1 [data-zoom-head]") !== null`);
await Bun.sleep(500);
const zoomed = await evaluate(`document.querySelector("[data-zoom-head]").style.getPropertyValue("view-transition-name")`);
report.push(`zoom: W1 opened with a view transition (${zoomed === "mp-zoom" ? "header tagged mp-zoom" : "NOT tagged"})`);
if (zoomed !== "mp-zoom") problems.push("keys: the zoom transition did not run");
await evaluate("document.activeElement.blur()");
await key("Escape", 27);
await waitFor(`location.hash === "#/map" && document.querySelector(".mp-l0") !== null`);
await key("y", 89);
await waitFor(`location.hash === "#/map?mine=1" && document.querySelector('.mp-lens[aria-pressed="true"]') !== null`);
await evaluate(`document.querySelector('[data-node="W0"] .mp-node').focus()`);
await key("ArrowRight", 39);
const moved = await evaluate(`document.activeElement.closest("[data-node]")?.dataset.node`);
if (moved !== "W1") problems.push(`keys: ArrowRight moved to ${String(moved)}, not W1`);
await send("Page.navigate", { url: `${base}#/map/W0?t=09-chain-data%2FC0-14` });
await waitFor(`document.querySelector(".mp-card") !== null`);
await key("Escape", 27);
await waitFor(`location.hash === "#/map/W0" && document.querySelector(".mp-card") === null`);
report.push("keys: Esc up a level, y toggles Your tasks, ArrowRight moves W0 to W1, Esc closes the card");

ws.close();
proc.kill();
await proc.exited;
rmSync(profile, { recursive: true, force: true });
console.log(report.join("\n"));
if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("\nNo console errors, no horizontal overflow, big picture fits one screen.");
