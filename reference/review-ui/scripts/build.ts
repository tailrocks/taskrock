// Usage: bun run build [outdir]   (default outdir: dist/)
// The production bundle: dist/main.<hash>.js (the page), dist/zoom-island-<hash>.js (React and the canvas library, loaded after the page has its first content),
// their stylesheets main.<hash>.css (the canvas's) and app.<hash>.css (the page's), minified, named by content, and dist/manifest.json.
// Fails on any build error, so a broken bundle never reaches the server.
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { checkOutput } from "./build-output";

const root = join(import.meta.dir, "..");
const standard = join(root, "dist");
const dist = process.argv[2] ? resolve(process.argv[2]) : standard;
await checkOutput(root, dist);
if (dist === standard) await rm(standard, { recursive: true, force: true });
const out = await Bun.build({ entrypoints: [join(root, "src/main.ts"), join(root, "app.css")], target: "browser", minify: true, splitting: true, naming: { entry: "[name].[hash].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name].[hash].[ext]" }, outdir: dist, define: { "process.env.NODE_ENV": '"production"' } });
if (!out.success) {
  for (const l of out.logs) console.error(l);
  process.exit(1);
}
const name = (ext: string, from = ""): string => {
  const o = out.outputs.find((x) => x.path.endsWith(ext) && x.path.slice(dist.length + 1).startsWith(from));
  if (!o) throw new Error(`no ${from}*${ext} output`);
  return o.path.slice(dist.length + 1);
};
const main = { js: name(".js", "main."), css: name(".css", "app."), island: name(".css", "main.") };
/** The files the page loads by name: every other script the build wrote (the chunk the page imports when it needs the canvas). */
const chunks = out.outputs.map((o) => o.path.slice(dist.length + 1)).filter((f) => f.endsWith(".js") && f !== main.js);
const manifest = { ...main, chunks };
await Bun.write(join(dist, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
for (const o of out.outputs) console.log(`${o.path.slice(root.length + 1)}  ${(o.size / 1024).toFixed(1)} KB`);
