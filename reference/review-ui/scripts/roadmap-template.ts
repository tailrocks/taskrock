import { join } from "node:path";
import { styles } from "../src/roadmap/assets";
import { template } from "../src/roadmap/document";

const dir = join(import.meta.dir, "../src/roadmap");
const build = await Bun.build({ entrypoints: [join(dir, "client.ts")], target: "browser", format: "iife", minify: true });
if (!build.success || build.outputs.length !== 1 || !build.outputs[0]) throw new AggregateError(build.logs, "Expected one browser bundle");
const shell = template(await styles(), await build.outputs[0].text());
await Bun.write(Bun.argv[2] ?? join(import.meta.dir, "../dist/template.html"), shell);
