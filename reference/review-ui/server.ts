// Usage: bun server.ts [--config <file>] [--port <n>] [--dev] [--test-hooks]
// Serves the plan review site on http://127.0.0.1:<port>/ (default 4173) for the plans in the config file
// (default taskrock-review.json). Without --dev it serves the prebuilt bundle from dist/ (bun run build).
// A busy port is an error: the server never moves to another port, so a script cannot reach the wrong server.
import { parseArgs } from "node:util";
import { createApp, MAX_REQUEST } from "./server/app";
import { DEFAULT_CONFIG, loadConfig } from "./server/config";

const { values } = parseArgs({ options: { config: { type: "string" }, port: { type: "string" }, dev: { type: "boolean" }, "test-hooks": { type: "boolean" } } });
const stop = (what: string): never => {
  console.error(what);
  process.exit(1);
};
const config = await loadConfig(values.config ?? DEFAULT_CONFIG).catch((e: unknown) => stop(`Cannot start: ${e instanceof Error ? e.message : String(e)}`));
const port = Number(values.port ?? process.env["PORT"] ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`invalid port ${values.port ?? process.env["PORT"]}`);
const app = await createApp({ config, dev: values.dev === true, testHooks: values["test-hooks"] === true }).catch((e: unknown) => stop(`Cannot start: ${e instanceof Error ? e.message : String(e)}`));
try {
  Bun.serve({ hostname: "127.0.0.1", port, maxRequestBodySize: MAX_REQUEST, fetch: app.fetch });
} catch (e) {
  await app.close();
  stop(`Cannot listen on 127.0.0.1:${port}: ${e instanceof Error ? e.message : String(e)}`);
}
// Old store files are rewritten only now that this process owns the port.
await app.migrate();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void app.close().finally(() => process.exit(0)));
console.log(`taskrock review: http://127.0.0.1:${port}/ (${values.dev ? "dev" : "built"}; plans from ${config.file})`);
