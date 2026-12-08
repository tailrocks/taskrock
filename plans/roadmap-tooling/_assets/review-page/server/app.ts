// The HTTP API and the static site, as one fetch handler (server.ts serves it; the tests call it directly).
//
// Trust: the server listens on loopback only. Every request must name a loopback Host (no DNS rebinding), and every
// write must come from this site: an Origin equal to the request's own origin, and a JSON body. A foreign page cannot
// send either without a CORS preflight, which this server never answers.
//
// A mark is a verdict on one issue, tied to the content it was given on. The page sends the hash it showed (`seen`) and the
// time of the mark it last saw (`base`); the server refuses a write whose `seen` is not the issue's hash now (409, nothing
// written) or whose `base` is not the stored mark's time (409: someone else wrote since). It reports `outdated` once the
// issue changes. A part or a task group holds no mark, only an "ask" (a change or a question); it is written over the time the
// page last saw too. The handlers are in api/: one file for marks, one for Approve many and Undo, one for asks.
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { sha256hex } from "./approval-hash";
import { loadApplied } from "./applied";
import { asksRoute } from "./api/asks";
import { changesRoute, markRoute, reviewsRoute } from "./api/reviews";
import type { Api, Call } from "./api/shared";
import type { Config, Dataset } from "./config";
import { asset, DataError, loadDataset, type Asset } from "./data";
import { compressJson, fail, HttpError, idAfter, isJson, json, LOOPBACK, MAX_POST, serve } from "./http";
import { builtSite, devSite, inlineScriptOf, securityHeaders } from "./static";
import { FileStore, StoreUnreadable } from "./store";

const ROOT = join(import.meta.dir, "..");
export const MAX_REQUEST = MAX_POST;

export interface AppOptions {
  readonly config: Config;
  /** Bundle src/ on each change instead of serving the prebuilt dist/. */
  readonly dev: boolean;
  /** The folder of the prebuilt bundle (scripts/build.ts); default: dist/ next to server.ts. */
  readonly dist?: string;
  readonly log?: (msg: string) => void;
  /** Serve `/api/health` (which store files the server holds): for the tests, never for the owner. */
  readonly testHooks?: boolean;
}

export interface App {
  readonly fetch: (req: Request) => Promise<Response>;
  /** Rewrite old store files once; call it after the port is bound. */
  readonly migrate: () => Promise<void>;
  /** Release the store locks. */
  readonly close: () => Promise<void>;
}

/** One route of the API: a path (exact, or a prefix ending in "/" that takes the id after it) and what answers it. */
type Route = readonly [path: string, handler: (api: Api, c: Call, id: string | undefined) => Promise<Response>];
const ROUTES: readonly Route[] = [
  ["/api/reviews", (api, c) => reviewsRoute(api, c)],
  ["/api/changes/", changesRoute],
  ["/api/reviews/", markRoute],
  ["/api/asks/", asksRoute],
];

/** Take every store lock, or none: a failure releases the ones already taken. One writer per store file, or a second server would lose updates. */
async function lockAll(stores: ReadonlyMap<string, FileStore>): Promise<void> {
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
}

/** Marks from before content hashes, and invalid entries, are rewritten once, after the port is bound. A plan whose store cannot be read, or holds nothing that looks like a mark, is left alone. */
async function migrateStores(api: Api, datasets: readonly Dataset[]): Promise<void> {
  for (const ds of datasets) {
    try {
      const r = await api.storeOf(ds).read();
      if (r.legacy === 0 && Object.keys(r.bad).length === 0) continue;
      if (Object.keys(r.marks).length === 0) {
        api.log(`${ds.id}: the review store holds no marks and ${Object.keys(r.bad).length} other entries; it was left untouched (is the "reviews" path right?)`);
        continue;
      }
      await api.storeOf(ds).mutate(() => undefined);
      api.log(`${ds.id}: ${r.legacy} marks from before content hashes show as out of date; ${Object.keys(r.bad).length} invalid entries were quarantined`);
      await api.storeOf(ds).pruneSeen();
    } catch (e) {
      api.log(`${ds.id}: the review store was left untouched: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

export async function createApp(o: AppOptions): Promise<App> {
  const log = o.log ?? ((m: string) => console.warn(m));
  const site = o.dev ? await devSite() : await builtSite(o.dist ?? join(ROOT, "dist"));
  const secure = securityHeaders(inlineScriptOf(await Bun.file(join(ROOT, "index.html")).text()));
  const stores = new Map(o.config.datasets.map((d) => [d.id, new FileStore(d.reviews, log)]));
  await lockAll(stores);
  const api: Api = {
    log,
    storeOf: (ds) => {
      const s = stores.get(ds.id);
      if (!s) throw new Error(`no store for ${ds.id}`);
      return s;
    },
    undos: new Map(),
    done: new Map(),
  };
  const appliedCache = new Map<string, { stamp: string; asset: Asset }>();

  /** The apply result changes every second during an apply: it is not part of the plan, so it has its own validator and the plan's never moves. */
  async function appliedAsset(c: Call): Promise<Asset> {
    const { ds, data } = c;
    const st = ds.applied ? await lstat(ds.applied).catch(() => null) : null;
    const stamp = `${st ? `${st.mtimeMs}:${st.size}:${st.ino}` : "none"}|${data.digest}`;
    let hit = appliedCache.get(ds.id);
    if (!hit || hit.stamp !== stamp) {
      hit = { stamp, asset: asset(JSON.stringify(await loadApplied(ds.applied, { plan: ds.id, digest: data.digest })), "application/json") };
      appliedCache.set(ds.id, hit);
    }
    return hit.asset;
  }

  /** What is read, not written: the plan, its summaries, one issue's sections, the apply result. */
  async function dataRoute(c: Call): Promise<Response | null> {
    const { req, url, data } = c;
    if (url.pathname === "/data/plan.json") return serve(data.plan, req, "revalidate");
    if (url.pathname === "/data/applied.json") return serve(await appliedAsset(c), req, "revalidate");
    if (url.pathname === "/data/summaries.json") return serve(data.summaries, req, "revalidate");
    if (url.pathname === "/data/sections.json") {
      const s = data.sections.get(url.searchParams.get("id") ?? "");
      return s ? Response.json(s, { headers: { "cache-control": "no-cache" } }) : fail(404, "unknown issue");
    }
    return null;
  }

  /** The page, its bundle and the lists that need no plan. */
  async function siteRoute(req: Request, url: URL): Promise<Response | null> {
    if (url.pathname === "/" || url.pathname === "/index.html") return serve(await site.page(), req, "revalidate");
    if (url.pathname === "/api/datasets") return json(o.config.datasets.map(({ id, name }) => ({ id, name })));
    if (o.testHooks === true && url.pathname === "/api/health") return json({ ok: true, stores: Object.fromEntries(o.config.datasets.map((d) => [d.id, sha256hex(d.reviews).slice(0, 16)])) });
    if (!url.pathname.startsWith("/api/") && !url.pathname.startsWith("/data/")) {
      const f = await site.file(url.pathname);
      return f ? serve(f.asset, req, f.cache) : fail(404, "not found");
    }
    return null;
  }

  async function handle(req: Request): Promise<Response> {
    // A request with no Host header (HTTP/1.0) reaches us as a bare path, which is not an address: it is a bad request, not a server error.
    const url = URL.parse(req.url);
    if (url === null) return fail(400, "the request has no Host header or its address is not valid");
    if (!LOOPBACK.has(url.hostname)) return fail(421, "this server answers on 127.0.0.1 and localhost only");
    const read = req.method === "GET" || req.method === "HEAD";
    if (!read) {
      if (req.headers.get("origin") !== url.origin) return fail(403, "writes must come from this site");
      if (req.method !== "DELETE" && !isJson(req.headers.get("content-type"))) return fail(415, "the body must be JSON (content-type: application/json)");
    }
    if (read) {
      const page = await siteRoute(req, url);
      if (page) return page;
    }
    const ds = o.config.datasets.find((d) => d.id === (url.searchParams.get("ds") ?? o.config.datasets[0].id));
    if (!ds) return fail(404, "unknown plan");
    const c: Call = { req, url, ds, data: await loadDataset(ds, log) };
    if (read) {
      const data = await dataRoute(c);
      if (data) return data;
    }
    for (const [path, handler] of ROUTES) {
      if (path.endsWith("/")) {
        const id = idAfter(url.pathname, path);
        if (id !== null) return handler(api, c, id);
      } else if (url.pathname === path) return handler(api, c, undefined);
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
        .then((res) => compressJson(req, res))
        .catch((e: unknown) => {
          if (e instanceof HttpError) return fail(e.status, e.message);
          if (e instanceof StoreUnreadable) return fail(503, `Reviews cannot be read or saved: ${e.message}. The file was left as it is.`);
          if (e instanceof DataError) return fail(503, e.message);
          log(`server error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
          return fail(500, "server error");
        })
        .then(withHeaders),
    migrate: () => migrateStores(api, o.config.datasets),
    close: async () => {
      for (const st of stores.values()) await st.unlock();
    },
  };
}
