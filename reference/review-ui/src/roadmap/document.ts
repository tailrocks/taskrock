import { createHash } from "node:crypto";
import { html, raw } from "../html";
import { revealHidden } from "../hidden";
import { Snapshot, type Report } from "./model";
import { symbols } from "./primer";
import { pages } from "./pages";

export function roadmap(source: string, at: number, css: string, bundle: string) {
  const report: Report = JSON.parse(source, (_, value) => typeof value === "string" ? revealHidden(value) : value);
  const s = new Snapshot(report, at);
  const script = bundle.replace(/<\/script/gi, "<\\/script");
  const hash = createHash("sha256").update(script).digest("base64");
  const digest = createHash("sha256").update(source).digest("hex");
  const content = pages(s);
  return html`<!doctype html>
<html lang="en" data-color-mode="auto" data-light-theme="light" data-dark-theme="dark"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${report.plan.id} · TaskRock roadmap</title>
<style>${raw(css)}</style></head><body>
<noscript>All sections are shown below. Enable JavaScript for filtering and copying.</noscript>
<!-- Report v${report.schema_version} SHA-256 ${digest} -->
${symbols()}${content}
<script>${raw(script)}</script></body></html>`.value;
}
