// Usage: bun server.ts
// Serves index.html, app.css, the bundled app.js (built on demand from src/), the plans listed in datasets.ts,
// and stores the owner's review marks (one file per plan; REVIEWS_FILE replaces the first plan's file).
// on http://127.0.0.1:4173 (or the next free port).
//
// A mark is tied to the content it was given on: the server stores `contentHash`, the SHA-256 of the issue's
// title and sections (for a wave: its name, goal and epic list), and reports `outdated` when the data file
// has changed since. Marks never carry a hash the client made up.
import { rename, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { DATASETS, DEFAULT_DATASET, datasetPath, type Dataset } from "./datasets";
import { ProposalFile, ReviewFile, STATUSES, type ReviewStatus } from "./src/schema";

interface Stored { status: ReviewStatus; comment: string; updatedAt: number; contentHash: string }
type Store = Record<string, Stored>;

const dir = import.meta.dir;
const MAX_COMMENT = 10_000;
const MAX_BODY = 64 * 1024;
const MAX_BULK = 4 * 1024 * 1024;
const pages = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/app.css", "app.css"],
]);

// ---- datasets and content hashes
const sha256 = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");
const storePathOf = (ds: Dataset): string => (ds.id === DEFAULT_DATASET.id && process.env["REVIEWS_FILE"] ? process.env["REVIEWS_FILE"] : datasetPath(ds.reviews));

interface Loaded { stamp: string; hashes: ReadonlyMap<string, string> }
const loaded = new Map<string, Loaded>();
async function hashesOf(ds: Dataset): Promise<ReadonlyMap<string, string>> {
  const files = [datasetPath(ds.review), datasetPath(ds.proposal)];
  const stamp = (await Promise.all(files.map(async (f) => `${(await stat(f)).mtimeMs}`))).join("|");
  const hit = loaded.get(ds.id);
  if (hit && hit.stamp === stamp) return hit.hashes;
  const [review, proposal] = await Promise.all(files.map((f) => Bun.file(f).json()));
  const hashes = new Map<string, string>();
  for (const i of ReviewFile.parse(review).issues) hashes.set(`${i.plan}/${i.key}`, sha256(JSON.stringify([i.title, i.sections.map((s) => [s.heading, s.body])])));
  for (const s of ProposalFile.parse(proposal).steps) {
    if (s.reviewId.startsWith("wave/")) hashes.set(s.reviewId, sha256(JSON.stringify([s.name, s.delivers, s.epics.map((e) => [e.id, e.taskIds ?? null])])));
  }
  loaded.set(ds.id, { stamp, hashes });
  return hashes;
}

// ---- bundle src/main.ts on demand; rebuild only when a source file changed
async function newestSource(): Promise<number> {
  let newest = 0;
  for (const name of await readdir(join(dir, "src"), { recursive: true })) {
    if (name.endsWith(".ts")) newest = Math.max(newest, (await stat(join(dir, "src", name))).mtimeMs);
  }
  return newest;
}
let bundle: { stamp: number; code: string } | undefined;
async function appJs(): Promise<Response> {
  const stamp = await newestSource();
  if (!bundle || bundle.stamp !== stamp) {
    const out = await Bun.build({ entrypoints: [join(dir, "src/main.ts")], target: "browser", minify: !process.env["DEBUG"], sourcemap: process.env["DEBUG"] ? "inline" : "none" });
    const first = out.outputs[0];
    if (!out.success || !first) return new Response(out.logs.join("\n"), { status: 500 });
    bundle = { stamp, code: await first.text() };
  }
  return new Response(bundle.code, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" } });
}

// ---- the store
const isStatus = (v: unknown): v is ReviewStatus => STATUSES.some((s) => s === v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A stored mark as the file holds it. A mark from before hashes existed gets "", which never matches. */
function parseStored(raw: unknown): Stored | null {
  if (!isRecord(raw) || !isStatus(raw["status"]) || typeof raw["comment"] !== "string") return null;
  const { status, comment, updatedAt, contentHash } = raw;
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
  return { status, comment, updatedAt, contentHash: typeof contentHash === "string" ? contentHash : "" };
}

async function readStore(path: string): Promise<{ store: Store; legacy: number }> {
  const f = Bun.file(path);
  if (!(await f.exists())) return { store: {}, legacy: 0 };
  const raw: unknown = await f.json();
  const store: Store = {};
  let legacy = 0;
  if (isRecord(raw)) {
    for (const [id, m] of Object.entries(raw)) {
      const s = parseStored(m);
      if (!s) continue;
      if (!isRecord(m) || typeof m["contentHash"] !== "string") legacy++;
      store[id] = s;
    }
  }
  return { store, legacy };
}

let queue: Promise<unknown> = Promise.resolve();
/** Serialised read-modify-write; the temp file lives in the same folder so rename is atomic. */
function mutate<T>(path: string, fn: (all: Store) => T): Promise<T> {
  const run = queue.then(async () => {
    const { store } = await readStore(path);
    const result = fn(store);
    const tmp = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await Bun.write(tmp, JSON.stringify(store, null, 2) + "\n");
    await rename(tmp, path);
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

const withFlag = (m: Stored, hashes: ReadonlyMap<string, string>, id: string): Stored & { outdated: boolean } => {
  const now = hashes.get(id);
  return { ...m, outdated: now !== undefined && now !== m.contentHash };
};

/** Rewrite stores that hold marks from before contentHash existed, so every mark has the field. */
async function migrate(): Promise<void> {
  for (const ds of DATASETS) {
    const path = storePathOf(ds);
    const { legacy } = await readStore(path);
    if (legacy > 0) {
      await mutate(path, () => undefined);
      console.log(`${ds.id}: ${legacy} marks from before content hashes now carry an empty hash, so they show as out of date until re-reviewed`);
    }
  }
}

// ---- requests
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

function parseMark(raw: unknown): { status: ReviewStatus; comment: string; updatedAt: number } | string {
  if (!isRecord(raw)) return "body must be an object";
  const { status, comment, updatedAt } = raw;
  if (!isStatus(status)) return "status must be approved, change or question";
  if (typeof comment !== "string") return "comment must be a string";
  if (comment.length > MAX_COMMENT) return `comment is over ${MAX_COMMENT} characters`;
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return "updatedAt must be a number";
  return { status, comment, updatedAt };
}

async function readBody(req: Request, max: number): Promise<{ ok: true; value: unknown } | { ok: false; res: Response }> {
  const text = await req.text();
  if (text.length > max) return { ok: false, res: json({ error: "body too large" }, 413) };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, res: json({ error: "invalid JSON" }, 400) };
  }
}

/** POST /api/reviews: one operation on many marks, atomic. `set` returns what each id held before; `restore` puts that back. */
async function bulk(req: Request, ds: Dataset, hashes: ReadonlyMap<string, string>): Promise<Response> {
  const body = await readBody(req, MAX_BULK);
  if (!body.ok) return body.res;
  const b = body.value;
  if (!isRecord(b)) return json({ error: "body must be an object" }, 400);
  const path = storePathOf(ds);
  if (b["op"] === "set") {
    const mark = parseMark({ status: b["status"], comment: b["comment"], updatedAt: Date.now() });
    const ids = b["ids"];
    if (typeof mark === "string") return json({ error: mark }, 400);
    if (!Array.isArray(ids) || ids.some((i) => typeof i !== "string")) return json({ error: "ids must be a list of strings" }, 400);
    const unknown = ids.filter((i): i is string => typeof i === "string" && !hashes.has(i));
    if (unknown.length > 0) return json({ error: `unknown ids: ${unknown.slice(0, 3).join(", ")}` }, 400);
    const out = await mutate(path, (all) => {
      const previous: Record<string, Stored | null> = {};
      const marks: Record<string, Stored & { outdated: boolean }> = {};
      for (const id of ids) {
        if (typeof id !== "string") continue;
        previous[id] = all[id] ?? null;
        const next: Stored = { ...mark, contentHash: hashes.get(id) ?? "" };
        all[id] = next;
        marks[id] = { ...next, outdated: false };
      }
      return { marks, previous };
    });
    return json(out);
  }
  if (b["op"] === "restore") {
    const prev = b["previous"];
    if (!isRecord(prev)) return json({ error: "previous must be an object" }, 400);
    const entries: [string, Stored | null][] = [];
    for (const [id, m] of Object.entries(prev)) {
      const s = m === null ? null : parseStored(m);
      if (m !== null && !s) return json({ error: `bad mark for ${id}` }, 400);
      entries.push([id, s]);
    }
    const marks = await mutate(path, (all) => {
      const out: Record<string, (Stored & { outdated: boolean }) | null> = {};
      for (const [id, s] of entries) {
        if (s) all[id] = s;
        else delete all[id];
        out[id] = s ? withFlag(s, hashes, id) : null;
      }
      return out;
    });
    return json({ marks });
  }
  return json({ error: "op must be set or restore" }, 400);
}

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const get = req.method === "GET" || req.method === "HEAD";
  if (url.pathname === "/app.js" && get) return appJs();
  const page = pages.get(url.pathname);
  if (page && get) return new Response(Bun.file(join(dir, page)), { headers: { "cache-control": "no-store" } });
  if (url.pathname === "/api/datasets" && get) return json(DATASETS.map(({ id, name }) => ({ id, name })));

  const ds = DATASETS.find((d) => d.id === (url.searchParams.get("ds") ?? DEFAULT_DATASET.id));
  if (!ds) return json({ error: "unknown dataset" }, 404);
  if (url.pathname === "/data/review.json" && get) return new Response(Bun.file(datasetPath(ds.review)), { headers: { "cache-control": "no-store", "content-type": "application/json" } });
  if (url.pathname === "/data/proposal.json" && get) return new Response(Bun.file(datasetPath(ds.proposal)), { headers: { "cache-control": "no-store", "content-type": "application/json" } });

  if (url.pathname === "/api/reviews") {
    const hashes = await hashesOf(ds);
    if (get) {
      const { store } = await readStore(storePathOf(ds));
      return json(Object.fromEntries(Object.entries(store).map(([id, m]) => [id, withFlag(m, hashes, id)])));
    }
    if (req.method === "POST") return bulk(req, ds, hashes);
    return json({ error: "method not allowed" }, 405);
  }
  const prefix = "/api/reviews/";
  if (url.pathname.startsWith(prefix)) {
    let id: string;
    try { id = decodeURIComponent(url.pathname.slice(prefix.length)); } catch { return json({ error: "bad id" }, 400); }
    if (!id) return json({ error: "missing id" }, 400);
    const path = storePathOf(ds);
    if (req.method === "PUT") {
      const hashes = await hashesOf(ds);
      const hash = hashes.get(id);
      if (hash === undefined) return json({ error: `unknown id ${id}` }, 400);
      const body = await readBody(req, MAX_BODY);
      if (!body.ok) return body.res;
      const r = parseMark(body.value);
      if (typeof r === "string") return json({ error: r }, 400);
      const stored: Stored = { ...r, contentHash: hash };
      await mutate(path, (all) => { all[id] = stored; });
      return json({ ...stored, outdated: false });
    }
    if (req.method === "DELETE") {
      await mutate(path, (all) => { delete all[id]; });
      return json({});
    }
    return json({ error: "method not allowed" }, 405);
  }
  return json({ error: "not found" }, 404);
}

function start(port: number) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch: (req) => handle(req).catch((e: unknown) => json({ error: e instanceof Error ? e.message : "server error" }, 500)),
  });
}

await migrate();
const base = Number(process.env["PORT"] ?? 4173);
for (let port = base; port < base + 50; port++) {
  try {
    const s = start(port);
    console.log(`Roadmap review: http://127.0.0.1:${s.port}/`);
    break;
  } catch (e) {
    if ((e as { code?: string }).code !== "EADDRINUSE") throw e;
  }
}
