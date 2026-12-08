// One plan's review marks in one JSON file: { "<id>": { status, comment, updatedAt, contentHash } }.
// Reads validate each entry on its own. A bad entry never hides the good ones: it is copied to a quarantine file
// beside the store on the next write, and dropped from the store only after that copy is on disk.
// A file that is not a JSON object at all is never written over: reads and writes fail with StoreUnreadable.
// Reads and writes share one queue, so a read never sees a half-written file. One process writes a store: it holds
// `<store>.lock` (its pid) while it runs; a second one refuses to start, and a lock whose pid is dead is taken over.
import { closeSync, fsyncSync, openSync } from "node:fs";
import { open, readdir, rename, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { StoredMark, type StoredMarkT } from "../src/schema";

export type Marks = Record<string, StoredMarkT>;

export class StoreUnreadable extends Error {
  override readonly name = "StoreUnreadable";
}
export class StoreLocked extends Error {
  override readonly name = "StoreLocked";
}

interface Read {
  readonly marks: Marks;
  /** Entries that failed validation, as the file holds them. */
  readonly bad: Readonly<Record<string, unknown>>;
  /** Marks from before content hashes existed. */
  readonly legacy: number;
}

const QUARANTINE_KEEP = 20;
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

export class FileStore {
  private queue: Promise<unknown> = Promise.resolve();
  private locked = false;
  constructor(readonly path: string, private readonly log: (msg: string) => void = (m) => console.warn(m)) {}

  private get lockPath(): string {
    return `${this.path}.lock`;
  }

  /** Take the store for this process. Refuses when a live process holds it; removes leftovers of dead ones. */
  async lock(): Promise<void> {
    await this.sweep();
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const fh = await open(this.lockPath, "wx");
        try {
          await fh.writeFile(`${process.pid}\n`);
        } finally {
          await fh.close();
        }
        this.locked = true;
        return;
      } catch (e) {
        if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
      }
      const holder = Number.parseInt(await Bun.file(this.lockPath).text().catch(() => ""), 10);
      if (Number.isInteger(holder) && alive(holder)) throw new StoreLocked(`${this.path} is already in use by process ${holder}. Only one taskrock-review server may write one reviews file. If that process is gone, delete ${this.lockPath}.`);
      this.log(`${this.lockPath}: taking over the lock of a process that is gone`);
      await unlink(this.lockPath).catch(() => undefined);
    }
    throw new StoreLocked(`${this.lockPath} could not be taken`);
  }

  async unlock(): Promise<void> {
    if (!this.locked) return;
    this.locked = false;
    await unlink(this.lockPath).catch(() => undefined);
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
    if (!(await f.exists())) return { marks: bare(), bad: {}, legacy: 0 };
    let raw: unknown;
    try {
      raw = JSON.parse(await f.text());
    } catch (e) {
      throw new StoreUnreadable(`the review store is not valid JSON (${e instanceof Error ? e.message : String(e)})`);
    }
    if (!isPlainObject(raw)) throw new StoreUnreadable("the review store is not a JSON object");
    const marks = bare<StoredMarkT>();
    const bad: Record<string, unknown> = bare();
    let legacy = 0;
    for (const [id, entry] of Object.entries(raw)) {
      const r = StoredMark.safeParse(entry);
      if (!r.success) bad[id] = entry;
      else {
        if (!isPlainObject(entry) || typeof entry["contentHash"] !== "string") legacy++;
        marks[id] = r.data;
      }
    }
    return { marks, bad, legacy };
  }

  /** A read in the write queue: it never overlaps a write's rename, so it never fails because of one. */
  read(): Promise<Read> {
    const run = this.queue.then(() => this.load());
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Serialised read-modify-write. The store is written only when it was read in full; bad entries go to quarantine first. */
  mutate<T>(fn: (marks: Marks) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const { marks, bad } = await this.load();
      const result = fn(marks);
      if (Object.keys(bad).length > 0) {
        const q = `${this.path}.quarantine-${Date.now()}.json`;
        await writeAtomic(q, JSON.stringify(bad, null, 2) + "\n");
        this.log(`${this.path}: moved ${Object.keys(bad).length} invalid entries to ${q}`);
        await this.pruneQuarantine();
      }
      await writeAtomic(this.path, JSON.stringify(marks, null, 2) + "\n");
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
