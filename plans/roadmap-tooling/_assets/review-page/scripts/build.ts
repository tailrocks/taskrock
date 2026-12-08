// Usage: bun run build [outdir]   (default outdir: dist/)
// The production bundle: dist/app.<hash>.js and dist/app.<hash>.css, minified, named by content, and dist/manifest.json.
// Fails on any build error, so a broken bundle never reaches the server.
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = join(import.meta.dir, "..");
const dist = process.argv[2] ? resolve(process.argv[2]) : join(root, "dist");
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
const out = await Bun.build({ entrypoints: [join(root, "src/main.ts"), join(root, "app.css")], target: "browser", minify: true, naming: "[name].[hash].[ext]", outdir: dist });
if (!out.success) {
  for (const l of out.logs) console.error(l);
  process.exit(1);
}
const name = (ext: string): string => {
  const o = out.outputs.find((x) => x.path.endsWith(ext));
  if (!o) throw new Error(`no ${ext} output`);
  return o.path.slice(dist.length + 1);
};
const manifest = { js: name(".js"), css: name(".css") };
await Bun.write(join(dist, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
for (const o of out.outputs) console.log(`${o.path.slice(root.length + 1)}  ${(o.size / 1024).toFixed(1)} KB`);
