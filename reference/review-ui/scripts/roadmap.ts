import { join } from "node:path";
import { roadmap } from "../src/roadmap/document";

const [input, instant, output] = Bun.argv.slice(2);
if (!input || !instant || !output) throw new Error("Usage: bun scripts/roadmap.ts REPORT.json EVALUATED_AT OUTPUT.html");
const source = await Bun.file(input).text();
const shell = await Bun.file(join(import.meta.dir, "../dist/template.html")).text();
await Bun.write(output, roadmap(source, Date.parse(instant), shell));
