import { html } from "../html";

export const glyphs = [
  "issue-draft", "issue-closed", "issue-opened", "blocked", "device-desktop", "sun", "moon", "light-bulb",
  "copy", "check", "chevron-right", "book", "calendar", "project", "milestone", "sidebar-expand", "search",
  "table", "project-roadmap", "person", "x",
];

export function icon(name: string, size = 16) {
  if (!glyphs.includes(name)) throw new Error(`Unknown Octicon: ${name}`);
  return html`<svg aria-hidden="true" class="octicon" width="${size}" height="${size}"><use href="#oct-${name}"></use></svg>`;
}
