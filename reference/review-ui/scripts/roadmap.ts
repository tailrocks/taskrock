import { join } from "node:path";
import { roadmap } from "../src/roadmap/document";

const [input, output] = Bun.argv.slice(2);
if (!input || !output) throw new Error("Usage: bun scripts/roadmap.ts REPORT.json OUTPUT.html");
const source = await Bun.file(input).text();
const shell = await Bun.file(join(import.meta.dir, "../dist/template.html")).text();
await Bun.write(output, roadmap(source, shell));
