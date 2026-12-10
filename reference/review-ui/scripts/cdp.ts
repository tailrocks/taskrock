// A small Chrome DevTools Protocol client for the browser scripts (shots, perf, journeys). Headless Chrome, one tab.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";

export interface Browser {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  evaluate(expression: string): Promise<unknown>;
  waitFor(expression: string, what?: string, tries?: number): Promise<void>;
  /** Console errors, browser log errors (CSP violations, failed loads) and page exceptions seen so far. */
  readonly problems: string[];
  /** Run `fn` for every DevTools event of this method (after it is enabled by the caller). */
  on(method: string, fn: (params: Record<string, unknown>) => void): void;
  /** Run `source` before any script of every later document. */
  addInitScript(source: string): Promise<void>;
  /** A real key press (not a synthetic DOM event): `key` as in KeyboardEvent.key, e.g. "Tab". */
  press(key: string, shift?: boolean): Promise<void>;
  /** A real mouse click (move, press, release through the input pipeline) at the centre of the first element matching `selector`. */
  mouseClick(selector: string): Promise<void>;
  /** A PNG of the viewport, written to `path`. */
  screenshot(path: string): Promise<void>;
  label: string;
  close(): Promise<void>;
}

const CHROME_DEFAULTS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

/** The Chrome to drive: CHROME_PATH (or CHROME), else the first macOS or Linux default that exists; null when there is none. */
export function chromePath(): string | null {
  const set = process.env["CHROME_PATH"] ?? process.env["CHROME"];
  if (set) return existsSync(set) ? set : null;
  return CHROME_DEFAULTS.find((p) => existsSync(p)) ?? null;
}

/** The browsers this process started and has not closed, with their profile folders. A run that ends early (an exit, Ctrl-C, a kill signal) takes them with it, so no page outlives the server it polls. */
const running = new Map<Subprocess, string>();
const reap = (): void => {
  for (const [p, profile] of running) {
    p.kill("SIGKILL");
    rmSync(profile, { recursive: true, force: true });
  }
  running.clear();
};
process.on("exit", reap);
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) {
  process.on(signal, () => {
    reap();
    process.exit(code);
  });
}

/**
 * The DevTools port of the Chrome that owns `profile`. Chrome is asked for port 0 and writes the port it got to <profile>/DevToolsActivePort,
 * so the number can only come from this browser: a port picked at random could belong to another run's browser, and its page (polling a server
 * that is gone) would be driven as if it were ours.
 */
async function devtoolsPort(profile: string, proc: Subprocess): Promise<number> {
  for (let i = 0; i < 150; i++) {
    if (proc.exitCode !== null) throw new Error(`Chrome exited with code ${proc.exitCode} before it opened DevTools`);
    try {
      const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
      if (Number.isInteger(port) && port > 0) return port;
    } catch {
      /* Chrome has not written it yet */
    }
    await Bun.sleep(100);
  }
  throw new Error("Chrome did not say which DevTools port it opened");
}

export async function launch(): Promise<Browser> {
  const chrome = chromePath();
  if (!chrome) throw new Error("Chrome not found: set CHROME_PATH");
  const profile = mkdtempSync(join(tmpdir(), "taskrock-cdp-"));
  const proc = Bun.spawn([chrome, "--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });
  running.set(proc, profile);
  let port: number;
  try {
    port = await devtoolsPort(profile, proc);
  } catch (e) {
    proc.kill("SIGKILL");
    running.delete(proc);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    throw e;
  }
  let url = "";
  for (let i = 0; i < 60 && !url; i++) {
    try {
      const list: unknown = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (Array.isArray(list)) for (const t of list) if (typeof t === "object" && t !== null && "type" in t && t.type === "page" && "webSocketDebuggerUrl" in t && typeof t.webSocketDebuggerUrl === "string") url = t.webSocketDebuggerUrl;
    } catch {
      /* Chrome is still starting */
    }
    if (!url) await Bun.sleep(200);
  }
  if (!url) throw new Error("Chrome did not start");
  const ws = new WebSocket(url);
  await new Promise((ok) => ws.addEventListener("open", ok, { once: true }));
  let seq = 0;
  const pending = new Map<number, (v: unknown) => void>();
  const handlers = new Map<string, ((params: Record<string, unknown>) => void)[]>();
  const KEYS: Record<string, { code: string; vk: number }> = { Tab: { code: "Tab", vk: 9 }, Escape: { code: "Escape", vk: 27 }, Enter: { code: "Enter", vk: 13 }, ArrowLeft: { code: "ArrowLeft", vk: 37 }, ArrowRight: { code: "ArrowRight", vk: 39 }, ArrowDown: { code: "ArrowDown", vk: 40 }, ArrowUp: { code: "ArrowUp", vk: 38 } };
  const b: Browser = {
    problems: [],
    label: "",
    on(method, fn) {
      handlers.set(method, [...(handlers.get(method) ?? []), fn]);
    },
    async addInitScript(source) {
      await b.send("Page.addScriptToEvaluateOnNewDocument", { source });
    },
    async press(key, shift = false) {
      const k = KEYS[key];
      if (!k) throw new Error(`press: unknown key ${key}`);
      const base = { key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers: shift ? 8 : 0 };
      // Enter carries text, as a typed key does, so that it activates a focused button the way a real key press does.
      await b.send("Input.dispatchKeyEvent", key === "Enter" ? { type: "keyDown", text: "\r", ...base } : { type: "rawKeyDown", ...base });
      await b.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    },
    async mouseClick(selector) {
      const r = await b.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; let r = e.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) { e.scrollIntoView({ block: "center" }); r = e.getBoundingClientRect(); } return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()`);
      if (typeof r !== "string") throw new Error(`mouseClick: nothing matches ${selector}`);
      const [x, y] = JSON.parse(r);
      await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    },
    async screenshot(path) {
      const r = await b.send("Page.captureScreenshot", { format: "png" });
      if (typeof r === "object" && r !== null && "data" in r && typeof r.data === "string") await Bun.write(path, Buffer.from(r.data, "base64"));
      else throw new Error("screenshot failed");
    },
    send(method, params = {}) {
      const id = ++seq;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((ok) => pending.set(id, ok));
    },
    async evaluate(expression) {
      const r = await b.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (typeof r === "object" && r !== null && "exceptionDetails" in r) b.problems.push(`${b.label}: evaluate threw ${JSON.stringify(r.exceptionDetails).slice(0, 300)}`);
      return typeof r === "object" && r !== null && "result" in r && typeof r.result === "object" && r.result !== null && "value" in r.result ? r.result.value : undefined;
    },
    async waitFor(expression, what = expression, tries = 100) {
      for (let i = 0; i < tries; i++) {
        if ((await b.evaluate(expression)) === true) return;
        await Bun.sleep(50);
      }
      b.problems.push(`${b.label}: timed out waiting for ${what}`);
    },
    async close() {
      ws.close();
      proc.kill();
      await proc.exited;
      running.delete(proc);
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
  ws.addEventListener("message", (ev) => {
    const msg: unknown = JSON.parse(String(ev.data));
    if (typeof msg !== "object" || msg === null) return;
    if ("id" in msg && typeof msg.id === "number") {
      pending.get(msg.id)?.("result" in msg ? msg.result : msg);
      pending.delete(msg.id);
    } else if ("method" in msg) {
      const params = "params" in msg ? JSON.stringify(msg.params).slice(0, 400) : "";
      if ("params" in msg && typeof msg.params === "object" && msg.params !== null && typeof msg.method === "string") {
        const raw = Object.fromEntries(Object.entries(msg.params));
        for (const fn of handlers.get(msg.method) ?? []) fn(raw);
      }
      // A browser intervention (a beforeunload prompt without a user gesture) is Chrome's note about the test driver, not a page error.
      if (msg.method === "Log.entryAdded" && params.includes('"level":"error"') && !params.includes('"source":"intervention"')) b.problems.push(`${b.label}: log ${params}`);
      if (msg.method === "Runtime.exceptionThrown") b.problems.push(`${b.label}: exception ${params}`);
      if (msg.method === "Runtime.consoleAPICalled" && params.includes('"type":"error"')) b.problems.push(`${b.label}: console.error ${params}`);
    }
  });
  await b.send("Runtime.enable");
  await b.send("Page.enable");
  await b.send("Log.enable");
  return b;
}

/** Width, theme and reduced motion, as a viewer's device would set them. */
export async function viewport(b: Browser, width: number, theme: "light" | "dark", height = 900, motion = false): Promise<void> {
  await b.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: motion ? "no-preference" : "reduce" }] });
}
