import { styles } from "../src/roadmap/primer";
import { join } from "node:path";
import { roadmap } from "../src/roadmap/document";

const [input, instant, output] = Bun.argv.slice(2);
if (!input || !instant || !output) throw new Error("Usage: bun scripts/roadmap.ts REPORT.json EVALUATED_AT OUTPUT.html");
const source = await Bun.file(input).text();
const dir = join(import.meta.dir, "../src/roadmap");
const css = await styles();
const build = await Bun.build({ entrypoints: [join(dir, "client.ts")], target: "browser", format: "iife", minify: true });
if (!build.success || build.outputs.length !== 1 || !build.outputs[0]) throw new AggregateError(build.logs, "Expected one browser bundle");
const page = roadmap(source, Date.parse(instant), css, await build.outputs[0].text());
await Bun.write(output, page);
