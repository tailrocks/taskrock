// The HTTP API and the static site, as one fetch handler (server.ts serves it; the tests call it directly).
//
// Trust: the server listens on loopback only. Every request must name a loopback Host (no DNS rebinding), and every
// write must come from this site: an Origin equal to the request's own origin, and a JSON body. A foreign page cannot
// send either without a CORS preflight, which this server never answers.
//
// A mark is tied to the content it was given on: the server stores the content hash of its review target
// (src/targets.ts) and reports `outdated` once that content changes. Marks never carry a hash the client made up.
import { join } from "node:path";
import { BulkBody, MarkBody, type StoredMarkT, type ReviewT } from "../src/schema";
import type { Config, Dataset } from "./config";
import { asset, DataError, loadDataset, type Asset } from "./data";
import { FileStore, StoreUnreadable, type Marks } from "./store";

const ROOT = join(import.meta.dir, "..");
const MAX_PUT = 64 * 1024;
const MAX_POST = 1024 * 1024;
export const MAX_REQUEST = MAX_POST;
const UNDO_TTL = 30 * 60 * 1000;
const UNDO_KEEP = 50;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface AppOptions {
  readonly config: Config;
  /** Bundle src/ on each change instead of serving the prebuilt dist/. */
  readonly dev: boolean;
  /** The folder of the prebuilt bundle (scripts/build.ts); default: dist/ next to server.ts. */
  readonly dist?: string;
  readonly log?: (msg: string) => void;
}

/** True when the Accept-Encoding header allows gzip: a listed `gzip` (or `*`) whose q-value is above zero. */
export function acceptsGzip(header: string | null): boolean {
  let q: number | null = null;
  for (const part of (header ?? "").split(",")) {
    const [name = "", ...params] = part.trim().toLowerCase().split(";");
    if (name.trim() !== "gzip" && name.trim() !== "*") continue;
    const given = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const v = given ? Number(given.slice(2)) : 1;
    const value = Number.isFinite(v) ? v : 0;
    if (name.trim() === "gzip" || q === null) q = value;
  }
  return q !== null && q > 0;
}

/** True when an If-None-Match header names this entity (weak or strong: the bytes behind both encodings are the same content). */
function etagMatches(header: string | null, etag: string): boolean {
  return (header ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
}

const json = (body: unknown, status = 200): Response => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (status: number, error: string): Response => json({ error }, status);

function serve(a: Asset, req: Request, cache: "revalidate" | "immutable"): Response {
  const gz = acceptsGzip(req.headers.get("accept-encoding"));
  // A compressed body is a different byte string for the same content: its validator is weak.
  const headers: Record<string, string> = { "content-type": a.type, etag: gz ? `W/${a.etag}` : a.etag, "cache-control": cache === "immutable" ? "public, max-age=31536000, immutable" : "no-cache", vary: "accept-encoding" };
  if (etagMatches(req.headers.get("if-none-match"), a.etag)) return new Response(null, { status: 304, headers });
  if (gz) headers["content-encoding"] = "gzip";
  return new Response(req.method === "HEAD" ? null : gz ? a.gzip : a.body, { headers });
}

/**
 * The headers every response carries (static files, the API and errors alike). The page may only run its own bundle and the one
 * inline script in index.html (named by its hash, computed at start), load images from itself or data:, and never be framed.
 * `style-src 'unsafe-inline'` stays because markup built in src/ sets style attributes at about two dozen sites.
 */
export function securityHeaders(inlineScript: string): Record<string, string> {
  const hash = new Bun.CryptoHasher("sha256").update(inlineScript).digest("base64");
  return {
    "content-security-policy": `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'sha256-${hash}'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`,
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  };
}

/** The text of the one inline <script> in index.html: the theme and mode setup that runs before first paint. */
export function inlineScriptOf(indexHtml: string): string {
  const m = /<script>([\s\S]*?)<\/script>/.exec(indexHtml);
  if (!m || m[1] === undefined) throw new Error("index.html has no inline <script> to name in the Content-Security-Policy");
  return m[1];
}

// ---- static files: on demand in dev, prebuilt (scripts/build.ts) otherwise
interface Site {
  page(): Promise<Asset>;
  file(path: string): Promise<{ asset: Asset; cache: "revalidate" | "immutable" } | null>;
}

async function devSite(): Promise<Site> {
  let bundle: { stamp: number; js: Asset } | null = null;
  const newest = async (): Promise<number> => {
    let n = 0;
    for await (const f of new Bun.Glob("src/**/*.ts").scan({ cwd: ROOT, absolute: true })) n = Math.max(n, Bun.file(f).lastModified);
    return n;
  };
  return {
    page: async () => asset(await Bun.file(join(ROOT, "index.html")).text(), "text/html; charset=utf-8"),
    file: async (path) => {
      if (path === "/app.css") return { asset: asset(await Bun.file(join(ROOT, "app.css")).text(), "text/css; charset=utf-8"), cache: "revalidate" };
      if (path !== "/app.js") return null;
      const stamp = await newest();
      if (!bundle || bundle.stamp !== stamp) {
        const out = await Bun.build({ entrypoints: [join(ROOT, "src/main.ts")], target: "browser", sourcemap: "inline" });
        const first = out.outputs[0];
        if (!out.success || !first) throw new Error(`build failed:\n${out.logs.join("\n")}`);
        bundle = { stamp, js: asset(await first.text(), "text/javascript; charset=utf-8") };
      }
      return { asset: bundle.js, cache: "revalidate" };
    },
  };
}

async function builtSite(dist: string): Promise<Site> {
  const manifest = Bun.file(join(dist, "manifest.json"));
  if (!(await manifest.exists())) throw new Error("dist/ is missing. Run: bun run build (or start the server with --dev)");
  const m: unknown = await manifest.json();
  if (typeof m !== "object" || m === null || !("js" in m) || !("css" in m) || typeof m.js !== "string" || typeof m.css !== "string") throw new Error("dist/manifest.json is not valid. Run: bun run build");
  const files = new Map<string, Asset>();
  files.set(`/${m.js}`, asset(await Bun.file(join(dist, m.js)).text(), "text/javascript; charset=utf-8"));
  files.set(`/${m.css}`, asset(await Bun.file(join(dist, m.css)).text(), "text/css; charset=utf-8"));
  const page = asset((await Bun.file(join(ROOT, "index.html")).text()).replace('"/app.js"', `"/${m.js}"`).replace('"/app.css"', `"/${m.css}"`), "text/html; charset=utf-8");
  return {
    page: async () => page,
    file: async (path) => {
      const a = files.get(path);
      return a ? { asset: a, cache: "immutable" } : null;
    },
  };
}

// ---- undo: "Approve all" hands back a one-time token; the marks it replaced stay on the server, so Undo cannot forge any
interface Undo {
  readonly ds: string;
  readonly at: number;
  readonly previous: Readonly<Record<string, StoredMarkT | null>>;
}

export interface App {
  readonly fetch: (req: Request) => Promise<Response>;
  /** Rewrite old store files once; call it after the port is bound. */
  readonly migrate: () => Promise<void>;
  /** Release the store locks. */
  readonly close: () => Promise<void>;
}

export async function createApp(o: AppOptions): Promise<App> {
  const log = o.log ?? ((m: string) => console.warn(m));
  const site = o.dev ? await devSite() : await builtSite(o.dist ?? join(ROOT, "dist"));
  const secure = securityHeaders(inlineScriptOf(await Bun.file(join(ROOT, "index.html")).text()));
  const stores = new Map(o.config.datasets.map((d) => [d.id, new FileStore(d.reviews, log)]));
  // One writer per store file: a second server (or a script) on the same marks would lose updates. Taking the locks is the first thing
  // that can fail, and a failure releases the ones already taken.
  const taken: FileStore[] = [];
  try {
    for (const st of stores.values()) {
      await st.lock();
      taken.push(st);
    }
  } catch (e) {
    for (const st of taken) await st.unlock();
    throw e;
  }
  const undos = new Map<string, Undo>();
  const storeOf = (ds: Dataset): FileStore => {
    const s = stores.get(ds.id);
    if (!s) throw new Error(`no store for ${ds.id}`);
    return s;
  };
  const flag = (m: StoredMarkT, hashes: ReadonlyMap<string, string>, id: string): ReviewT => {
    const now = hashes.get(id);
    return { ...m, outdated: now !== undefined && now !== m.contentHash };
  };

  /** Marks from before content hashes, and invalid entries, are rewritten once, after the port is bound. A plan whose store cannot be read, or holds nothing that looks like a mark, is left alone. */
  async function migrate(): Promise<void> {
    for (const ds of o.config.datasets) {
      try {
        const r = await storeOf(ds).read();
        if (r.legacy === 0 && Object.keys(r.bad).length === 0) continue;
        if (Object.keys(r.marks).length === 0) {
          log(`${ds.id}: the review store holds no marks and ${Object.keys(r.bad).length} other entries; it was left untouched (is the "reviews" path right?)`);
          continue;
        }
        await storeOf(ds).mutate(() => undefined);
        log(`${ds.id}: ${r.legacy} marks from before content hashes show as out of date; ${Object.keys(r.bad).length} invalid entries were quarantined`);
      } catch (e) {
        log(`${ds.id}: the review store was left untouched: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  async function body(req: Request, max: number): Promise<unknown> {
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (declared > max) throw new HttpError(413, "body too large");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.byteLength > max) throw new HttpError(413, "body too large");
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new HttpError(400, "invalid JSON");
    }
  }

  async function bulk(req: Request, ds: Dataset, hashes: ReadonlyMap<string, string>): Promise<Response> {
    const b = BulkBody.safeParse(await body(req, MAX_POST));
    if (!b.success) return fail(400, "the body must be {op:\"set\", ids, status:\"approved\"} or {op:\"restore\", undo}");
    const store = storeOf(ds);
    if (b.data.op === "set") {
      const ids = [...new Set(b.data.ids)];
      const unknown = ids.filter((i) => !hashes.has(i));
      if (unknown.length > 0) return fail(400, `unknown ids: ${unknown.slice(0, 3).join(", ")}`);
      const at = Date.now();
      const out = await store.mutate((all) => {
        const previous: Record<string, StoredMarkT | null> = {};
        const marks: Record<string, ReviewT> = {};
        for (const id of ids) {
          const before = all[id] ?? null;
          previous[id] = before;
          // Approving keeps what was written: a comment is never lost to "Approve all".
          const next: StoredMarkT = { status: "approved", comment: before?.comment ?? "", updatedAt: at, contentHash: hashes.get(id) ?? "" };
          all[id] = next;
          marks[id] = { ...next, outdated: false };
        }
        return { marks, previous };
      });
      for (const [k, u] of undos) if (at - u.at > UNDO_TTL) undos.delete(k);
      while (undos.size >= UNDO_KEEP) {
        const oldest = undos.keys().next().value;
        if (oldest === undefined) break;
        undos.delete(oldest);
      }
      const token = crypto.randomUUID();
      undos.set(token, { ds: ds.id, at, previous: out.previous });
      const previous = Object.fromEntries(Object.entries(out.previous).map(([id, m]) => [id, m ? { status: m.status, outdated: flag(m, hashes, id).outdated } : null]));
      return json({ marks: out.marks, previous, undo: token });
    }
    const u = undos.get(b.data.undo);
    if (!u || u.ds !== ds.id || Date.now() - u.at > UNDO_TTL) return fail(410, "this undo has expired");
    undos.delete(b.data.undo);
    const marks = await store.mutate((all) => {
      const out: Record<string, ReviewT | null> = {};
      for (const [id, m] of Object.entries(u.previous)) {
        if (m) all[id] = m;
        else delete all[id];
        out[id] = m ? flag(m, hashes, id) : null;
      }
      return out;
    });
    return json({ marks });
  }

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (!LOOPBACK.has(url.hostname)) return fail(421, "this server answers on 127.0.0.1 and localhost only");
    const read = req.method === "GET" || req.method === "HEAD";
    if (!read) {
      if (req.headers.get("origin") !== url.origin) return fail(403, "writes must come from this site");
      if (req.method !== "DELETE" && !(req.headers.get("content-type") ?? "").startsWith("application/json")) return fail(415, "the body must be JSON (content-type: application/json)");
    }
    if (read && (url.pathname === "/" || url.pathname === "/index.html")) return serve(await site.page(), req, "revalidate");
    if (read && url.pathname === "/api/datasets") return json(o.config.datasets.map(({ id, name }) => ({ id, name })));
    if (read && url.pathname === "/api/health") return json({ ok: true, stores: Object.fromEntries(o.config.datasets.map((d) => [d.id, new Bun.CryptoHasher("sha256").update(d.reviews).digest("hex").slice(0, 16)])) });
    if (read && !url.pathname.startsWith("/api/") && !url.pathname.startsWith("/data/")) {
      const f = await site.file(url.pathname);
      return f ? serve(f.asset, req, f.cache) : fail(404, "not found");
    }

    const ds = o.config.datasets.find((d) => d.id === (url.searchParams.get("ds") ?? o.config.datasets[0].id));
    if (!ds) return fail(404, "unknown plan");
    const data = await loadDataset(ds);
    if (read && url.pathname === "/data/plan.json") return serve(data.plan, req, "revalidate");
    if (read && url.pathname === "/data/sections.json") {
      const s = data.sections.get(url.searchParams.get("id") ?? "");
      return s ? Response.json(s, { headers: { "cache-control": "no-cache" } }) : fail(404, "unknown issue");
    }

    if (url.pathname === "/api/reviews") {
      if (read) {
        const { marks } = await storeOf(ds).read();
        return json(Object.fromEntries(Object.entries(marks).map(([id, m]) => [id, flag(m, data.hashes, id)])));
      }
      if (req.method === "POST") return bulk(req, ds, data.hashes);
      return fail(405, "method not allowed");
    }
    const prefix = "/api/reviews/";
    if (url.pathname.startsWith(prefix)) {
      let id: string;
      try {
        id = decodeURIComponent(url.pathname.slice(prefix.length));
      } catch {
        return fail(400, "bad id");
      }
      const hash = data.hashes.get(id);
      if (hash === undefined) return fail(400, "unknown id");
      if (req.method === "PUT") {
        const m = MarkBody.safeParse(await body(req, MAX_PUT));
        if (!m.success) return fail(400, "the body must be {status: approved|change|question, comment} with a comment of at most 10,000 characters");
        const stored: StoredMarkT = { status: m.data.status, comment: m.data.comment, updatedAt: Date.now(), contentHash: hash };
        await storeOf(ds).mutate((all: Marks) => {
          all[id] = stored;
        });
        return json({ ...stored, outdated: false });
      }
      if (req.method === "DELETE") {
        await storeOf(ds).mutate((all: Marks) => {
          delete all[id];
        });
        return json({});
      }
      return fail(405, "method not allowed");
    }
    return fail(404, "not found");
  }

  const withHeaders = (res: Response): Response => {
    for (const [k, v] of Object.entries(secure)) res.headers.set(k, v);
    return res;
  };
  return {
    fetch: (req) =>
      handle(req)
        .catch((e: unknown) => {
          if (e instanceof HttpError) return fail(e.status, e.message);
          if (e instanceof StoreUnreadable) return fail(503, `Reviews cannot be read or saved: ${e.message}. The file was left as it is.`);
          if (e instanceof DataError) return fail(503, e.message);
          log(`server error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
          return fail(500, "server error");
        })
        .then(withHeaders),
    migrate,
    close: async () => {
      for (const st of stores.values()) await st.unlock();
    },
  };
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
