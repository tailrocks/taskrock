// The production path: dev:false over a built bundle in a temp folder.
import { afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app";
import { loadConfig } from "../server/config";
import { ROOT } from "./fixture";

const temp: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "taskrock-prod-"));
  temp.push(d);
  return d;
};
afterEach(() => {
  for (const d of temp.splice(0)) rmSync(d, { recursive: true, force: true });
});

let built = "";
let manifest = { js: "", css: "" };
beforeAll(async () => {
  built = join(mkdtempSync(join(tmpdir(), "taskrock-prod-build-")), "dist");
  const r = Bun.spawnSync(["bun", join(ROOT, "scripts/build.ts"), built], { cwd: ROOT });
  expect(r.exitCode).toBe(0);
  manifest = await Bun.file(join(built, "manifest.json")).json();
}, 60_000);
afterEach(() => undefined);

async function prod(dist: string): Promise<(path: string, init?: RequestInit) => Promise<Response>> {
  const dir = tmp();
  await Bun.write(join(dir, "config.json"), JSON.stringify({ datasets: [{ id: "chainargos", name: "ChainArgos", review: join(ROOT, "review.next.json"), proposal: join(ROOT, "proposal.json"), content: join(ROOT, "content/chainargos.json"), reviews: join(dir, "rv.json") }] }));
  const app = await createApp({ config: await loadConfig(join(dir, "config.json")), dev: false, dist, log: () => undefined });
  return (path, init) => app.fetch(new Request(new URL(path, "http://127.0.0.1:4999"), init));
}

test("the page names the hashed bundle, and the hashed files are immutable", async () => {
  const get = await prod(built);
  const page = await (await get("/")).text();
  expect(page).toContain(`"/${manifest.js}"`);
  expect(page).toContain(`"/${manifest.css}"`);
  expect(page).not.toContain('"/app.js"');
  for (const f of [manifest.js, manifest.css]) {
    const res = await get(`/${f}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  }
});

test("the dev bundle names are not served in production", async () => {
  const get = await prod(built);
  expect((await get("/app.js")).status).toBe(404);
  expect((await get("/app.css")).status).toBe(404);
});

test("every production response carries the security headers", async () => {
  const get = await prod(built);
  for (const path of ["/", `/${manifest.js}`, "/nope"]) {
    const res = await get(path);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  }
});

test("a missing or broken manifest is a readable start-up error", async () => {
  const empty = tmp();
  await expect(prod(empty)).rejects.toThrow(/dist\/ is missing\. Run: bun run build/);
  const bad = tmp();
  await Bun.write(join(bad, "manifest.json"), '{"js": 1}');
  await expect(prod(bad)).rejects.toThrow(/manifest\.json is not valid/);
});
