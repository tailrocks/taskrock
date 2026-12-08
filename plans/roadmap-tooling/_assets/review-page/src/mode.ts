// Simple or Advanced: how much technical detail the site shows. A viewer preference, like the theme.
// index.html sets `data-mode` on <html> before first paint; every page reads it from `mode()`, so all pages agree.

export type Mode = "simple" | "advanced";
const KEY = "review-mode";

export const mode = (): Mode => (document.documentElement.dataset["mode"] === "advanced" ? "advanced" : "simple");
export const advanced = (): boolean => mode() === "advanced";

export function setMode(m: Mode): void {
  document.documentElement.dataset["mode"] = m;
  try {
    localStorage.setItem(KEY, m);
  } catch {
    /* storage can be blocked; the mode still applies for this visit */
  }
  for (const b of document.querySelectorAll<HTMLElement>("[data-act=mode-set]")) b.setAttribute("aria-pressed", b.dataset["mode"] === m ? "true" : "false");
}

// Single-key shortcuts (a, r, q, j, k, y): on unless the viewer turns them off in the help dialog (WCAG 2.1.4).
const KEYS = "review-keys";
export function shortcutsOn(): boolean {
  try {
    return localStorage.getItem(KEYS) !== "off";
  } catch {
    return keysInMemory;
  }
}
let keysInMemory = true;
export function setShortcuts(on: boolean): void {
  keysInMemory = on;
  try {
    localStorage.setItem(KEYS, on ? "on" : "off");
  } catch {
    /* storage can be blocked; the choice still applies for this visit */
  }
}
