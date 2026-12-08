// The server's store file: reads in the write queue, odd keys, the single-writer lock, leftovers of dead writers.
import { afterEach, describe, expect, test } from "bun:test";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StoredMarkT } from "../src/schema";
import { FileStore, StoreLocked } from "../server/store";

const dirs: string[] = [];
const dir = (): string => {
  const d = mkdtempSync(join(tmpdir(), "taskrock-store-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const mark = (n: number): StoredMarkT => ({ status: "approved", comment: `c${n}`, updatedAt: n, contentHash: "h", seenText: "", hasSeen: false });
const quiet = (): ((m: string) => void) => () => undefined;
/** The pid of a process that has exited. */
async function deadPid(): Promise<number> {
  const p = Bun.spawn(["true"]);
  await p.exited;
  return p.pid;
}

describe("reads and writes share one queue", () => {
  test("1,200 reads during 160 writes never fail, and every write lands", async () => {
    const s = new FileStore(join(dir(), "rv.json"), quiet());
    const writes = Array.from({ length: 160 }, (_, i) => s.mutate(({ marks }) => void (marks[`p/${i}`] = mark(i))));
    const reads = Array.from({ length: 1200 }, () => s.read());
    const results = await Promise.allSettled([...writes, ...reads]);
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    expect(Object.keys((await s.read()).marks).length).toBe(160);
  });
});

describe("odd keys and failed writes", () => {
  test("a __proto__ key is a key: read, kept, and written back", async () => {
    const path = join(dir(), "rv.json");
    writeFileSync(path, `{"__proto__": ${JSON.stringify(mark(1))}, "a/b": ${JSON.stringify(mark(2))}}`);
    const s = new FileStore(path, quiet());
    const r = await s.read();
    expect(Object.keys(r.marks).sort()).toEqual(["__proto__", "a/b"]);
    await s.mutate(({ marks }) => void (marks["c/d"] = mark(3)));
    expect(Object.keys(JSON.parse(await Bun.file(path).text()).marks).sort()).toEqual(["__proto__", "a/b", "c/d"]);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });
  test("a failed write leaves no .tmp file behind", async () => {
    const d = dir();
    const path = join(d, "rv.json");
    Bun.spawnSync(["mkdir", "-p", join(path, "inner")]);
    const s = new FileStore(path, quiet());
    await expect(s.mutate(({ marks }) => void (marks["a/b"] = mark(1)))).rejects.toThrow();
    expect(readdirSync(d).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
  test("at most 20 quarantine files are kept", async () => {
    const d = dir();
    const path = join(d, "rv.json");
    for (let i = 0; i < 25; i++) writeFileSync(`${path}.quarantine-${1000 + i}.json`, "{}");
    writeFileSync(path, JSON.stringify({ "a/b": mark(1), "bad/one": { status: "nope" } }));
    const s = new FileStore(path, quiet());
    await s.mutate(() => undefined);
    const q = readdirSync(d).filter((f) => f.includes(".quarantine-"));
    expect(q.length).toBe(20);
    // The oldest go; the one this write made stays.
    expect(q).not.toContain("rv.json.quarantine-1000.json");
    expect(q).toContain("rv.json.quarantine-1024.json");
    expect(q.some((f) => !/quarantine-10\d\d\.json$/.test(f))).toBe(true);
  });
});

describe("one writer per store file", () => {
  test("a second store on a file held by a live process is refused with a message naming the file", async () => {
    const path = join(dir(), "rv.json");
    const a = new FileStore(path, quiet());
    const b = new FileStore(path, quiet());
    await a.lock();
    await expect(b.lock()).rejects.toThrow(StoreLocked);
    await expect(b.lock()).rejects.toThrow(/already in use by process \d+/);
    await a.unlock();
    expect(await Bun.file(`${path}.lock`).exists()).toBe(false);
    await b.lock();
    await b.unlock();
  });
  test("the lock of a dead process is taken over, and its leftover .tmp files are swept", async () => {
    const d = dir();
    const path = join(d, "rv.json");
    const gone = await deadPid();
    writeFileSync(`${path}.lock`, `${gone}\n`);
    writeFileSync(`${path}.${gone}.0d9b3c8e-aaaa-bbbb-cccc-000000000000.tmp`, "half");
    writeFileSync(`${path}.${process.pid}.0d9b3c8e-aaaa-bbbb-cccc-000000000001.tmp`, "mine");
    const logs: string[] = [];
    const s = new FileStore(path, (m) => logs.push(m));
    await s.lock();
    expect(logs.join("\n")).toContain("taking over");
    expect(readdirSync(d).filter((f) => f.endsWith(".tmp")).length).toBe(1);
    expect((await Bun.file(`${path}.lock`).text()).trim()).toBe(String(process.pid));
    await s.unlock();
  });
});

describe("the file format", () => {
  test("a write makes a version 2 file with marks and asks; reading it back gives the same", async () => {
    const path = join(dir(), "rv.json");
    const s = new FileStore(path, quiet());
    await s.mutate(({ marks, asks }) => {
      marks["a/b"] = mark(1);
      asks["wave/W1"] = { status: "question", comment: "why", updatedAt: 2 };
    });
    expect(JSON.parse(await Bun.file(path).text())).toEqual({ version: 2, marks: { "a/b": mark(1) }, asks: { "wave/W1": { status: "question", comment: "why", updatedAt: 2 } } });
    const r = await s.read();
    expect(r.marks["a/b"]).toEqual(mark(1));
    expect(r.asks["wave/W1"]?.status).toBe("question");
  });
  test("a transaction that does not write leaves the file byte for byte as it was", async () => {
    const path = join(dir(), "rv.json");
    const text = `{"a/b":${JSON.stringify(mark(1))}}`;
    writeFileSync(path, text);
    const s = new FileStore(path, quiet());
    await s.transact(() => ({ write: false, result: 1 }));
    expect(await Bun.file(path).text()).toBe(text);
  });
  test("an unknown version or a broken ask is not silently accepted", async () => {
    const path = join(dir(), "rv.json");
    writeFileSync(path, '{"version": 2, "marks": {}, "asks": {"wave/W1": {"status": "approved"}}}');
    const s = new FileStore(path, quiet());
    const r = await s.read();
    expect(Object.keys(r.asks)).toEqual([]);
    expect(Object.keys(r.bad)).toEqual(["asks/wave/W1"]);
    writeFileSync(path, '{"version": 9}');
    await expect(s.read()).rejects.toThrow(/version 9/);
  });
});

describe("a store that is a link, and a side copy that cannot be written", () => {
  test("R-9: a store that is a symlink stays a symlink and its target is the file that is written", async () => {
    const d = dir();
    const target = join(d, "real", "reviews.json");
    const link = join(d, "reviews.json");
    writeFileSync(join(d, "keep"), "");
    await Bun.write(target, JSON.stringify({ version: 2, marks: {}, asks: {} }));
    symlinkSync(target, link);
    const s = new FileStore(link, quiet());
    await s.mutate(({ marks }) => void (marks["p/a"] = mark(1)));
    await s.mutate(({ marks }) => void (marks["p/b"] = mark(2)));
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe(target);
    expect(Object.keys((JSON.parse(readFileSync(target, "utf8")) as { marks: object }).marks)).toEqual(["p/a", "p/b"]);
    expect(readdirSync(join(d, "real")).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
  test("R-9: when the folder of kept texts cannot be written, the answer is no and the log says why; nothing throws", async () => {
    const d = dir();
    const path = join(d, "rv.json");
    writeFileSync(`${path}.seen`, "a file where the folder should be");
    const said: string[] = [];
    const s = new FileStore(path, (m) => said.push(m));
    expect(await s.keepSeen(`sha256:${"a".repeat(64)}`, "the text")).toBe(false);
    expect(said.join("\n")).toContain(`${path}.seen`);
  });
});

