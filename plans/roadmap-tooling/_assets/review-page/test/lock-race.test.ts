// Six processes find the same stale lock at once. However they interleave, at most one holds the store at any moment.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStore, StoreLocked } from "../server/store";

const dir = mkdtempSync(join(tmpdir(), "taskrock-lock-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const CHILD = join(import.meta.dir, "support", "lock-child.ts");

describe("the store lock", () => {
  test("6 processes on a stale lock, 25 trials: never more than one holder at a time, and the store is taken", async () => {
    let worst = 0;
    let taken = 0;
    for (let trial = 0; trial < 25; trial++) {
      const store = join(dir, `rv-${trial}.json`);
      const events = join(dir, `events-${trial}.txt`);
      await Bun.write(`${store}.lock`, "999999\n");
      await Bun.write(events, "");
      const procs = Array.from({ length: 6 }, () => Bun.spawn(["bun", CHILD, store, events], { stdout: "ignore", stderr: "pipe" }));
      await Promise.all(procs.map((p) => p.exited));
      const lines = (await Bun.file(events).text()).split("\n").filter(Boolean).map((l) => l.split(" "));
      expect(lines.filter((l) => l[0] === "error")).toEqual([]);
      const spans = lines.filter((l) => l[0] === "acquire").map((a) => ({ from: Number(a[2]), to: Number(lines.find((r) => r[0] === "release" && r[1] === a[1])?.[2]) }));
      taken += spans.length > 0 ? 1 : 0;
      for (const s of spans) worst = Math.max(worst, spans.filter((o) => o.from < s.to && s.from < o.to).length);
    }
    expect(worst).toBe(1);
    expect(taken).toBe(25);
  }, 120_000);

  test("an empty lock younger than a second is held; an empty old one is taken over", async () => {
    const store = join(dir, "young.json");
    await Bun.write(`${store}.lock`, "");
    const a = new FileStore(store, () => undefined);
    await expect(a.lock()).rejects.toBeInstanceOf(StoreLocked);
    await Bun.sleep(1100);
    await a.lock();
    await a.unlock();
  });

  test("unlock removes only a lock that still holds our pid", async () => {
    const store = join(dir, "own.json");
    const a = new FileStore(store, () => undefined);
    await a.lock();
    await Bun.write(`${store}.lock`, "999999\n");
    await a.unlock();
    expect(await Bun.file(`${store}.lock`).text()).toBe("999999\n");
  });

  test("two quarantines in one millisecond do not collide", async () => {
    const store = join(dir, "q.json");
    const st = new FileStore(store, () => undefined);
    const bad = (n: number): string => JSON.stringify({ version: 2, marks: { [`x/${n}`]: { nonsense: true } }, asks: {} });
    const names = new Set<string>();
    const real = Date.now;
    Date.now = () => 1_800_000_000_000;
    try {
      for (let n = 0; n < 3; n++) {
        await Bun.write(store, bad(n));
        await st.mutate(() => undefined);
        for (const f of new Bun.Glob("q.json.quarantine-*.json").scanSync({ cwd: dir })) names.add(f);
      }
    } finally {
      Date.now = real;
    }
    expect(names.size).toBe(3);
  });
});
