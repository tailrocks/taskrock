import { createHash } from "node:crypto";
import { esc, html, raw } from "../html";
import { symbols } from "./assets";
import { Snapshot } from "./model";

export function template(css: string, bundle: string) {
  const script = bundle.replace(/<\/script/gi, "<\\/script");
  const hash = createHash("sha256").update(script).digest("base64");
  return html`<!doctype html>
<html lang="en" data-color-mode="auto" data-light-theme="light" data-dark-theme="dark"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>TaskRock roadmap</title>
<style>${raw(css)}</style></head><body>
<noscript>Enable JavaScript for the interactive roadmap. The checked plan follows.</noscript>
${symbols()}
<pre id="report" data-at="__AT__">__REPORT__</pre>
<script>${raw(script)}</script></body></html>\n`.value;
}

export function roadmap(source: string, at: number, shell: string) {
  const snapshot = new Snapshot(JSON.parse(source), at);
  const digest = createHash("sha256").update(source).digest("hex");
  return shell.replace("__AT__", String(at)).replace("__REPORT__", () => esc(source))
    .replace("<!doctype html>", `<!doctype html>\n<!-- Report v${snapshot.report.schema_version} SHA-256 ${digest} -->`);
}
