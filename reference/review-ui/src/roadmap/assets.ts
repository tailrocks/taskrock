import { join } from "node:path";
import { html, raw } from "../html";

import { glyphs } from "./primer";

const icons: Record<string, { toSVG(): string }> = require("@primer/octicons");

export function symbols() {
  return html`<svg hidden aria-hidden="true">${glyphs.map(name => {
    const svg = icons[name]!.toSVG();
    return raw(svg.replace(/^<svg .*?viewBox="([^"]+)".*?>/, `<symbol id="oct-${name}" viewBox="$1">`).replace("</svg>", "</symbol>"));
  })}</svg>`;
}

export async function styles() {
  const root = join(import.meta.dir, "../..");
  const read = (path: string) => Bun.file(join(root, path)).text();
  const primer = "node_modules/@primer";
  const tokens = `${primer}/primitives/dist/css`;
  const imports = (await read(`${tokens}/primitives.css`)).matchAll(/@import '\.\/(.+?\.css)'/g);
  const files = [
    ...Array.from(imports, m => `${tokens}/${m[1]}`),
    ...["light", "dark", "dark-dimmed"].map(t => `${tokens}/functional/themes/${t}.css`),
    ...["base", "buttons", "forms", "labels", "markdown"].map(c => `${primer}/css/dist/${c}.css`),
    "src/roadmap/roadmap.css",
  ];
  const css = (await Promise.all(files.map(read))).join("\n").replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/url\("data:image\/svg\+xml;base64,[^"]+"\)/g, "none");
  const notices = await Promise.all(["PRIMER-LICENSES.md", "node_modules/marked/LICENSE", "node_modules/dompurify/LICENSE"].map(read));
  const licenses = notices.join("\n").split("\n").map(line => line.trimEnd()).join("\n");
  const compact = css.split("\n").map(line => line.trim()).filter(Boolean).join(" ");
  return `/*! ${licenses} */\n${compact}`;
}
