import type { Ctx, View } from "./ctx";
import { planAction, planHrefFor, planView } from "./gantt";
import { html, join, plural, raw, type Raw } from "./html";
import { icon, logo } from "./icons";
import { issueView } from "./issue";
import { issuesView, milestonesView, milestoneView } from "./issues";
import { glossaryOf, SIMPLE_GLOSSARY } from "./map-content";
import { mapAction, mapView, mapZoom } from "./map";
import { mapData, reviewTally } from "./mapdata";
import { buildModel } from "./model";
import { advanced, mode, setMode as setDetail, setShortcuts, shortcutsOn, type Mode } from "./mode";
import { browseView, orgView, projectsView } from "./org";
import { projectAction, projectView } from "./project";
import { jumpTo, proposalAction, proposalView } from "./proposal";
import type { ReviewKey } from "./query";
import { reviewView } from "./review";
import { DRAWER, markTouched, onCommentInput, openReview, patchReview, reviewAction, wireDrawer } from "./review-ui";
import { ReviewStore } from "./reviews";
import { hrefs, parseHash, type Route } from "./router";
import { DatasetList, PlanPayload, type DatasetInfo } from "./schema";
import { searchView } from "./search";
import { useDataset } from "./sections";
import { outcomeView, overviewView } from "./story";
import { autoStartTour, syncTour, tourOpen, TOUR } from "./tour";
import { markPill, queryHref, ring, tallyWords } from "./ui";

const byId = (id: string): HTMLElement | null => document.getElementById(id);
const dialogById = (id: string): HTMLDialogElement | null => {
  const d = byId(id);
  return d instanceof HTMLDialogElement ? d : null;
};
const smooth = (): ScrollBehavior => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

// ---- theme
const THEME_KEY = "review-theme";
function storedTheme(): "light" | "dark" | null {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}
function applyTheme(t: "light" | "dark"): void {
  document.documentElement.dataset["theme"] = t;
  byId("theme-btn")?.setAttribute("aria-label", t === "dark" ? "Switch to light theme" : "Switch to dark theme");
}
const systemTheme = (): "light" | "dark" => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
function toggleTheme(): void {
  const next = document.documentElement.dataset["theme"] === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    /* storage can be blocked; the theme still applies for this visit */
  }
  applyTheme(next);
}

// ---- views
function notFound(path: string, simple = false): View {
  const text = simple ? html`This part is not in this plan.` : html`Nothing at <code>${path || "/"}</code>. It may be a repository, issue number or project that is not in this plan.`;
  return { title: "Not found", body: html`<div class="container page-body"><div class="blankslate big">${icon("search", 40)}<h1>Not found</h1><p>${text}</p><p><a class="btn btn-primary" href="#/">Go to the overview</a></p></div></div>` };
}

function routeView(ctx: Ctx, r: Route): View {
  const { model } = ctx;
  switch (r.kind) {
    case "overview":
      return overviewView(ctx);
    case "outcome":
      return outcomeView(ctx, r.part) ?? notFound(`outcome/${r.part}`, !advanced());
    case "plan":
      return planView(ctx, r.params);
    case "map":
      return mapView(ctx, r.at, r.params);
    case "proposal":
      return proposalView(ctx, r.params);
    case "browse":
      return browseView(ctx);
    case "org": {
      const org = model.orgs.get(r.org);
      return org ? orgView(ctx, org, r.params) : notFound(r.org);
    }
    case "projects": {
      const org = model.orgs.get(r.org);
      return org ? projectsView(org) : notFound(r.org);
    }
    case "project": {
      const p = model.projects.find((x) => x.org === r.org && x.number === r.number);
      return p ? projectView(ctx, p, r.params) : notFound(`${r.org}/projects/${r.number}`);
    }
    case "issues": {
      const repo = model.repos.get(`${r.org}/${r.repo}`);
      return repo ? issuesView(ctx, repo, r.params) : notFound(`${r.org}/${r.repo}`);
    }
    case "issue": {
      const issue = model.repos.get(`${r.org}/${r.repo}`)?.issues[r.number - 1];
      return issue ? issueView(ctx, issue) : notFound(`${r.org}/${r.repo}#${r.number}`);
    }
    case "milestones": {
      const repo = model.repos.get(`${r.org}/${r.repo}`);
      return repo ? milestonesView(ctx, repo) : notFound(`${r.org}/${r.repo}`);
    }
    case "milestone": {
      const m = model.repos.get(`${r.org}/${r.repo}`)?.milestones[r.number - 1];
      return m ? milestoneView(ctx, m, r.params) : notFound(`${r.org}/${r.repo}/milestone/${r.number}`);
    }
    case "review":
      return reviewView(ctx, r.params);
    case "search":
      return searchView(ctx, r.params);
    case "notfound":
      return notFound(r.path);
  }
}

/** Pages that only Advanced mode links to. Opened in Simple mode (a shared link, Back), they say so in one line. */
const TECHNICAL: ReadonlySet<Route["kind"]> = new Set(["map", "proposal", "browse", "org", "projects", "project", "issues", "issue", "milestones", "milestone", "search"]);

/** Where to go when the detail level changes, so you keep your place; null stays on this address. */
function placeFor(route: Route, from: Mode, to: Mode): string | null {
  if (route.kind === "plan") return planHrefFor(ctx, route.params, from, to);
  if (to === "simple" && route.kind === "map" && route.at.level !== 0) return hrefs.outcome(route.at.wave);
  return null;
}

// ---- boot
async function getJson(url: string, what: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch((e: unknown) => {
    throw new Error(`${what}: ${e instanceof DOMException && e.name === "TimeoutError" ? "the server took too long to answer" : "the server did not answer"}`);
  });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new Error(`${what}: ${typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : `HTTP ${res.status}`}`);
  }
  return res.json();
}

const glossary = (): Raw => html`<dialog id="glossary" aria-labelledby="gl-h"><form method="dialog"><h2 id="gl-h">Words used here</h2>
  <dl class="keys gloss" id="gl-terms"></dl><button class="btn" value="close">Close</button></form></dialog>`;

/** The words depend on the plan and the mode, so the dialog is filled when it opens. */
function openGlossary(): void {
  const D = mapData(ctx);
  const terms = advanced() ? glossaryOf(D.words, D.waves[0]?.id ?? "", D.waves.at(-1)?.id ?? "", D.waves.some((w) => w.releases.length > 0)) : SIMPLE_GLOSSARY;
  const dl = byId("gl-terms");
  if (dl) dl.innerHTML = join(terms.map((g) => html`<dt>${g.term}</dt><dd>${g.plain}</dd>`)).value;
  dialogById("glossary")?.showModal();
}

/** Help lists only what works in the current mode. */
function openHelp(): void {
  const k = (keys: Raw, what: string): Raw => html`<dt>${keys}</dt><dd>${what}</dd>`;
  const kb = (s: string): Raw => html`<kbd>${s}</kbd>`;
  const list = advanced()
    ? html`${k(kb("/"), "Search")}${k(html`${kb("j")} ${kb("k")}`, "Next and previous row in a list; next and previous issue on an issue page")}${k(html`${kb("o")} ${kb("Enter")}`, "Open the selected row")}${k(kb("a"), "Approve")}${k(kb("r"), "Ask for a change (then type what should change)")}${k(kb("q"), "Ask a question (then type it)")}${k(html`${kb("←")} ${kb("→")}`, "Map: move between boxes")}${k(kb("y"), "Map: show only your tasks")}${k(kb("Esc"), "Close a panel, clear a selection on the Plan, go up one level on the map, or skip the tour")}${k(kb("?"), "This help")}`
    : html`${k(kb("Esc"), "Close a panel, clear a selection on the Plan, or skip the tour")}${k(html`${kb("↑")} ${kb("↓")}`, "Plan: move between rows")}${k(kb("?"), "This help")}`;
  const d = byId("help-keys");
  if (d) d.innerHTML = list.value;
  const opt = byId("help-opt");
  if (opt) opt.innerHTML = advanced() ? html`<label class="check"><input type="checkbox" id="keys-on" ${shortcutsOn() ? "checked" : ""}> Single-key shortcuts (a, r, q, j, k, o, y)</label>`.value : "";
  dialogById("help")?.showModal();
}

function shell(datasets: readonly DatasetInfo[], current: DatasetInfo): void {
  const app = byId("root");
  if (!app) throw new Error("#root missing");
  const planName = datasets.length > 1
    ? html`<label class="visually-hidden" for="ds">Plan</label><select id="ds" class="hdr-ds" data-act="dataset">${join(datasets.map((d) => html`<option value="${d.id}" ${d.id === current.id ? "selected" : ""}>${d.name}</option>`))}</select>`
    : html`<span class="hdr-ds-name">${current.name}</span>`;
  app.innerHTML = html`<a class="skip" href="#main">Skip to content</a>
    <header class="gh-header"><div class="hdr-inner">
      <a class="hdr-logo" href="#/" aria-label="taskrock: overview">${logo()}<span class="hdr-word">taskrock</span></a>
      ${planName}<span class="preview-pill" title="Nothing here is built, and nothing exists on GitHub yet">Proposal, not built</span>
      <form class="hdr-search" role="search" data-act="global-search"><label class="visually-hidden" for="gsearch">Search issues, repositories and projects</label>${icon("search", 16)}<input id="gsearch" type="search" placeholder="Search" autocomplete="off" spellcheck="false"><kbd class="slash">/</kbd></form>
      <nav class="hdr-nav" id="hdr-nav" aria-label="Main"></nav>
      <div class="hdr-tools"><div class="mode-switch seg-btns" role="group" aria-label="How much detail">${modeButton("simple", "Simple")}${modeButton("advanced", "Advanced")}</div>
      <button type="button" class="icon-btn" id="help-btn" data-act="help" aria-label="Keyboard shortcuts">${icon("keyboard", 16)}</button>
      <button type="button" class="icon-btn" id="theme-btn" data-act="theme" aria-label="Switch theme">${icon("sun", 16, "sun")}${icon("moon", 16, "moon")}</button></div>
    </div></header>
    <main id="main" tabindex="-1"></main>
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
    <div id="undo" class="toast ok undo" role="status" aria-live="polite" hidden></div>
    ${DRAWER}${TOUR}${glossary()}
    <dialog id="help" aria-labelledby="help-h"><form method="dialog"><h2 id="help-h">Keyboard shortcuts</h2>
      <dl class="keys" id="help-keys"></dl><div id="help-opt"></div>
      <button class="btn" value="close">Close</button></form></dialog>`.value;
}

/** The Simple or Advanced switch: one visible control on every page. */
const modeButton = (m: Mode, label: string): Raw => html`<button type="button" class="btn-seg" data-act="mode-set" data-mode="${m}" data-key="mode-${m}" aria-pressed="${m === mode() ? "true" : "false"}" title="${m === "simple" ? "The proposal in plain words" : "Everything: the map, epics, tasks, repositories and issues"}">${label}</button>`;

/** The main navigation. Simple mode keeps three places; Advanced adds the map and the GitHub-style pages. */
function renderNav(): void {
  const nav = byId("hdr-nav");
  if (!nav) return;
  const link = (href: string, key: string, body: Raw): Raw => html`<a href="${href}" data-nav="${key}"><span class="nav-in">${body}</span></a>`;
  nav.innerHTML = join([
    link("#/", "overview", html`${icon("flag", 14)}Overview`),
    link("#/plan", "plan", html`${icon("roadmap", 14)}Plan`),
    advanced() ? link("#/map", "map", html`${icon("map", 14)}Map`) : html``,
    html`<a href="#/review" data-nav="review" class="hdr-review"><span class="nav-in"><span id="rv-ring"></span><span class="rv-word">Review ·</span> <span id="rv-count">…</span></span></a>`,
    advanced() ? link("#/browse", "browse", html`${icon("repo", 14)}Browse`) : html``,
  ]).value;
}

let ctx: Ctx;
let view: View | null = null;
let viewMode: Mode = "simple";
let kbdIndex = -1;
let toastDismissed = "";

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("#main [data-issue]")].filter((e) => e.closest(".issue-page") === null);
}

/** The header's one count and the save status. Failed saves are not counted, and a load failure never reads as zero. */
function updateChrome(): void {
  const r = ctx.reviews;
  const { tally, many } = reviewTally(ctx, advanced());
  const c = byId("rv-count");
  const link = document.querySelector<HTMLElement>(".hdr-review");
  const ringEl = byId("rv-ring");
  if (r.load.kind === "ready") {
    if (c) c.textContent = `${tally.approved + tally.change + tally.question} of ${tally.total}`;
    if (ringEl) ringEl.innerHTML = ring(tally, 16, "").value;
    if (link) link.title = tallyWords(tally, many);
  } else {
    if (c) c.textContent = r.load.kind === "loading" ? "…" : `? of ${tally.total}`;
    if (ringEl) ringEl.innerHTML = "";
    if (link) link.title = r.load.kind === "loading" ? "Loading your reviews" : "Your reviews could not be loaded";
  }
  const failed = r.failedCount();
  const busy = r.busyCount();
  const kind = r.load.kind === "failed" ? "load" : failed > 0 ? "failed" : busy > 0 ? "busy" : "";
  const text = kind === "load" ? "Your reviews could not be loaded, so nothing can be saved right now." : kind === "failed" ? `${plural(failed, "review")} not saved. The review server did not answer.` : kind === "busy" ? "Saving your review…" : "";
  const act = kind === "load" ? html` <button type="button" class="btn-link" data-act="reload-reviews">Try again</button>` : kind === "failed" ? html` <button type="button" class="btn-link" data-act="retry-all">Retry</button>` : raw("");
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

/** In-place re-renders (group toggles, mode switch) keep scroll positions and keyboard focus. */
function rerender(keepInner = true): void {
  const y = window.scrollY;
  // After a mode switch the rows differ, so an old position inside a scroller means nothing: keep only the page's.
  const inner = (keepInner ? [".rm-scroll", ".table-wrap", ".gt-scroll"] : []).flatMap((sel) => {
    const e = document.querySelector(sel);
    return e instanceof HTMLElement ? [{ sel, top: e.scrollTop, left: e.scrollLeft }] : [];
  });
  const a = document.activeElement;
  const key = a instanceof HTMLElement ? { act: a.dataset["act"], key: a.dataset["key"] } : null;
  render(false, y);
  for (const s of inner) {
    const e = document.querySelector(s.sel);
    if (e instanceof HTMLElement) e.scrollTo(s.left, s.top);
  }
  if (key?.key) {
    for (const el of document.querySelectorAll<HTMLElement>("[data-key]")) {
      if (el.dataset["key"] === key.key && el.dataset["act"] === key.act) {
        el.focus({ preventScroll: true });
        break;
      }
    }
  }
}

/** Draw the page for the current address. `y` keeps the scroll position; it is restored before anything that scrolls itself. */
function render(fromHash: boolean, y = 0): void {
  const route = parseHash(location.hash);
  let v: View;
  try {
    v = routeView(ctx, route);
  } catch (e) {
    v = { title: "Error", body: html`<div class="container page-body"><div class="blankslate big"><h1>Something broke</h1><pre class="err">${e instanceof Error ? (e.stack ?? e.message) : String(e)}</pre></div></div>` };
  }
  view = v;
  viewMode = mode();
  const main = byId("main");
  if (!main) return;
  const note = !advanced() && TECHNICAL.has(route.kind) ? html`<div class="container"><p class="tech-note">${icon("graph", 14)}<span>This page shows technical detail. <button type="button" class="btn-link" data-act="mode-set" data-mode="advanced">Switch to Advanced</button> or <a href="#/">go to the overview</a>.</span></p></div>` : raw("");
  main.innerHTML = note.value + v.body.value;
  document.title = `${v.title} · taskrock`;
  kbdIndex = -1;
  window.scrollTo(0, fromHash ? 0 : y);
  if (fromHash) main.focus({ preventScroll: true });
  const gs = byId("gsearch");
  if (gs instanceof HTMLInputElement && route.kind === "search") gs.value = route.params.get("q") ?? "";
  try {
    v.after?.(main);
    updateChrome();
    setNav(route);
    syncTour(ctx, route);
  } catch (e) {
    main.insertAdjacentHTML("afterbegin", html`<div class="container"><p class="sv bad">Part of this page failed: ${e instanceof Error ? e.message : String(e)}</p></div>`.value);
  }
}

/** Mark where you are in the main navigation. Every GitHub-style page counts as Browse; the written proposal is reference only. */
function setNav(route: Route): void {
  const here = route.kind === "overview" || route.kind === "outcome" ? "overview" : route.kind === "plan" ? "plan" : route.kind === "map" ? "map" : route.kind === "review" ? "review" : route.kind === "proposal" || route.kind === "notfound" ? null : "browse";
  for (const a of document.querySelectorAll<HTMLAnchorElement>(".hdr-nav a[data-nav]")) {
    if (a.dataset["nav"] === here) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

/** A new hash: patch a selection in place, re-render when only the view's state changed, zoom when the map moves a level. */
function navigate(oldUrl: string): void {
  const prev = parseHash(new URL(oldUrl).hash);
  const next = parseHash(location.hash);
  if (viewMode !== mode()) return prev.kind === next.kind ? rerender(false) : render(true);
  if (view?.update?.(next)) return;
  if (view?.keep?.(next)) return rerender();
  const zoom = mapZoom(prev, next);
  if (!zoom || matchMedia("(prefers-reduced-motion: reduce)").matches || !("startViewTransition" in document)) return render(true);
  const tag = (sel: string): void => document.querySelector<HTMLElement>(sel)?.style.setProperty("view-transition-name", "mp-zoom");
  tag(zoom.from);
  document.startViewTransition(() => {
    render(true);
    tag(zoom.to);
  });
}

function patchSlots(id: string | null): void {
  const sel = id === null ? "#main .rv-slot[data-for]" : `#main .rv-slot[data-for="${CSS.escape(id)}"]`;
  for (const slot of document.querySelectorAll<HTMLElement>(sel)) slot.innerHTML = markPill(ctx.reviews, slot.dataset["for"] ?? "").value;
}

// ---- events
const currentIssueId = (): string | null => byId("main")?.querySelector<HTMLElement>("[data-review-for]")?.dataset["reviewFor"] ?? null;

function onClick(e: MouseEvent): void {
  const t = e.target;
  if (!(t instanceof Element)) return;
  for (const d of document.querySelectorAll("details.dd[open]")) if (!d.contains(t)) d.removeAttribute("open");
  const scroll = t.closest<HTMLElement>("[data-scroll]");
  if (scroll) {
    e.preventDefault();
    byId(scroll.dataset["scroll"] ?? "")?.scrollIntoView({ behavior: smooth(), block: "start" });
    return;
  }
  const focus = t.closest<HTMLElement>("[data-focus]");
  if (focus) {
    e.preventDefault();
    byId(focus.dataset["focus"] ?? "")?.focus();
    return;
  }
  const at = t.closest<HTMLElement>("[data-at]");
  if (at && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
    e.preventDefault();
    jumpTo(at.dataset["at"] ?? "");
    return;
  }
  const el = t.closest<HTMLElement>("[data-act]");
  if (!el || el instanceof HTMLFormElement) return;
  const act = el.dataset["act"] ?? "";
  if (act.startsWith("p-")) return proposalAction(ctx, act, el);
  if (act.startsWith("m-")) return mapAction(act, el);
  if (act.startsWith("g-")) return planAction(act, el);
  if (act.startsWith("r-")) return reviewAction(ctx, act, el, scopeOf);
  switch (act) {
    case "theme":
      return toggleTheme();
    case "mode-set": {
      const m = el.dataset["mode"];
      const from = mode();
      if ((m !== "simple" && m !== "advanced") || m === from) return;
      const next = placeFor(parseHash(location.hash), from, m);
      setDetail(m);
      renderNav();
      if (next !== null && next !== location.hash) location.replace(next);
      else rerender(false);
      return;
    }
    case "help":
      return openHelp();
    case "words":
      return openGlossary();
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
    default:
      if (projectAction(act, el.dataset["key"] ?? "")) rerender();
  }
}

function scopeOf(wave: string): { ids: readonly string[]; groups: number; tasks: number } | null {
  const w = mapData(ctx).waves.find((x) => x.id === wave);
  return w ? { ids: w.reviewIds, groups: w.slices.length, tasks: w.tasks.length } : null;
}

function onSubmit(e: SubmitEvent): void {
  const f = e.target;
  if (!(f instanceof HTMLFormElement)) return;
  const act = f.dataset["act"];
  if (act === "global-search") {
    e.preventDefault();
    const q = f.querySelector<HTMLInputElement>("input")?.value.trim() ?? "";
    location.hash = `#/search?q=${encodeURIComponent(q)}`;
  } else if (act === "query-form") {
    e.preventDefault();
    const q = f.querySelector<HTMLInputElement>("input[name=q]")?.value ?? "";
    const next = queryHref(f.dataset["base"] ?? "#/", q, {}, new URLSearchParams(f.dataset["keep"] ?? ""));
    if (location.hash === next) rerender();
    else location.hash = next;
  }
}

function moveRow(delta: number): void {
  const list = rows();
  if (list.length === 0) return;
  kbdIndex = Math.min(list.length - 1, Math.max(0, kbdIndex + delta));
  list.forEach((r, n) => r.classList.toggle("kbd-focus", n === kbdIndex));
  list[kbdIndex]?.scrollIntoView({ block: "nearest" });
}

function onKey(e: KeyboardEvent): void {
  const t = e.target;
  const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
  const modal = document.querySelector("dialog:modal") !== null;
  if (e.key === "Escape") {
    if (typing && t instanceof HTMLElement) t.blur();
    if (tourOpen() && !modal) {
      // Skipping the tour stays on the overview, as "Skip the tour" does.
      location.replace(hrefs.overview());
      return;
    }
    const menu = document.querySelector("details.dd[open]") !== null;
    for (const d of document.querySelectorAll("details.dd[open]")) d.removeAttribute("open");
    if (!typing && !menu && !modal) view?.onKey?.(e);
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey || modal) return;
  if (view?.onKey?.(e)) {
    e.preventDefault();
    return;
  }
  if (e.key === "?") return openHelp();
  // Simple mode has no lists to walk and no search; Advanced single-key shortcuts can be turned off in Help.
  if (!advanced() || !shortcutsOn()) return;
  const pageId = currentIssueId();
  const focusedId = pageId ?? rows()[kbdIndex]?.dataset["issue"] ?? null;
  switch (e.key) {
    case "/":
      e.preventDefault();
      byId("gsearch")?.focus();
      return;
    case "j":
    case "k": {
      if (pageId) {
        const link = document.querySelector<HTMLAnchorElement>(e.key === "j" ? 'a[aria-label="Next issue"]' : 'a[aria-label="Previous issue"]');
        if (link) location.hash = link.getAttribute("href") ?? "";
      } else moveRow(e.key === "j" ? 1 : -1);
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
      ctx.reviews.setVerdict(focusedId, status);
      if (status === "approved") return;
      const box = byId(`rc-${focusedId}`);
      if (box) box.focus();
      else openReview(ctx, focusedId, ctx.model.byId.get(focusedId)?.title ?? focusedId);
    }
  }
}

function failed(what: string, e: unknown): void {
  const target = byId("main") ?? byId("root");
  if (target) target.innerHTML = html`<div class="container page-body"><div class="blankslate big"><h1>${what}</h1><p class="sv bad">${e instanceof Error ? e.message : String(e)}</p><p><button class="btn" type="button" id="reload-btn">Reload</button></p></div></div>`.value;
  // The page's own listeners are not wired yet when a boot step fails; the button carries its own.
  byId("reload-btn")?.addEventListener("click", () => location.reload());
}

/** The header's height changes with the width; sticky bars below it read it from here. */
function trackHeader(): void {
  const header = document.querySelector(".gh-header");
  if (!header) return;
  const set = (): void => document.documentElement.style.setProperty("--hdr-h", `${header.getBoundingClientRect().height}px`);
  new ResizeObserver(set).observe(header);
  set();
}

async function boot(): Promise<void> {
  // The plan shown is part of the page address (?ds=id); the default plan has no parameter.
  const asked = new URLSearchParams(location.search).get("ds");
  const dsQuery = asked ? `?ds=${encodeURIComponent(asked)}` : "";
  const datasetsP = getJson("/api/datasets", "The list of plans").then((v) => DatasetList.parse(v));
  const planP = getJson(`/data/plan.json${dsQuery}`, "The plan").then((v) => PlanPayload.parse(v));
  let datasets: readonly DatasetInfo[];
  try {
    datasets = await datasetsP;
  } catch (e) {
    failed("The plans did not load", e);
    return;
  }
  const first = datasets[0];
  if (!first) return failed("No plan is configured", "The config file lists no plans.");
  const dataset = datasets.find((d) => d.id === asked) ?? first;
  shell(datasets, dataset);
  renderNav();
  trackHeader();
  applyTheme(storedTheme() ?? systemTheme());
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (!storedTheme()) applyTheme(systemTheme());
  });
  const main = byId("main");
  if (main) main.innerHTML = '<div class="container page-body"><p class="muted loading">Loading the plan…</p></div>';
  useDataset(dataset.id);
  const reviews = new ReviewStore(dataset.id);
  const reviewsLoaded = reviews.init();
  let plan;
  try {
    plan = await planP;
  } catch (e) {
    failed("The plan did not load", e);
    return;
  }
  const model = buildModel(plan.issues, plan.content.projects);
  const review = (id: string): ReviewKey => reviews.status(id) ?? (reviews.isStale(id) ? "stale" : "none");
  const proto = { model, proposal: plan.proposal, content: plan.content, dataset, schedule: plan.schedule };
  const D = mapData(proto);
  ctx = { ...proto, reviews, match: { review, step: (i) => D.span(i)?.[0] ?? 0 } };
  wireDrawer();
  let queued = false;
  reviews.subscribe((id, verdict) => {
    updateChrome();
    patchSlots(id);
    patchReview(ctx, id);
    if (id !== null && verdict) markTouched(id);
    if (!verdict || queued || !view?.onReview?.(id)) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      rerender();
    });
  });
  document.addEventListener("click", onClick);
  document.addEventListener("submit", onSubmit);
  document.addEventListener("keydown", onKey);
  document.addEventListener("input", (e) => {
    if (e.target instanceof HTMLTextAreaElement && e.target.classList.contains("rv-comment")) onCommentInput(ctx, e.target);
  });
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (el instanceof HTMLInputElement && el.id === "keys-on") setShortcuts(el.checked);
    if (!(el instanceof HTMLSelectElement) || el.dataset["act"] !== "dataset") return;
    // Another plan keeps the kind of page you are on where that plan has it, without this plan's parameters.
    const r = parseHash(location.hash);
    const keep = r.kind === "plan" ? "#/plan" : r.kind === "review" ? "#/review" : r.kind === "map" ? "#/map" : r.kind === "browse" ? "#/browse" : r.kind === "proposal" ? "#/proposal" : "#/";
    location.assign(`${location.pathname}${el.value === first.id ? "" : `?ds=${encodeURIComponent(el.value)}`}${keep}`);
  });
  window.addEventListener("hashchange", (e) => navigate(e.oldURL));
  // Leaving: send what is typed or queued, keep the scroll position for a reload, and warn about unsaved reviews.
  window.addEventListener("pagehide", () => {
    reviews.flushOnExit();
    try {
      history.replaceState({ y: window.scrollY }, "");
    } catch {
      /* ignore */
    }
  });
  window.addEventListener("beforeunload", (e) => {
    if (reviews.busyCount() + reviews.failedCount() > 0) e.preventDefault();
  });
  const state: unknown = history.state;
  const y = typeof state === "object" && state !== null && "y" in state && typeof state.y === "number" ? state.y : 0;
  const early = reviews.load.kind !== "loading";
  render(false, y);
  autoStartTour(parseHash(location.hash));
  await reviewsLoaded;
  // Marks that arrived after the first paint (text boxes included): one pass to show them.
  if (!early) rerender();
}

void boot();
