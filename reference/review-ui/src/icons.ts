import { Raw } from "./html";

// Own 16x16 line icons (stroke = currentColor). Not copied from any icon set.
const PATHS = {
  device: '<rect x="1.5" y="2.5" width="13" height="9" rx="1.5"/><path d="M8 11.5V14m-3 0h6"/>',
  copy: '<rect x="5.5" y="5.5" width="8.5" height="9" rx="1.5"/><path d="M10.5 3.5v-.6A1.4 1.4 0 0 0 9 1.5H3.5A1.5 1.5 0 0 0 2 3v6a1.5 1.5 0 0 0 1.5 1.5"/>',
  initiative: '<path d="M3.5 14.5V2"/><path d="M3.5 3h8.5l-2 3 2 3H3.5"/>',
  epic: '<path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z"/>',
  task: '<rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><path d="m5.5 8.2 1.8 1.8 3.2-3.6"/>',
  "issue-open": '<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none"/>',
  "issue-closed": '<circle cx="8" cy="8" r="6"/><path d="m5.5 8.2 1.8 1.8 3.2-3.6"/>',
  repo: '<path d="M3 13.5V3.5A1.5 1.5 0 0 1 4.5 2H13v9.5H4.5A1.5 1.5 0 0 0 3 13a1.5 1.5 0 0 0 1.5 1.5H13"/>',
  milestone: '<path d="M8 1.5v13"/><path d="M3 4h10l1.5 2.5L13 9H3z"/>',
  project: '<rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M2 6.5h12M6.5 6.5v7"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3.5 3.5"/>',
  sun: '<circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1"/>',
  moon: '<path d="M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7z"/>',
  check: '<path d="m3 8.5 3.2 3.2L13 4.5"/>',
  x: '<path d="m3.5 3.5 9 9M12.5 3.5l-9 9"/>',
  question: '<circle cx="8" cy="8" r="6"/><path d="M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.5.3-.8.6-.8 1.2"/><circle cx="8" cy="11.3" r=".7" fill="currentColor" stroke="none"/>',
  "chevron-down": '<path d="m4 6 4 4 4-4"/>',
  "chevron-right": '<path d="m6 4 4 4-4 4"/>',
  comment: '<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>',
  "comment-edit": '<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/><path d="m6 8.3 4.3-4.3"/>',
  link: '<path d="M6.5 9.5a2.5 2.5 0 0 0 3.5 0l2-2a2.5 2.5 0 0 0-3.5-3.5l-.7.7"/><path d="M9.5 6.5a2.5 2.5 0 0 0-3.5 0l-2 2a2.5 2.5 0 0 0 3.5 3.5l.7-.7"/>',
  blocked: '<circle cx="8" cy="8" r="6"/><path d="m3.8 12.2 8.4-8.4"/>',
  tag: '<path d="M2.5 2.5h5.7l5.3 5.3-5.7 5.7-5.3-5.3z"/><circle cx="5.5" cy="5.5" r=".8" fill="currentColor" stroke="none"/>',
  person: '<circle cx="8" cy="5.2" r="2.7"/><path d="M2.8 14a5.2 5.2 0 0 1 10.4 0"/>',
  table: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 6h12M2 9.7h12M6 6v7.5"/>',
  board: '<rect x="2" y="2.5" width="3.6" height="11" rx="1"/><rect x="6.2" y="2.5" width="3.6" height="7" rx="1"/><rect x="10.4" y="2.5" width="3.6" height="9" rx="1"/>',
  roadmap: '<path d="M2 4h6M5 8h8M3 12h7"/>',
  inbox: '<path d="M2.5 9.5 4 3h8l1.5 6.5v3h-11z"/><path d="M2.5 9.5H6l.5 1.5h3l.5-1.5h3.5"/>',
  clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.2 1.5"/>',
  pencil: '<path d="m10.5 2.5 3 3-8 8H2.5v-3z"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  keyboard: '<rect x="1.5" y="4" width="13" height="8" rx="1.5"/><path d="M4 7h.01M6.5 7h.01M9 7h.01M11.5 7h.01M5 9.5h6"/>',
  branch: '<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7a4 4 0 0 1-4 4h-3"/>',
  sub: '<path d="M3 2.5v6a2 2 0 0 0 2 2h7"/><path d="m9.5 7.5 3 3-3 3"/>',
  list: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><circle cx="2.7" cy="4" r=".7" fill="currentColor" stroke="none"/><circle cx="2.7" cy="8" r=".7" fill="currentColor" stroke="none"/><circle cx="2.7" cy="12" r=".7" fill="currentColor" stroke="none"/>',
  graph: '<circle cx="4" cy="4" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="7" cy="12.5" r="2"/><path d="M6 4.3l4 .5M4.6 5.9l1.7 4.7M10.9 6.7l-2.7 4.2"/>',
  sparkle: '<path d="M8 1.5 9.4 6.6 14.5 8 9.4 9.4 8 14.5 6.6 9.4 1.5 8 6.6 6.6z"/>',
  folder: '<path d="M1.5 4v8.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3h-4a1 1 0 0 0-1 1z"/>',
  chart: '<path d="M2 14h12M4 11V7M8 11V3.5M12 11V8.5"/>',
  server: '<rect x="2" y="2.5" width="12" height="4.5" rx="1"/><rect x="2" y="9" width="12" height="4.5" rx="1"/><path d="M4.5 4.75h.01M4.5 11.25h.01"/>',
  gauge: '<path d="M2.5 11.5a5.5 5.5 0 1 1 11 0"/><path d="m8 11.5 2.8-3.6"/>',
  braces: '<path d="M5.5 2.5c-1.5 0-2 .7-2 2v1.6c0 .9-.5 1.4-1.5 1.9 1 .5 1.5 1 1.5 1.9v1.6c0 1.3.5 2 2 2M10.5 2.5c1.5 0 2 .7 2 2v1.6c0 .9.5 1.4 1.5 1.9-1 .5-1.5 1-1.5 1.9v1.6c0 1.3-.5 2-2 2"/>',
  cube: '<path d="M8 1.5 14 4.75v6.5L8 14.5 2 11.25v-6.5z"/><path d="M2 4.75 8 8l6-3.25M8 8v6.5"/>',
  shield: '<path d="M8 1.5 13.5 3.5v4c0 3.3-2.3 5.8-5.5 7-3.2-1.2-5.5-3.7-5.5-7v-4z"/>',
  plug: '<path d="M5.5 1.5v3M10.5 1.5v3M3.5 4.5h9V7a4.5 4.5 0 0 1-9 0zM8 11.5v3"/>',
  chat: '<path d="M2.5 3h11v7.5H9l-3 2.5v-2.5H2.5z"/><path d="M5 6h6M5 8h4"/>',
  box: '<path d="M1.5 2.5h13V5h-13z"/><path d="M2.5 5v8.5h11V5M6.5 8h3"/>',
  map: '<path d="M1.5 3.5 5.5 2l5 2 4-1.5V13l-4 1.5-5-2-4 1.5z"/><path d="M5.5 2v10.5M10.5 4v10.5"/>',
  "arrow-left": '<path d="M13 8H3M7 4 3 8l4 4"/>',
  "arrow-right": '<path d="M3 8h10M9 4l4 4-4 4"/>',
  flag: '<path d="M3.5 14.5V2"/><path d="M3.5 2.5h9l-2 3 2 3h-9"/>',
  alert: '<path d="M8 2 14.5 13.5h-13z"/><path d="M8 6.5v3"/><circle cx="8" cy="11.6" r=".6" fill="currentColor" stroke="none"/>',
} as const;

export type IconName = keyof typeof PATHS;
export const isIconName = (v: unknown): v is IconName => typeof v === "string" && Object.hasOwn(PATHS, v);

export function icon(name: IconName, size = 16, cls = ""): Raw {
  return new Raw(
    `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`,
  );
}

/** The taskrock cairn: three stacked stones in one ink colour (design.md, "Brand mark"). */
export const logo = (): Raw =>
  new Raw(
    '<svg class="ic" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><rect x="9.25" y="3" width="6.5" height="4" rx="2"/><rect x="6" y="8.5" width="12" height="5" rx="2.5"/><rect x="3" y="15" width="18" height="6" rx="3"/></svg>',
  );
