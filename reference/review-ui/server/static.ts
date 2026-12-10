// The static site: the page and its bundle (bundled on each change in dev, prebuilt otherwise), and the headers every response carries.
import { join } from "node:path";
import { sha256hex } from "./approval-hash";
import { asset, type Asset } from "./data";

const ROOT = join(import.meta.dir, "..");


/**
 * The headers every response carries (static files, the API and errors alike). The page may only run its own bundle and the one
 * inline script in index.html (named by its hash, computed at start), load images from itself or data:, and never be framed.
 * `style-src 'unsafe-inline'` stays because markup built in src/ sets style attributes at about two dozen sites.
 */
export function securityHeaders(inlineScript: string): Record<string, string> {
  const hash = Buffer.from(sha256hex(inlineScript), "hex").toString("base64");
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
export interface Site {
  page(): Promise<Asset>;
  file(path: string): Promise<{ asset: Asset; cache: "revalidate" | "immutable" } | null>;
}

export async function devSite(): Promise<Site> {
  let bundle: { stamp: number; files: Map<string, Asset> } | null = null;
  const newest = async (): Promise<number> => {
    let n = 0;
    for await (const f of new Bun.Glob("src/**/*.{ts,tsx}").scan({ cwd: ROOT, absolute: true })) n = Math.max(n, Bun.file(f).lastModified);
    return n;
  };
  return {
    page: async () => asset(await Bun.file(join(ROOT, "index.html")).text(), "text/html; charset=utf-8"),
    file: async (path) => {
      if (path === "/app.css") return { asset: asset(await Bun.file(join(ROOT, "app.css")).text(), "text/css; charset=utf-8"), cache: "revalidate" };
      if (path !== "/app.js" && path !== "/island.css" && !/^\/[\w.-]+\.js$/.test(path)) return null;
      const stamp = await newest();
      if (!bundle || bundle.stamp !== stamp) {
        const out = await Bun.build({ entrypoints: [join(ROOT, "src/main.ts")], target: "browser", splitting: true, sourcemap: "inline", naming: { entry: "[name].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name].[ext]" }, define: { "process.env.NODE_ENV": '"production"' } });
        if (!out.success) throw new Error(`build failed:\n${out.logs.join("\n")}`);
        const files = new Map<string, Asset>();
        for (const o of out.outputs) {
          const name = o.path.replace(/^\.\//, "").split("/").pop() ?? o.path;
          const key = name === "main.js" ? "/app.js" : name.endsWith(".css") ? "/island.css" : `/${name}`;
          files.set(key, asset(await o.text(), name.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8"));
        }
        bundle = { stamp, files };
      }
      const hit = bundle.files.get(path);
      return hit ? { asset: hit, cache: "revalidate" } : null;
    },
  };
}

export async function builtSite(dist: string): Promise<Site> {
  const manifest = Bun.file(join(dist, "manifest.json"));
  if (!(await manifest.exists())) throw new Error("dist/ is missing. Run: bun run build (or start the server with --dev)");
  const m: unknown = await manifest.json();
  if (typeof m !== "object" || m === null || !("js" in m) || !("css" in m) || typeof m.js !== "string" || typeof m.css !== "string" || !("island" in m) || typeof m.island !== "string" || !("chunks" in m) || !Array.isArray(m.chunks) || !m.chunks.every((c) => typeof c === "string")) throw new Error("dist/manifest.json is not valid. Run: bun run build");
  const files = new Map<string, Asset>();
  files.set(`/${m.js}`, asset(await Bun.file(join(dist, m.js)).text(), "text/javascript; charset=utf-8"));
  files.set(`/${m.css}`, asset(await Bun.file(join(dist, m.css)).text(), "text/css; charset=utf-8"));
  files.set(`/${m.island}`, asset(await Bun.file(join(dist, m.island)).text(), "text/css; charset=utf-8"));
  for (const c of m.chunks) files.set(`/${c}`, asset(await Bun.file(join(dist, c)).text(), "text/javascript; charset=utf-8"));
  const page = asset((await Bun.file(join(ROOT, "index.html")).text()).replace('"/app.js"', `"/${m.js}"`).replace('"/app.css"', `"/${m.css}"`).replace('"/island.css"', `"/${m.island}"`), "text/html; charset=utf-8");
  return {
    page: async () => page,
    file: async (path) => {
      const a = files.get(path);
      return a ? { asset: a, cache: "immutable" } : null;
    },
  };
}
