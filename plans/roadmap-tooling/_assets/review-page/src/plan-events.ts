import type { View } from "./ctx";
import { join, plural } from "./html";
import { focusKeyOf, replaceKeepingFocus, restoreFocus } from "./focus";
import type { MapData } from "./mapdata";
import { advanced } from "./mode";
import type { Issue } from "./model";
import { hrefOf, holderOf, layoutOf, marksFor, optsOf, same, sections, toggled, type Naming } from "./plan-model";
import { panelHtml, rowHtml, toolsHtml, type Plan } from "./plan-view";
import { parseHash, type Route } from "./router";

// The plan chart's page behaviour (#/plan): the window of rows in view, selection, focus, keys and the actions its buttons run.
// Everything but the grouping and the axis is patched in place; every address is built here, from the current URL.

// ---- fitting the steps to the width
let watcher: ResizeObserver | null = null;
/** The row height fit() last set, in px: read here, never from computed style. */
let rowHeight = 32;
/** The chart scroller's position and size, and where the rows start inside it: measured in one pass. */
const view = { top: 0, height: 600, rowsTop: 58 };
/** Measure the columns and row height again (after a zoom or a change of rows), without drawing. */
let refit = (): void => undefined;
let shownSel: string | null = null;
let pendingFocus = false;
/** A bar was chosen with the keyboard: focus goes to the details heading once it is drawn. */
let panelFocus = false;
function fit(root: HTMLElement, resized: () => void): void {
  watcher?.disconnect();
  const gt = root.querySelector<HTMLElement>(".gt");
  const sc = root.querySelector<HTMLElement>(".gt-scroll");
  const label = root.querySelector<HTMLElement>(".gt-label");
  if (!gt || !sc || !label) return;
  const steps = Number(gt.style.getPropertyValue("--steps")) || 1;
  const rowsEl = root.querySelector<HTMLElement>(".gt-rows");
  const set = (): void => {
    const room = sc.clientWidth - label.offsetWidth - 2;
    view.top = sc.scrollTop;
    view.height = sc.clientHeight;
    view.rowsTop = rowsEl?.offsetTop ?? view.rowsTop;
    const dates = gt.classList.contains("is-dated");
    const col = Math.max(dates ? 3 : 5, Math.floor((room / steps) * 10) / 10);
    gt.style.setProperty("--col", `${col}px`);
    gt.classList.toggle("is-dense", !dates && (col < 18 || steps >= 30));
    // Few rows (the Simple default): taller rows fill the height the chart has, up to 48 px each.
    const n = Number(gt.style.getPropertyValue("--rows")) || 1;
    const free = Math.max(0, window.innerHeight - 140) / n;
    rowHeight = Math.max(32, Math.min(48, Math.floor(free)));
    gt.style.setProperty("--rh", `${rowHeight}px`);
    if (!measuring) resized();
  };
  let measuring = false;
  refit = () => {
    measuring = true;
    set();
    measuring = false;
  };
  watcher = new ResizeObserver(() => set());
  watcher.observe(sc);
  set();
}

// ---- the window of rows
/** Draw rows `from` to `to` into the window. */
const draw = (P: Plan, root: HTMLElement, from: number, to: number): void => {
  const w = root.querySelector<HTMLElement>(".gt-win");
  if (!w) return;
  P.st.win = { s: from, e: to };
  // A redraw must not drop keyboard focus: put it back on the same control when it is still drawn.
  w.style.top = `calc(${from} * var(--rh))`;
  replaceKeepingFocus(w, join(P.st.lay.rows.slice(from, to).map((r, k) => rowHtml(P, r, from + k))).value);
};
/** Keep the window over the rows in view, with a margin, redrawing only when the view moves past it. */
const follow = (P: Plan, root: HTMLElement, force: boolean): void => {
  // From the measurements fit() and the scroll handler keep, so a draw never forces a second layout.
  const first = Math.max(0, Math.floor((view.top - view.rowsTop) / rowHeight));
  const seen = Math.ceil(view.height / rowHeight) + 1;
  const { win } = P.st;
  if (!force && first >= win.s && first + seen <= win.e) return;
  draw(P, root, Math.max(0, first - 15), Math.min(P.st.lay.rows.length, first + seen + 15));
};
/** The page scrolls just enough that the selected row stays on screen, and above the sheet when the details are a bottom sheet. In the side column nothing covers the chart. */
const keepInView = (root: HTMLElement, row: HTMLElement | null): void => {
  const panelEl = root.querySelector<HTMLElement>(".gt-panel");
  if (!row || !panelEl || panelEl.classList.contains("is-empty")) return;
  const r = row.getBoundingClientRect();
  const sheet = getComputedStyle(panelEl).position === "fixed" ? panelEl.getBoundingClientRect().top : innerHeight;
  const floor = (document.querySelector(".gh-header")?.getBoundingClientRect().bottom ?? 0) + 8;
  if (r.bottom > sheet - 8) window.scrollBy(0, r.bottom - sheet + 16);
  else if (r.top < floor) window.scrollBy(0, r.top - floor);
};
/** Bring a row and its bar into view, and optionally move focus to its name. */
const reveal = (P: Plan, root: HTMLElement, id: string, focus: boolean): void => {
  const sc = root.querySelector<HTMLElement>(".gt-scroll");
  const i = P.st.lay.rows.findIndex((r) => r.id === id);
  if (!sc || i < 0) return;
  const top = view.rowsTop + i * rowHeight;
  if (top < view.top + 60 || top > view.top + view.height - 40) {
    view.top = Math.max(0, top - view.height / 3);
    sc.scrollTop = view.top;
  }
  follow(P, root, true);
  const row = root.querySelector<HTMLElement>(`.gt-row[data-row="${CSS.escape(id)}"]`);
  const bar = row?.querySelector<HTMLElement>(".gt-bar");
  const label = row?.querySelector<HTMLElement>(".gt-label")?.offsetWidth ?? 0;
  if (bar && (bar.offsetLeft < sc.scrollLeft + label || bar.offsetLeft > sc.scrollLeft + sc.clientWidth - 40)) sc.scrollLeft = Math.max(0, bar.offsetLeft - label - 16);
  keepInView(root, row);
  if (!focus || !row) return;
  for (const n of root.querySelectorAll<HTMLElement>('.gt-name[tabindex="0"]')) n.tabIndex = -1;
  const name = row.querySelector<HTMLElement>(".gt-name");
  if (name) {
    name.tabIndex = 0;
    name.focus({ preventScroll: true });
  }
};
/** A new selection: marks are computed for every row, but only the rows in view are drawn again. */
const select = (P: Plan, selId: string | null, focus: boolean): void => {
  P.st.M = marksFor(P.D, P.st.lay, selId);
  const { M } = P.st;
  const root = document.getElementById("main");
  if (!root) return;
  root.querySelector(".gt")?.classList.toggle("has-sel", M.sel !== null);
  follow(P, root, true);
  const p = root.querySelector<HTMLElement>(".gt-panel");
  if (p) {
    p.innerHTML = panelHtml(P).value;
    p.classList.toggle("is-empty", M.sel === null);
  }
  if (M.sel) reveal(P, root, M.sel.id, focus);
  if (panelFocus && M.sel) {
    panelFocus = false;
    requestAnimationFrame(() => root.querySelector<HTMLElement>(".gt-panel h2")?.focus({ preventScroll: true }));
  }
};

// ---- the page's hooks
const after = (P: Plan, root: HTMLElement): void => {
  // The body already holds the first window; a later resize or scroll redraws only when the view leaves it.
  fit(root, () => follow(P, root, false));
  const sc = root.querySelector<HTMLElement>(".gt-scroll");
  let queued = false;
  sc?.addEventListener("scroll", () => {
    view.top = sc.scrollTop;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      follow(P, root, false);
    });
  }, { passive: true });
  // A name followed from the panel takes focus to its row, also when the page had to be drawn again.
  const focus = pendingFocus;
  pendingFocus = false;
  // After this frame, so it wins over the scroll position a re-render restores.
  const { M } = P.st;
  const id = M.sel && (M.sel.id !== shownSel || focus) ? M.sel.id : null;
  if (id) requestAnimationFrame(() => reveal(P, root, id, focus));
  shownSel = M.sel?.id ?? null;
};
// Everything but the grouping and the axis is patched in place: rows that open or close, the selection, the zoom,
// the longest path and "Needs you". Only the window of rows in view is drawn again.
const update = (P: Plan, next: Route): boolean => {
  if (next.kind !== "plan") return false;
  const { st, adv, secs, D } = P;
  const n = optsOf(next.params, adv);
  if (n.by !== st.o.by || n.x !== st.o.x) return false;
  const root = document.getElementById("main");
  const gt = root?.querySelector<HTMLElement>(".gt");
  if (!root || !gt) return false;
  const focus = pendingFocus;
  pendingFocus = false;
  const rowsChanged = !same({ ...n, path: st.o.path }, st.o) || (!adv && holderOf(secs, n.sel) !== holderOf(secs, st.o.sel));
  st.o = n;
  if (rowsChanged) {
    st.lay = layoutOf(D, secs, n, adv);
    const { rows } = st.lay;
    const { dated, count } = P.tl;
    gt.style.setProperty("--rows", String(rows.length));
    root.querySelector<HTMLElement>(".gt-rows")?.style.setProperty("height", `calc(${rows.length} * var(--rh))`);
    root.querySelector(".gt-scroll")?.setAttribute("aria-label", `Chart: ${plural(rows.length, "row")} over ${dated ? plural(count, "day") : plural(count, "step")}`);
  }
  root.querySelector(".gt-page")?.classList.toggle("show-cal", n.cal);
  const tl = root.querySelector(".gt-tools");
  if (tl) {
    const k = focusKeyOf(document.activeElement && tl.contains(document.activeElement) ? document.activeElement : null);
    tl.outerHTML = toolsHtml(P).value;
    restoreFocus(root, k);
  }
  if (rowsChanged) refit();
  select(P, n.sel, focus);
  shownSel = n.sel;
  return true;
};
const onKey = (P: Plan, e: KeyboardEvent): boolean => {
  const { M, lay } = P.st;
  const { rows } = lay;
  if (e.key === "Escape" && M.sel) {
    // Closing the details puts keyboard focus back on the row that was open, not on the page.
    const was = M.sel.id;
    location.replace(hrefOf({ ...P.st.o, sel: null }));
    const root = document.getElementById("main");
    if (root) requestAnimationFrame(() => reveal(P, root, was, true));
    return true;
  }
  const a = document.activeElement;
  const root = document.getElementById("main");
  // The chart itself holds focus (it is a region you can tab to): the arrow keys then step into its rows.
  if (a instanceof HTMLElement && a.classList.contains("gt-scroll") && root && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    const target = rows.find((r) => r.id === M.sel?.id) ?? rows[0];
    if (target) reveal(P, root, target.id, true);
    return true;
  }
  if (!(a instanceof HTMLElement) || !a.classList.contains("gt-name")) return false;
  // Left closes and Right opens the row's children, when it has any.
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const tog = a.closest(".gt-row")?.querySelector<HTMLElement>(".gt-tog");
    if (tog && tog.getAttribute("aria-expanded") === (e.key === "ArrowRight" ? "false" : "true")) tog.click();
    return tog !== null && tog !== undefined;
  }
  const keys: Readonly<Record<string, (i: number, n: number) => number>> = { ArrowDown: (i) => i + 1, ArrowUp: (i) => i - 1, Home: () => 0, End: (_, n) => n - 1 };
  const move = keys[e.key];
  if (!move) return false;
  const at = rows.findIndex((r) => r.id === a.closest<HTMLElement>(".gt-row")?.dataset["row"]);
  const to = rows[Math.max(0, Math.min(rows.length - 1, move(at, rows.length)))];
  if (to && root) reveal(P, root, to.id, true);
  return true;
};
/** What the chart does once it is on the page: the window of rows, selection, patching in place, keys. */
export const planHooks = (P: Plan): Pick<View, "after" | "update" | "keep" | "onKey"> => ({
  after: (root) => after(P, root),
  update: (next) => update(P, next),
  keep: (next) => next.kind === "plan",
  onKey: (e) => onKey(P, e),
});

// ---- actions
/**
 * Choosing a bar is a step you may want to go back from, so it adds a history entry. Opening and closing rows, the zoom and the other
 * view settings replace the current entry: Back leaves the chart instead of undoing a toggle.
 */
const go = (href: string, push: boolean): void => (push ? void (location.hash = href) : location.replace(href));

/** Actions with data-act="g-…". The address is built here, from the current URL: rows carry only their id. */
export function planAction(act: string, el: HTMLElement): void {
  const route = parseHash(location.hash);
  if (route.kind !== "plan") return;
  const adv = advanced();
  const o = optsOf(route.params, adv);
  const id = el.dataset["id"] ?? "";
  if (act === "g-sel") {
    const clearing = id === "" || id === o.sel;
    // Following a name in the panel also moves focus to that row; choosing a bar with the keyboard moves it to the details.
    if (el.dataset["push"]) pendingFocus = true;
    else if (el.dataset["kbd"] && !clearing) panelFocus = true;
    return go(hrefOf({ ...o, sel: clearing ? null : id }), !clearing);
  }
  if (act === "g-tog") {
    const sec = id.startsWith("s:") || id.startsWith("r:");
    if (adv) return go(hrefOf(sec ? { ...o, shut: toggled(o.shut, id) } : { ...o, open: toggled(o.open, id) }), false);
    // Simple: a part shows open when listed in `open` or when it holds the selection; closing it clears that selection.
    const holds = o.sel !== null && (o.sel === id || o.sel.startsWith(`a:${id.slice(2)}:`));
    const isOpen = o.open.has(id) || holds;
    const open = new Set(o.open);
    if (isOpen) open.delete(id);
    else open.add(id);
    return go(hrefOf({ ...o, open, sel: isOpen && holds ? null : o.sel }), false);
  }
  if (act !== "g-set") return;
  const k = el.dataset["k"];
  const v = el.dataset["v"];
  if (k === "by" && (v === "wave" || v === "repo")) go(hrefOf({ ...o, by: v, shut: new Set(), open: new Set(), sel: null }), false);
  else if (k === "path") go(hrefOf({ ...o, path: v === "1" }), false);
  else if (k === "cal") go(hrefOf({ ...o, cal: v === "1" }), false);
  else if (k === "x") go(hrefOf({ ...o, x: v === "steps" ? "steps" : null }), false);
  else if (k === "all") {
    const ids = (el.dataset["ids"] ?? "").split(",").filter(Boolean);
    if (adv) go(hrefOf({ ...o, shut: v === "shut" ? new Set(ids) : new Set(), open: new Set() }), false);
    else go(hrefOf({ ...o, open: v === "open" ? new Set(ids) : new Set(), sel: v === "open" ? o.sel : null }), false);
  }
}

// ---- crossing between detail levels
/**
 * The plan address after the detail level changes: the selection moves to the row that holds it in the new mode
 * (task, then task group, then area, then part), and parameters the new mode does not have are dropped.
 */
export function planHrefIn(D: MapData, names: Naming, byId: ReadonlyMap<string, Issue>, params: URLSearchParams, from: "simple" | "advanced", to: "simple" | "advanced"): string {
  const o = optsOf(params, from === "advanced");
  const fromSecs = sections(D, names, o.by);
  const toAdv = to === "advanced";
  const toSecs = sections(D, names, toAdv ? "wave" : "part");
  let sel: string | null = null;
  if (o.sel) {
    const holder = holderOf(fromSecs, o.sel);
    const task = o.sel.startsWith("t:") ? byId.get(o.sel.slice(2)) : (holder?.groups.find((g) => g.id === o.sel)?.tasks[0] ?? (holder?.id === o.sel ? null : undefined));
    if (holder && holder.id === o.sel && holder.wave) sel = toSecs.find((s) => s.wave === holder.wave)?.id ?? null;
    else if (task) {
      const sec = toSecs.find((s) => s.tasks.includes(task));
      const group = sec?.groups.find((g) => g.tasks.includes(task));
      sel = toAdv && o.sel.startsWith("t:") && group ? `t:${task.id}` : (group?.id ?? sec?.id ?? null);
    }
  }
  const open = toAdv ? new Set<string>() : new Set([...o.open].filter((id) => id.startsWith("s:")));
  const opened = toAdv && sel?.startsWith("t:") ? new Set(toSecs.flatMap((s) => s.groups.filter((g) => g.tasks.some((t) => `t:${t.id}` === sel)).map((g) => g.id))) : open;
  return hrefOf({ by: toAdv ? "wave" : "part", shut: new Set(), open: opened, sel, path: o.path, x: o.x, cal: o.cal });
}
