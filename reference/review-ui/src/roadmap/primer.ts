import { join } from "node:path";
import { html, raw } from "../html";

const icons: Record<string, { toSVG(): string }> = require("@primer/octicons");
const used = new Set<string>();

export function icon(name: string, size = 16) {
  if (!Object.hasOwn(icons, name)) throw new Error(`Unknown Octicon: ${name}`);
  used.add(name);
  return html`<svg aria-hidden="true" class="octicon" width="${size}" height="${size}"><use href="#oct-${name}"></use></svg>`;
}

export function symbols() {
  return html`<svg hidden aria-hidden="true">${[...used].map(name => {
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
  return `/*! ${await read("PRIMER-LICENSES.md")} */\n${css}`;
}
