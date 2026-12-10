// One plan's review state in one JSON file:
//   { "version": 2, "marks": { "<issue id>": { status, comment, updatedAt, contentHash } },
//                   "asks":  { "<part or group id>": { status, comment, updatedAt } } }
// A file from before version 2 is a plain { "<id>": mark } object: it reads as marks, and the entries that named a part or task
// group, which no longer hold a mark, are quarantined. `{}` is an empty version 2 store.
// Reads validate each entry on its own. A bad entry never hides the good ones: it is copied to a quarantine file
// beside the store on the next write, and dropped from the store only after that copy is on disk.
// A file that is not a JSON object at all is never written over: reads and writes fail with StoreUnreadable.
// Reads and writes share one queue, so a read never sees a half-written file. One process writes a store: it holds
// `<store>.lock` (its pid) while it runs; a second one refuses to start, and a lock whose pid is dead is taken over.
import { closeSync, fsyncSync, openSync } from "node:fs";
import { mkdir, open, readdir, realpath, rename, stat, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { StoredAsk, StoredMark, type StoredAskT, type StoredMarkT } from "../src/schema";
import { isOldTarget } from "../src/targets";

export type Marks = Record<string, StoredMarkT>;
export type Asks = Record<string, StoredAskT>;
export interface State {
  readonly marks: Marks;
  readonly asks: Asks;
}

export class StoreUnreadable extends Error {
  override readonly name = "StoreUnreadable";
}
export class StoreLocked extends Error {
  override readonly name = "StoreLocked";
}

interface Read extends State {
  /** Entries that failed validation, as the file holds them. */
  readonly bad: Readonly<Record<string, unknown>>;
  /** Marks from before content hashes existed. */
  readonly legacy: number;
}

const QUARANTINE_KEEP = 20;
/** Two quarantines in one millisecond must not share a file name. */
let quarantined = 0;
const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** An object with no prototype, so a key named `__proto__` is an ordinary key. */
const bare = <T>(): Record<string, T> => Object.create(null);

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e instanceof Error && "code" in e && e.code === "EPERM";
  }
}

function syncDir(dir: string): void {
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

async function writeAtomic(path: string, text: string): Promise<void> {
  const tmp = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    const fh = await open(tmp, "w");
    try {
      await fh.writeFile(text);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => undefined);
    throw e;
  }
  syncDir(dirname(path));
}

/** The name of the file that keeps the text read at a content hash: the hash's hex digits only, so a hash can never name a path. */
const seenName = (hash: string): string | null => (/^sha256:[0-9a-f]{64}$/.test(hash) ? hash.slice(7) : null);

export class FileStore {
  private queue: Promise<unknown> = Promise.resolve();
  private locked = false;
  constructor(readonly path: string, private readonly log: (msg: string) => void = (m) => console.warn(m)) {}

  private get seenDir(): string {
    return `${this.path}.seen`;
  }

  /**
   * Keep the issue text a mark was made on, once per content hash. Text that is already kept is not written again. False when there is
   * nothing to keep or it could not be kept (logged): that copy only feeds "What changed", so it never stops a verdict from being saved.
   */
  async keepSeen(hash: string, text: string): Promise<boolean> {
    const name = seenName(hash);
    if (name === null || text === "") return false;
    const file = join(this.seenDir, name);
    try {
      if (await Bun.file(file).exists()) return true;
      await mkdir(this.seenDir, { recursive: true });
      await writeAtomic(file, text);
      return true;
    } catch (e) {
      this.log(`${this.seenDir}: the text a mark was made on could not be kept (${e instanceof Error ? e.message : String(e)}); the mark is saved without it`);
      return false;
    }
  }

  /** The text kept at `hash`, or null. */
  async seenOf(hash: string): Promise<string | null> {
    const name = seenName(hash);
    if (name === null) return null;
    const f = Bun.file(join(this.seenDir, name));
    return (await f.exists()) ? f.text() : null;
  }

  /** Delete the kept texts that no mark names any more. */
  async pruneSeen(): Promise<void> {
    const { marks } = await this.read();
    const keep = new Set(Object.values(marks).map((m) => seenName(m.contentHash)));
    for (const f of await readdir(this.seenDir).catch(() => [])) if (!keep.has(f)) await unlink(join(this.seenDir, f)).catch(() => undefined);
  }

  private get lockPath(): string {
    return `${this.path}.lock`;
  }

  /**
   * Take the store for this process. Refuses when a live process holds it, or when a lock is being written (an empty lock younger than a
   * second is a holder that has not yet put its pid in). A lock left by a dead process is taken over under a second, short-lived lock, so
   * two processes that both find it stale cannot both remove it and both take the store.
   */
  async lock(): Promise<void> {
    await this.sweep();
    for (let attempt = 0; attempt < 5; attempt++) {
      if (await this.create()) return;
      const held = await this.holder();
      if (held.kind === "live") throw new StoreLocked(`${this.path} is already in use by process ${held.pid}. Only one taskrock-review server may write one reviews file. If that process is gone, delete ${this.lockPath}.`);
      if (held.kind === "young") throw new StoreLocked(`${this.lockPath} is being taken by another process. Try again in a moment.`);
      if (held.kind === "gone" && (await this.takeOver(held.pid))) return;
      await Bun.sleep(20 + attempt * 20);
    }
    throw new StoreLocked(`${this.lockPath} could not be taken`);
  }

  /** Create the lock with our pid; false when it exists. The pid is written in the same call that creates the file's content: an empty file is only seen in the instant between. */
  private async create(): Promise<boolean> {
    try {
      const fh = await open(this.lockPath, "wx");
      try {
        await fh.writeFile(`${process.pid}\n`);
      } finally {
        await fh.close();
      }
      this.locked = true;
      return true;
    } catch (e) {
      if (e instanceof Error && "code" in e && e.code === "EEXIST") return false;
      throw e;
    }
  }

  /** Who holds the lock now: a live process, one that is gone, a lock too young to have a pid, or nobody. */
  private async holder(): Promise<{ kind: "none" } | { kind: "young" } | { kind: "live"; pid: number } | { kind: "gone"; pid: number | null }> {
    const st = await stat(this.lockPath).catch(() => null);
    if (!st) return { kind: "none" };
    const pid = Number.parseInt(await Bun.file(this.lockPath).text().catch(() => ""), 10);
    if (!Number.isInteger(pid)) return Date.now() - st.mtimeMs < 1000 ? { kind: "young" } : { kind: "gone", pid: null };
    return alive(pid) ? { kind: "live", pid } : { kind: "gone", pid };
  }

  /** Remove a dead holder's lock and take it, one process at a time: whoever holds the takeover lock decides, and looks again before it removes anything. */
  private async takeOver(seen: number | null): Promise<boolean> {
    const mutex = `${this.lockPath}.takeover`;
    try {
      await (await open(mutex, "wx")).close();
    } catch (e) {
      if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
      // Another process is taking over. A takeover that has hung for ten seconds belongs to a process that died.
      const age = await stat(mutex).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > 10_000) await unlink(mutex).catch(() => undefined);
      return false;
    }
    try {
      const now = await this.holder();
      if (now.kind === "live" || now.kind === "young") return false;
      if (now.kind === "gone" && now.pid !== seen) return false;
      if (now.kind === "gone") {
        this.log(`${this.lockPath}: taking over the lock of a process that is gone`);
        await unlink(this.lockPath).catch(() => undefined);
      }
      return await this.create();
    } finally {
      await unlink(mutex).catch(() => undefined);
    }
  }

  /** Give the store back, but only a lock that still holds our pid: one a later process took over is not ours to remove. */
  async unlock(): Promise<void> {
    if (!this.locked) return;
    this.locked = false;
    const pid = Number.parseInt(await Bun.file(this.lockPath).text().catch(() => ""), 10);
    if (pid === process.pid) await unlink(this.lockPath).catch(() => undefined);
  }

  /** Delete `<store>.<pid>.<id>.tmp` files whose writer is gone. */
  private async sweep(): Promise<void> {
    const name = basename(this.path);
    for (const f of await readdir(dirname(this.path)).catch(() => [])) {
      const m = f.startsWith(`${name}.`) ? /^\.(\d+)\.[0-9a-f-]+\.tmp$/.exec(f.slice(name.length)) : null;
      const pid = m?.[1] === undefined ? NaN : Number(m[1]);
      if (Number.isInteger(pid) && pid !== process.pid && !alive(pid)) await unlink(join(dirname(this.path), f)).catch(() => undefined);
    }
  }

  /** Keep the newest QUARANTINE_KEEP quarantine files. */
  private async pruneQuarantine(): Promise<void> {
    const prefix = `${basename(this.path)}.quarantine-`;
    const files = (await readdir(dirname(this.path)).catch(() => [])).filter((f) => f.startsWith(prefix)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - QUARANTINE_KEEP))) await unlink(join(dirname(this.path), f)).catch(() => undefined);
  }

  private async load(): Promise<Read> {
    const f = Bun.file(this.path);
    if (!(await f.exists())) return { marks: bare(), asks: bare(), bad: {}, legacy: 0 };
    let raw: unknown;
    try {
      raw = JSON.parse(await f.text());
    } catch (e) {
      throw new StoreUnreadable(`the review store is not valid JSON (${e instanceof Error ? e.message : String(e)})`);
    }
    if (!isPlainObject(raw)) throw new StoreUnreadable("the review store is not a JSON object");
    const marks = bare<StoredMarkT>();
    const asks = bare<StoredAskT>();
    const bad: Record<string, unknown> = bare();
    let legacy = 0;
    const v2 = "version" in raw;
    if (v2 && raw["version"] !== 2) throw new StoreUnreadable(`the review store has version ${JSON.stringify(raw["version"])}; this server reads version 2`);
    const markEntries = v2 ? (isPlainObject(raw["marks"]) ? raw["marks"] : {}) : raw;
    for (const [id, entry] of Object.entries(markEntries)) {
      const r = StoredMark.safeParse(entry);
      // Before version 2 a part and a task group could hold a mark; they hold an ask now, and the old verdict is kept aside.
      if (!r.success || (!v2 && isOldTarget(id))) bad[id] = entry;
      else {
        if (!isPlainObject(entry) || typeof entry["contentHash"] !== "string") legacy++;
        marks[id] = r.data;
      }
    }
    for (const [id, entry] of Object.entries(v2 && isPlainObject(raw["asks"]) ? raw["asks"] : {})) {
      const r = StoredAsk.safeParse(entry);
      if (r.success) asks[id] = r.data;
      else bad[`asks/${id}`] = entry;
    }
    // A non-empty object with no version whose entries are none of them marks is some other file (a config, a plan): it is never written over.
    if (!v2 && Object.keys(raw).length > 0 && Object.keys(marks).length === 0) throw new StoreUnreadable("the file is not a review store: none of its entries is a mark, and it has no version");
    return { marks, asks, bad, legacy };
  }

  /** A read in the write queue: it never overlaps a write's rename, so it never fails because of one. */
  read(): Promise<Read> {
    const run = this.queue.then(() => this.load());
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Serialised read-modify-write that always writes. */
  mutate<T>(fn: (state: State) => T): Promise<T> {
    return this.transact((state) => ({ write: true, result: fn(state) }));
  }

  /**
   * Serialised read-modify-write that may decide not to write: a refused change leaves the file as it is, byte for byte.
   * The store is written only when it was read in full; bad entries go to quarantine first.
   */
  transact<T>(fn: (state: State) => { readonly write: boolean; readonly result: T }): Promise<T> {
    const run = this.queue.then(async () => {
      const { marks, asks, bad } = await this.load();
      const out = fn({ marks, asks });
      if (!out.write) return out.result;
      // A text still inside a mark (an older store) moves to its side file now: the store is rewritten anyway.
      for (const m of Object.values(marks)) {
        if (m.seenText !== "" && (await this.keepSeen(m.contentHash, m.seenText))) {
          m.seenText = "";
          m.hasSeen = true;
        }
      }
      if (Object.keys(bad).length > 0) {
        const q = `${this.path}.quarantine-${Date.now()}-${String(quarantined++).padStart(6, "0")}.json`;
        await writeAtomic(q, JSON.stringify(bad, null, 2) + "\n");
        this.log(`${this.path}: moved ${Object.keys(bad).length} invalid entries to ${q}`);
        await this.pruneQuarantine();
      }
      // A store that is a link is written where the link points: the file that is replaced is the target, and the link stays a link.
      await writeAtomic(await realpath(this.path).catch(() => this.path), JSON.stringify({ version: 2, marks, asks }, null, 2) + "\n");
      return out.result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
