// The page around the views: header, navigation, theme, dialogs, the clicks and keys of the whole document, and the polling that keeps the page current.
// main.ts boots the plan and draws the views; this file owns everything that stays when a view is replaced.
import type { Ctx, View } from "./ctx";
import { planHrefFor } from "./gantt";
import { html, join, plural, raw, type Raw } from "./html";
import { icon, type IconName } from "./icons";
import { glossaryOf, simpleGlossaryOf, type GlossaryData } from "./map-content";
import { mapAction } from "./zoom-view";
import { mapData, progressOf, stateOf } from "./mapdata";
import { advanced, mode, setMode as setDetail, setShortcuts, shortcutsOn, type Mode } from "./mode";
import { cutAction } from "./cut-view";
import { firstStale } from "./review";
import { approveIssues, closeDrawer, markTouched, onCommentInput, openReview, patchReview, reviewAction } from "./review-ui";
import type { ReviewStore } from "./reviews";
import type { Issue } from "./model";
import { nextToReview, placeOf, walkOf } from "./places";
import { askForSearch } from "./search";
import { hrefs, parseHash, type Route } from "./router";
import { AppliedView, type AppliedViewT, type DatasetInfo } from "./schema";
import { applyBlock } from "./handoff";
import { capacityText } from "./story";
import { tourOpen } from "./tour";
import { groupPill, issueWords, markPill, ring } from "./ui";
import { planAction } from "./gantt";

/** What the shell needs from the page that draws the views: the plan's context, the view on screen, and the two ways to draw again. */
export interface Host {
  readonly ctx: Ctx;
  view(): View | null;
  rerender(keepInner?: boolean): void;
  navigate(oldUrl: string): void;
}

export const byId = (id: string): HTMLElement | null => document.getElementById(id);
const dialogById = (id: string): HTMLDialogElement | null => {
  const d = byId(id);
  return d instanceof HTMLDialogElement ? d : null;
};
const smooth = (): ScrollBehavior => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

// ---- theme
const THEME_KEY = "review-theme";
export function storedTheme(): "light" | "dark" | null {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}
export function applyTheme(t: "light" | "dark"): void {
  document.documentElement.dataset["theme"] = t;
  byId("theme-btn")?.setAttribute("aria-label", t === "dark" ? "Switch to light theme" : "Switch to dark theme");
}
export const systemTheme = (): "light" | "dark" => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
function toggleTheme(): void {
  const next = document.documentElement.dataset["theme"] === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    /* storage can be blocked; the theme still applies for this visit */
  }
  applyTheme(next);
}

/** Where to go when the detail level changes, so you keep your place; null stays on this address. */
function placeFor(ctx: Ctx, route: Route, from: Mode, to: Mode): string | null {
  if (route.kind === "plan") return planHrefFor(ctx, route.params, from, to);
  return null;
}

/** The words depend on the plan and the mode, so the dialog is filled when it opens. */
function openGlossary(ctx: Ctx): void {
  const D = mapData(ctx);
  const data: GlossaryData = { paces: ctx.schedule?.paces.map((p) => ({ id: p.id, label: p.label, mLaneDays: p.mLaneDays })) ?? null, parts: (D.waves.filter((w) => w.owner === 0).length >= 2 ? D.waves.filter((w) => w.owner === 0) : D.waves).map((w) => w.text.label), areas: Object.values(ctx.content.products).map((p) => p.name) };
  const terms = advanced() ? glossaryOf(D.words, D.waves[0]?.id ?? "", D.waves.at(-1)?.id ?? "", D.waves.some((w) => w.releases.length > 0), data) : simpleGlossaryOf(data);
  const dl = byId("gl-terms");
  const capacity = ctx.schedule && ctx.schedule.accounts.length > 0 ? [{ term: "Capacity behind the estimate", plain: capacityText(ctx.schedule) }] : [];
  if (dl) dl.innerHTML = join([...terms, ...capacity].map((g) => html`<dt>${g.term}</dt><dd>${g.plain}</dd>`)).value;
  dialogById("glossary")?.showModal();
}

/** Help lists only what works in the current mode. */
function openHelp(): void {
  const k = (keys: Raw, what: string): Raw => html`<dt>${keys}</dt><dd>${what}</dd>`;
  const kb = (s: string): Raw => html`<kbd>${s}</kbd>`;
  // The map reads the same in both modes, so its keys are listed in both.
  const mapKeys = html`${k(html`${kb("←")} ${kb("→")} ${kb("↑")} ${kb("↓")}`, "Map: move between blocks")}${k(kb("Enter"), "Map: open the block")}${k(kb("Space"), "Map: select the block and read about it")}${k(html`${kb("+")} ${kb("-")} ${kb("0")}`, "Map: zoom in, zoom out, fit the whole canvas")}${k(kb("Backspace"), "Map: go up one level")}`;
  const list = advanced()
    ? html`${k(html`${kb("j")} ${kb("k")}`, "Next and previous row in a list; next and previous issue of the list on an issue page")}${k(kb("n"), "Next issue of the list with no verdict yet or one that went out of date")}${k(html`${kb("o")} ${kb("Enter")}`, "Open the selected row")}${k(kb("/"), "Find an issue by its title or key")}${k(kb("a"), "Approve")}${k(kb("r"), "Ask for a change (then type what should change)")}${k(kb("q"), "Ask a question (then type it)")}${mapKeys}${k(kb("y"), "Map: show only your tasks")}${k(kb("Esc"), "Close a panel, clear a selection on the map or the Plan, go up one level on the map, or skip the tour")}${k(kb("?"), "This help")}`
    : html`${mapKeys}${k(kb("Esc"), "Close a panel, clear a selection on the map or the Plan, go up one level on the map, or skip the tour")}${k(html`${kb("↑")} ${kb("↓")}`, "Plan: move between rows")}${k(kb("?"), "This help")}`;
  const d = byId("help-keys");
  if (d) d.innerHTML = list.value;
  const opt = byId("help-opt");
  if (opt) opt.innerHTML = advanced() ? html`<label class="check"><input type="checkbox" id="keys-on" ${shortcutsOn() ? "checked" : ""}> Single-key shortcuts (a, r, q, j, k, n, o, /, y)</label>`.value : "";
  const help = dialogById("help");
  if (!help) return;
  // Closing gives focus back to what opened it, or to the page when nothing had it: never to the body, where the next Tab starts from the top.
  const opener = document.activeElement;
  help.addEventListener("close", () => {
    if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
    else byId("main")?.focus({ preventScroll: true });
  }, { once: true });
  help.showModal();
}

/** The main navigation. Simple mode keeps three places, the Map, the Plan and the Review; Advanced adds the Milestones. */
export function renderNav(): void {
  const nav = byId("hdr-nav");
  if (!nav) return;
  // Advanced has five places and the "out of date" chip: the icons give way to the words, so the header stays one row at 1280 px.
  const ic = (name: IconName): Raw => (advanced() ? html`` : icon(name, 14));
  const link = (href: string, key: string, body: Raw): Raw => html`<a href="${href}" data-nav="${key}"><span class="nav-in">${body}</span></a>`;
  nav.innerHTML = join([
    link("#/", "map", html`${ic("map")}Map`),
    link("#/plan", "plan", html`${ic("roadmap")}Plan`),
    html`<a href="#/review" data-nav="review" class="hdr-review"><span class="nav-in"><span id="rv-ring"></span><span class="rv-word">Review ·</span> <span id="rv-count">…</span><span id="rv-stale" class="hdr-stale" hidden></span></span></a>`,
    advanced() ? link(hrefs.milestones, "milestones", html`${ic("milestone")}Milestones`) : html``,
  ]).value;
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("#main [data-issue]")].filter((e) => e.closest(".issue-page") === null);
}

/** What the toast offers for saves that did not go through: Retry for those a new try can send (the network), and a way in to the first one for those it cannot (a mark that was changed elsewhere, a refusal), where the panel has the real choice. */
function failedAction(ctx: Ctx): Raw {
  if (ctx.reviews.retryableCount() > 0) return html` <button type="button" class="btn-link" data-act="retry-all">Retry</button>`;
  const p = ctx.reviews.firstProblem();
  const issue = p?.kind === "mark" ? ctx.model.byId.get(p.id) : undefined;
  const href = p === null ? null : p.kind === "mark" ? (issue ? hrefs.issue(issue) : null) : (placeOf(ctx, mapData(ctx), p.id, true)?.href ?? null);
  return href === null ? raw("") : html` <a href="${href}">Open it</a>`;
}

/** The header's one count and the save status. Failed saves are not counted, and a load failure never reads as zero. */
export function updateChrome(ctx: Ctx): void {
  const r = ctx.reviews;
  const p = progressOf(ctx);
  const c = byId("rv-count");
  const link = document.querySelector<HTMLElement>(".hdr-review");
  const ringEl = byId("rv-ring");
  const stale = byId("rv-stale");
  if (r.load.kind === "ready") {
    if (c) c.textContent = `${p.parts.approved} of ${p.parts.total} parts`;
    if (ringEl) ringEl.innerHTML = ring(p.issues, 16, "").value;
    if (link) link.title = `${issueWords(p.issues)}. ${p.parts.approved} of ${p.parts.total} parts approved.`;
    // The chip is part of the Review tab, so it takes no room of its own; the Review page lists the issues it counts.
    const first = p.issues.stale > 0 ? firstStale(ctx) : null;
    if (stale) {
      stale.hidden = first === null;
      if (first) stale.textContent = `${p.issues.stale} out of date`;
    }
    if (link && first) link.title += ` The first out-of-date one is ${first.name}.`;
  } else {
    if (c) c.textContent = r.load.kind === "loading" ? "…" : `? of ${p.parts.total} parts`;
    if (ringEl) ringEl.innerHTML = "";
    if (stale) stale.hidden = true;
    if (link) link.title = r.load.kind === "loading" ? "Loading your reviews" : "Your reviews could not be loaded";
  }
  const failed = r.failedCount();
  const busy = r.busyCount();
  const kind = r.load.kind === "failed" ? "load" : failed > 0 ? "failed" : busy > 0 ? "busy" : "";
  const text = kind === "load" ? "Your reviews could not be loaded, so nothing can be saved right now." : kind === "failed" ? `${plural(failed, "review")} not saved. Open ${failed === 1 ? "it" : "them"} to see why.` : kind === "busy" ? "Saving your review…" : "";
  const act = kind === "load" ? html` <button type="button" class="btn-link" data-act="reload-reviews">Try again</button>` : kind === "failed" ? failedAction(ctx) : raw("");
  const sig = `${kind}|${failed}`;
  // A modal drawer makes the rest of the page inert, so its save status shows inside it.
  const drawer = dialogById("pdrawer");
  const inDrawer = drawer?.open === true;
  const pd = byId("pd-toast");
  if (pd) pd.innerHTML = inDrawer && kind && kind !== "busy" ? html`<span class="sv bad">${text}</span>${act}`.value : "";
  const t = byId("toast");
  if (!t) return;
  t.hidden = kind === "" || inDrawer || (kind !== "busy" && toastDismissed === sig);
  t.className = `toast${kind === "load" || kind === "failed" ? " bad" : ""}`;
  t.innerHTML = html`<span>${text}</span>${act}${kind !== "busy" ? html`<button type="button" class="icon-btn sm toast-x" data-act="toast-close" data-sig="${sig}" aria-label="Dismiss">${icon("x", 14)}</button>` : ""}`.value;
}

function patchSlots(ctx: Ctx, id: string | null): void {
  const sel = id === null ? "#main .rv-slot[data-for]" : `#main .rv-slot[data-for="${CSS.escape(id)}"]`;
  for (const slot of document.querySelectorAll<HTMLElement>(sel)) slot.innerHTML = markPill(ctx.reviews, slot.dataset["for"] ?? "").value;
  // A part's or task group's state is derived from many marks, so any change may move it.
  for (const slot of document.querySelectorAll<HTMLElement>("#main .rv-slot[data-group]")) {
    const st = stateOf(ctx, slot.dataset["group"] ?? "");
    slot.innerHTML = st ? groupPill(st).value : "";
  }
}

// ---- plan switch
const SWITCHED = "review-plan-switched";
/** True once after the Switch button sent the page to another plan: the new page puts focus back on the plan list, where the owner was. */
export function switchedPlan(): boolean {
  try {
    const was = sessionStorage.getItem(SWITCHED) === "1";
    sessionStorage.removeItem(SWITCHED);
    return was;
  } catch {
    return false;
  }
}

// ---- events
/** Which row of the list the keyboard is on, and which save status the owner closed. */
let kbdIndex = -1;
let toastDismissed = "";
/** Where the row focus lands on the next page drawn: a key that runs off the end of a page goes on from the start of the next one. */
let landOn: "first" | "last" | null = null;
/** A new page has no row selected yet, unless the key that opened it was running down a list. */
export const resetRows = (): void => {
  kbdIndex = -1;
  const edge = landOn;
  landOn = null;
  if (edge !== null) focusRow(edge === "first" ? 0 : rows().length - 1);
};

let spoke = false;
/** Say a short sentence to a screen reader without moving anything on the page. */
function say(text: string): void {
  spoke = !spoke;
  const live = byId("live");
  if (live) live.textContent = spoke ? text : `${text}\u00a0`;
}

const currentIssueId = (): string | null => byId("main")?.querySelector<HTMLElement>("[data-review-for]")?.dataset["reviewFor"] ?? null;

/** Text that came from the plan or from an agent. Markup that ends up in it is shown, never obeyed: no control inside acts, while a plain link still navigates. */
const INERT = ".markdown, [data-reply], .hidden-raw";
/** The nearest control of kind `sel` above `t`, unless it sits inside inert text. */
const live = (t: Element, sel: string): HTMLElement | null => {
  const el = t.closest<HTMLElement>(sel);
  return el && el.closest(INERT) === null ? el : null;
};

function onClick(host: Host, e: MouseEvent): void {
  const { ctx } = host;
  const t = e.target;
  if (!(t instanceof Element)) return;
  for (const d of document.querySelectorAll("details.dd[open]")) if (!d.contains(t)) d.removeAttribute("open");
  const replace = t.closest<HTMLAnchorElement>("a[data-replace]");
  if (replace && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    location.replace(replace.getAttribute("href") ?? "");
    return;
  }
  const scroll = live(t, "[data-scroll]");
  if (scroll) {
    e.preventDefault();
    byId(scroll.dataset["scroll"] ?? "")?.scrollIntoView({ behavior: smooth(), block: "start" });
    return;
  }
  const focus = live(t, "[data-focus]");
  if (focus) {
    e.preventDefault();
    byId(focus.dataset["focus"] ?? "")?.focus();
    return;
  }
  const el = live(t, "[data-act]");
  if (!el || el instanceof HTMLFormElement) return;
  const act = el.dataset["act"] ?? "";
  if (act.startsWith("m-")) return mapAction(act, el);
  if (act.startsWith("c-")) return cutAction(act, el, ctx);
  if (act.startsWith("g-")) {
    // A click with no pointer (Enter or Space on a button) is a keyboard choice: the chart then moves focus on to the details.
    if (e.detail === 0) el.dataset["kbd"] = "1";
    return planAction(act, el);
  }
  if (act.startsWith("r-")) return reviewAction(ctx, act, el);
  switch (act) {
    case "theme":
      return toggleTheme();
    case "mode-set": {
      const m = el.dataset["mode"];
      const from = mode();
      if ((m !== "simple" && m !== "advanced") || m === from) return;
      const next = placeFor(ctx, parseHash(location.hash), from, m);
      setDetail(m);
      renderNav();
      if (next !== null && next !== location.hash) location.replace(next);
      else host.rerender(false);
      return;
    }
    case "help":
      return openHelp();
    case "words":
      return openGlossary(ctx);
    case "fold-all":
      for (const d of document.querySelectorAll<HTMLDetailsElement>("#st-covers details.st-fold")) d.open = el.dataset["open"] === "1";
      return;
    case "tour-start":
      location.hash = hrefs.map({ kind: "plan" }, { tour: "1" });
      return;
    case "reload":
      return location.reload();
    case "retry-all":
      return ctx.reviews.retryAll();
    case "reload-reviews":
      return void ctx.reviews.init();
    case "toast-close": {
      toastDismissed = el.dataset["sig"] ?? "";
      const tt = byId("toast");
      if (tt) tt.hidden = true;
      return;
    }
  }
}

function focusRow(index: number): void {
  const list = rows();
  kbdIndex = Math.min(list.length - 1, Math.max(0, index));
  list.forEach((r, n) => r.classList.toggle("kbd-focus", n === kbdIndex));
  const row = list[kbdIndex];
  if (!row) return;
  // The sticky header above and a toast below cover the page edge: scroll the row clear of both.
  const covered = (id: string): number => {
    const e = byId(id);
    return e && !e.hidden ? Math.max(0, window.innerHeight - e.getBoundingClientRect().top) + 8 : 0;
  };
  row.style.scrollMarginTop = `${(document.querySelector(".gh-header")?.getBoundingClientRect().height ?? 0) + 8}px`;
  row.style.scrollMarginBottom = `${Math.max(covered("undo"), covered("toast"), covered("plan-new"))}px`;
  row.scrollIntoView({ block: "nearest" });
}

/** j and k down and up a list. At the edge of a page they go on to the next or the previous page; at the end of the list they say so. */
function moveRow(delta: number): void {
  const count = rows().length;
  if (count === 0) return;
  const to = kbdIndex + delta;
  if (to < count && (to >= 0 || kbdIndex !== 0)) return focusRow(to);
  const forward = delta > 0;
  const link = [...document.querySelectorAll<HTMLAnchorElement>("#main .pager a.pg")].find((a) => a.textContent?.trim() === (forward ? "Next" : "Previous"));
  if (!link) return say(forward ? "End of the list" : "Start of the list");
  landOn = forward ? "first" : "last";
  location.hash = link.getAttribute("href") ?? "";
}

/** n: the next issue, in the list you are walking, that has no mark or went out of date. */
function nextUnreviewed(ctx: Ctx): void {
  const route = parseHash(location.hash);
  const focused = rows()[kbdIndex]?.dataset["issue"];
  let issues: readonly Issue[] = [];
  let from = -1;
  let param: string | null = null;
  if (route.kind === "issue") {
    const issue = ctx.model.byId.get(`${route.plan}/${route.key}`);
    if (!issue) return;
    const walk = walkOf(ctx, issue, route.params);
    ({ issues, param } = walk);
    from = issues.indexOf(issue);
  } else if (route.kind === "milestone") {
    issues = ctx.model.repos.get(`${route.org}/${route.repo}`)?.milestones[route.number - 1]?.issues ?? [];
    from = issues.findIndex((i) => i.id === focused);
  } else return;
  const next = nextToReview(issues, from, ctx.reviews.markLookup);
  if (!next) return say("Everything in this list has a verdict.");
  // From an issue page the next one replaces it; from a list the issue is a place to go to, with Back leading to the list.
  if (route.kind === "issue") location.replace(hrefs.issue(next, { in: param }));
  else location.hash = hrefs.issue(next);
}

function onKey(host: Host, e: KeyboardEvent): void {
  const { ctx } = host;
  const t = e.target;
  const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
  const modal = document.querySelector("dialog:modal") !== null;
  if (e.key === "Escape") {
    if (typing && t instanceof HTMLElement) t.blur();
    if (tourOpen() && !modal) {
      // Skipping the tour stays on the map, as "Skip the tour" does.
      location.replace(hrefs.map({ kind: "plan" }));
      return;
    }
    const menu = document.querySelector("details.dd[open]") !== null;
    for (const d of document.querySelectorAll("details.dd[open]")) d.removeAttribute("open");
    if (!typing && !menu && !modal) host.view()?.onKey?.(e);
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey || modal) return;
  if (host.view()?.onKey?.(e)) {
    e.preventDefault();
    return;
  }
  if (e.key === "?") return openHelp();
  // Simple mode has no lists to walk and no search; Advanced single-key shortcuts can be turned off in Help.
  if (!advanced() || !shortcutsOn()) return;
  const pageId = currentIssueId();
  const focusedId = pageId ?? rows()[kbdIndex]?.dataset["issue"] ?? null;
  switch (e.key) {
    case "j":
    case "k": {
      if (pageId) {
        const link = document.querySelector<HTMLAnchorElement>(e.key === "j" ? 'a[data-replace][aria-label="Next issue"]' : 'a[data-replace][aria-label="Previous issue"]');
        // The issues of a list replace one another in the history, so Back leaves the list's walk instead of stepping through it.
        if (link) location.replace(link.getAttribute("href") ?? "");
        else say(e.key === "j" ? "End of the list" : "Start of the list");
      } else moveRow(e.key === "j" ? 1 : -1);
      return;
    }
    case "n":
      return nextUnreviewed(ctx);
    case "/": {
      e.preventDefault();
      const box = byId("ms-filter");
      if (box) return box.focus();
      askForSearch();
      location.hash = hrefs.milestones;
      return;
    }
    case "o":
    case "Enter": {
      if (e.key === "Enter" && t instanceof HTMLElement && t.closest("a,button,summary")) return;
      const link = (rows()[kbdIndex] ?? document.createElement("div")).querySelector<HTMLAnchorElement>("a.row-link");
      if (link && !pageId) location.hash = link.getAttribute("href") ?? "";
      return;
    }
    case "a":
    case "r":
    case "q": {
      if (!focusedId || !ctx.reviews.online) return;
      const status = e.key === "a" ? "approved" : e.key === "r" ? "change" : "question";
      e.preventDefault();
      const title = ctx.model.byId.get(focusedId)?.title ?? focusedId;
      // Approving by key goes through the same banner as the button, so it has an Undo.
      if (status === "approved") return void approveIssues(ctx, title, [focusedId]);
      ctx.reviews.setVerdict(focusedId, status);
      const box = byId(`rc-${focusedId}`);
      if (box) box.focus();
      else openReview(ctx, "mark", focusedId, title);
    }
  }
}

/** The header's height changes with the width; sticky bars below it read it from here. */
export function trackHeader(): void {
  const header = document.querySelector(".gh-header");
  if (!header) return;
  // A header that is not sticky (a short or a very narrow window) takes no room from the bars that stick below it.
  const set = (): void => document.documentElement.style.setProperty("--hdr-h", getComputedStyle(header).position === "sticky" ? `${header.getBoundingClientRect().height}px` : "0px");
  new ResizeObserver(set).observe(header);
  window.matchMedia("(max-width: 480px), (max-height: 500px)").addEventListener("change", set);
  set();
}

/** The scroll position kept in the history entry: Back and Forward return to it; a new page starts at the top. */
export function savedY(): number {
  const state: unknown = history.state;
  return typeof state === "object" && state !== null && "y" in state && typeof state.y === "number" ? state.y : 0;
}
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function saveScroll(): void {
  clearTimeout(saveTimer);
  try {
    history.replaceState({ y: window.scrollY }, "");
  } catch {
    /* some browsers refuse replaceState often; the position is then simply not kept */
  }
}
/** Kept a moment after scrolling stops: replaceState is throttled by browsers, so it is not called on every scroll event. */
const saveScrollSoon = (): void => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveScroll, 150);
};

/** The validator of the plan data the page was drawn from: the server's ETag for /data/plan.json, without its weak mark (the same content in another encoding). */
export const tagOf = (res: Response): string => (res.headers.get("etag") ?? "").replace(/^W\//, "");

/**
 * The plan can be regenerated while a tab is open. A page that keeps drawing the old one would count approvals, and say "Review complete",
 * against issues that no longer exist. So the page asks the server (a HEAD request, which carries no body) whether the plan's tag moved: on
 * every return to the tab and every half minute. When it moved the page loads again at once, or, while words are being saved, says so and waits.
 */
/**
 * The apply result is its own resource, so a run that writes it every second never moves the plan's tag and never reloads the page. The page
 * polls it, and when it changes draws only what shows it: the progress block, or the page again where it holds a link to a created issue.
 */
export function watchApplied(host: Host, url: string, first: { readonly view: AppliedViewT; readonly tag: string }): void {
  const { ctx } = host;
  let tag = first.tag;
  let busy = false;
  const check = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      const res = await fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(5_000) });
      if (!res.ok || tagOf(res) === tag) return;
      const next = AppliedView.parse(await res.json());
      tag = tagOf(res);
      ctx.applied = next;
      const block = byId("rv-apply");
      const route = parseHash(location.hash).kind;
      if (block && next.kind !== "none") block.outerHTML = applyBlock(ctx).value;
      else if (route === "review" || route === "issue") host.rerender();
    } catch {
      /* the next poll tries again */
    } finally {
      busy = false;
    }
  };
  setInterval(() => document.visibilityState === "visible" && void check(), 3_000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void check());
}

/** The owner is in the middle of saying something: the drawer is open, or a comment box has words, the cursor, or a verdict chosen that still waits for them. */
function composing(reviews: ReviewStore): boolean {
  if (dialogById("pdrawer")?.open) return true;
  return [...document.querySelectorAll<HTMLTextAreaElement>("#main textarea.rv-comment")].some((t) => {
    const kind = t.dataset["kind"] === "ask" ? "ask" : "mark";
    return t.value.trim() !== "" || t === document.activeElement || reviews.draftOf(t.dataset["id"] ?? "", kind) !== null;
  });
}

export function watchPlan(url: string, tag: string, reviews: ReviewStore): void {
  if (tag === "") return;
  let moved = false;
  const check = async (): Promise<void> => {
    if (moved) return;
    try {
      const res = await fetch(url, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(5_000) });
      if (!res.ok || tagOf(res) === "" || tagOf(res) === tag) return;
    } catch {
      return;
    }
    moved = true;
    if (reviews.busyCount() + reviews.failedCount() === 0 && !composing(reviews)) return location.reload();
    const bar = byId("plan-new");
    if (bar) {
      bar.hidden = false;
      bar.innerHTML = html`<span>The plan changed on the server. Load the new plan when you have finished what you are writing.</span><button type="button" class="btn sm" data-act="reload">Reload the page</button>`.value;
    }
  };
  setInterval(() => document.visibilityState === "visible" && void check(), 30_000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void check());
  window.addEventListener("pageshow", () => void check());
}

/** Everything the page listens to once it is drawn: the marks, clicks, keys, the plan selector, the address, scrolling, and leaving. */
export function wireDocument(host: Host, dataset: DatasetInfo, first: DatasetInfo): void {
  const { ctx } = host;
  const reviews = ctx.reviews;
  let queued = false;
  reviews.subscribe((id, verdict) => {
    updateChrome(ctx);
    patchSlots(ctx, id);
    patchReview(ctx, id);
    if (id !== null && verdict) markTouched(id);
    if (!verdict || queued || !host.view()?.onReview?.(id)) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      host.rerender();
    });
  });
  document.addEventListener("click", (e) => onClick(host, e));

  document.addEventListener("keydown", (e) => onKey(host, e));
  document.addEventListener("input", (e) => {
    if (e.target instanceof HTMLTextAreaElement && e.target.classList.contains("rv-comment")) onCommentInput(ctx, e.target);
  });
  // Choosing a plan in the list changes nothing by itself (WCAG 3.2.2): the Switch button appears, and it does the going.
  const goBtn = byId("ds-go");
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (el instanceof HTMLInputElement && el.id === "keys-on") setShortcuts(el.checked);
    if (el instanceof HTMLSelectElement && el.dataset["act"] === "dataset" && goBtn) goBtn.hidden = el.value === dataset.id;
  });
  goBtn?.addEventListener("click", () => {
    const sel = byId("ds");
    if (!(sel instanceof HTMLSelectElement) || sel.value === dataset.id) return;
    // Another plan keeps the kind of page you are on where that plan has it, without this plan's parameters.
    const r = parseHash(location.hash);
    const keep = r.kind === "plan" ? "#/plan" : r.kind === "review" ? "#/review" : r.kind === "cut" ? "#/cut" : r.kind === "milestones" ? "#/milestones" : "#/";
    try {
      sessionStorage.setItem(SWITCHED, "1");
    } catch {
      /* the focus then simply stays where a new page puts it */
    }
    location.assign(`${location.pathname}${sel.value === first.id ? "" : `?ds=${encodeURIComponent(sel.value)}`}${keep}`);
  });
  window.addEventListener("hashchange", (e) => {
    // A drawer is about the page it was opened on: it never outlives a route change.
    closeDrawer();
    host.navigate(e.oldURL);
  });
  window.addEventListener("scroll", saveScrollSoon, { passive: true });
  // Leaving by a link: the position of this page is kept first, so Back finds it.
  document.addEventListener("click", (e) => {
    if (e.target instanceof Element && e.target.closest('a[href^="#/"]')) saveScroll();
  }, true);
  // A tab that was in the background, or a page restored from the back/forward cache, shows what the server holds now.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void reviews.refresh();
  });
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    void reviews.refresh(true);
    // A page restored from the back/forward cache keeps whatever the plan selector was left on: it shows the plan that is drawn.
    const sel = byId("ds");
    if (sel instanceof HTMLSelectElement) sel.value = dataset.id;
    if (goBtn) goBtn.hidden = true;
  });
  // Leaving: send what is typed or queued, keep the scroll position for a reload, and warn about unsaved reviews.
  window.addEventListener("pagehide", () => {
    reviews.flushOnExit();
    saveScroll();
  });
  window.addEventListener("beforeunload", (e) => {
    if (reviews.busyCount() + reviews.failedCount() > 0) e.preventDefault();
  });
}

