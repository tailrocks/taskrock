// Usage: bun scripts/data-health.ts [plan id]
// What is wrong with the issue text of each plan, as counts (server/health.ts). It reports and exits 0.
import { loadConfig } from "../server/config";
import { dataHealth, REPORT } from "../server/health";
import { ReviewFile } from "../src/schema";

export { dataHealth, REPORT, type Health } from "../server/health";

if (import.meta.main) {
  const config = await loadConfig(process.env["CONFIG"]);
  const only = process.argv[2];
  for (const ds of config.datasets.filter((d) => !only || d.id === only)) {
    const h = dataHealth(ReviewFile.parse(await Bun.file(ds.review).json()).issues);
    console.log(`${ds.id}:`);
    for (const [k, label] of REPORT) console.log(`  ${String(h[k]).padStart(5)}  ${label}`);
  }
}
