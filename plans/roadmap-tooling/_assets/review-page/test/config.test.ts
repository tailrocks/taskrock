// A store file is rewritten by the server: the config must never point it at a plan file, and the process must refuse before it binds.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../server/config";
import { PlanPayload } from "../src/schema";
import { createApp } from "../server/app";
import { DATA, ROOT, taskIds } from "./fixture";

const dirs: string[] = [];
const dir = (): string => {
  const d = mkdtempSync(join(tmpdir(), "taskrock-config-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const entry = (id: string, reviews: string): Record<string, string> => ({ id, name: id, review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), reviews });
async function config(datasets: unknown[]): Promise<string> {
  const f = join(dir(), "config.json");
  await Bun.write(f, JSON.stringify({ datasets }));
  return f;
}

describe("distinct stores", () => {
  test("a reviews file that is a plan input is refused, and the plan file is untouched", async () => {
    const before = await Bun.file(join(DATA, "review.next.json")).text();
    await expect(loadConfig(await config([entry("a", join(DATA, "review.next.json"))]))).rejects.toThrow(/is the review file of a/);
    await expect(loadConfig(await config([entry("a", join(DATA, "proposal.json"))]))).rejects.toThrow(/is the proposal file of a/);
    expect(await Bun.file(join(DATA, "review.next.json")).text()).toBe(before);
  });
  test("one plan's store that is another plan's input, or two plans on one store, is refused", async () => {
    const d = dir();
    await expect(loadConfig(await config([entry("a", join(d, "a.json")), { ...entry("b", join(DATA, "review.next.json")) }]))).rejects.toThrow(/is the review file of/);
    await expect(loadConfig(await config([entry("a", join(d, "same.json")), entry("b", join(d, "same.json"))]))).rejects.toThrow(/use the same "reviews" file/);
  });
  test("a symbolic link to a plan file is the plan file", async () => {
    const d = dir();
    Bun.spawnSync(["ln", "-s", join(DATA, "review.next.json"), join(d, "link.json")]);
    await expect(loadConfig(await config([entry("a", join(d, "link.json"))]))).rejects.toThrow(/review file of a/);
  });
  test("a reviews file that is the config file is refused at start with one line, and the config is byte-identical", async () => {
    const f = await config([entry("a", "placeholder")]);
    await Bun.write(f, JSON.stringify({ datasets: [entry("a", f)] }));
    const before = await Bun.file(f).text();
    await expect(loadConfig(f)).rejects.toThrow(/is the config file/);
    expect(await Bun.file(f).text()).toBe(before);
  });
  test("a store is never written over a non-empty file that is not a store", async () => {
    const d = dir();
    const other = join(d, "other.json");
    const text = JSON.stringify({ datasets: [{ id: "x" }], note: "some other tool's file" });
    await Bun.write(other, text);
    const app = await createApp({ config: await loadConfig(await config([entry("a", other)])), dev: true, log: () => undefined });
    const res = await app.fetch(new Request("http://127.0.0.1:4999/api/reviews"));
    expect(res.status).toBe(503);
    await app.migrate();
    expect(await Bun.file(other).text()).toBe(text);
    await app.close();
  });
  test("separate stores load", async () => {
    const d = dir();
    const c = await loadConfig(await config([entry("a", join(d, "a.json")), entry("b", join(d, "b.json"))]));
    expect(c.datasets.map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("start-up rewrite", () => {
  test("a store file with no marks in it is not rewritten, even when asked to migrate", async () => {
    const d = dir();
    const store = join(d, "rv.json");
    const text = JSON.stringify({ issues: [{ key: "x" }], counts: { a: 1 } });
    writeFileSync(store, text);
    const logs: string[] = [];
    const app = await createApp({ config: await loadConfig(await config([entry("a", store)])), dev: true, log: (m) => logs.push(m) });
    await app.migrate();
    expect(await Bun.file(store).text()).toBe(text);
    expect(logs.join("\n")).toContain("left untouched");
    await app.close();
  });
  test("the rewrite happens in migrate(), not while the app is created", async () => {
    const d = dir();
    const store = join(d, "rv.json");
    const text = JSON.stringify({ "01-alpha/A1-1": { status: "approved", comment: "", updatedAt: 1 } });
    writeFileSync(store, text);
    const app = await createApp({ config: await loadConfig(await config([entry("a", store)])), dev: true, log: () => undefined });
    expect(await Bun.file(store).text()).toBe(text);
    await app.migrate();
    expect(await Bun.file(store).text()).not.toBe(text);
    await app.close();
  });
});

describe("two servers on one reviews file", () => {
  test("the second exits non-zero with the lock message; the first keeps 40 concurrent writes", async () => {
    const d = dir();
    const cfg = await config([entry("demo", join(d, "rv.json"))]);
    const port = await freePort();
    const first = Bun.spawn(["bun", join(ROOT, "server.ts"), "--dev", "--config", cfg, "--port", String(port)], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    try {
      for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${port}/api/datasets`).then((r) => r.ok, () => false)); i++) await Bun.sleep(100);
      const second = Bun.spawn(["bun", join(ROOT, "server.ts"), "--dev", "--config", cfg, "--port", String(await freePort())], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
      expect(await second.exited).not.toBe(0);
      expect(await new Response(second.stderr).text()).toMatch(/already in use by process \d+/);
      const origin = `http://127.0.0.1:${port}`;
      const ids = await taskIds(40);
      const plan = PlanPayload.parse(await (await fetch(`${origin}/data/plan.json`)).json());
      const hash = new Map(plan.issues.map((i) => [`${i.plan}/${i.key}`, i.hash]));
      const res = await Promise.all(ids.map((id) => fetch(`${origin}/api/reviews/${encodeURIComponent(id)}`, { method: "PUT", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ status: "approved", comment: id, seen: hash.get(id), base: null }) })));
      expect(res.filter((r) => r.status !== 200).length).toBe(0);
      expect(Object.keys((await Bun.file(join(d, "rv.json")).json()).marks).length).toBe(40);
    } finally {
      first.kill();
      await first.exited;
    }
  }, 30_000);
});

async function freePort(): Promise<number> {
  const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const p = s.port;
  await s.stop(true);
  if (p === undefined) throw new Error("no port");
  return p;
}
