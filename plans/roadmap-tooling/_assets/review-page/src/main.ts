import type { Ctx, View } from "./ctx";
import { html, join, plural, type Raw } from "./html";
import { icon, logo } from "./icons";
import { issueView, patchReview } from "./issue";
import { issuesView, milestonesView, milestoneView } from "./issues";
import { buildModel, type Model } from "./model";
import { browseView, orgView, projectsView } from "./org";
import { projectAction, projectView } from "./project";
import { GLOSSARY } from "./map-content";
import { mapAction, mapView, mapZoom, waveScope } from "./map";
import { overallTally } from "./mapdata";
import { jumpTo, proposalAction, proposalView } from "./proposal";
import type { ReviewKey } from "./query";
import { reviewView } from "./review";
import { DRAWER, hideBanner, patchDrawer, reviewAction, wireDrawer } from "./review-ui";
import { ReviewStore } from "./reviews";
import { parseHash, type Route } from "./router";
import { DatasetList, ProposalFile, ReviewFile, STATUSES, type DatasetInfo, type Proposal, type ReviewStatus } from "./schema";
import { searchView } from "./search";
import { autoStartTour, syncTour, tourOpen, TOUR } from "./tour";
import { markPill, queryHref, ring, tallyWords } from "./ui";
import { renderMarkdown } from "./md";

function find<T extends Element>(ctor: abstract new (...a: never[]) => T, sel: string, root: ParentNode = document): T | null {
  const e = root.querySelector(sel);
  return e instanceof ctor ? e : null;
}
const byId = (id: string): HTMLElement | null => document.getElementById(id);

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
  const b = byId("theme-btn");
  if (b) b.setAttribute("aria-label", t === "dark" ? "Switch to light theme" : "Switch to dark theme");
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
function notFound(path: string): View {
  return { title: "Not found", body: html`<div class="container page-body"><div class="blankslate big">${icon("search", 40)}<h1>Not found</h1><p>Nothing at <code>${path || "/"}</code>. It may be a repository, issue number or project that is not in this plan.</p><p><a class="btn btn-primary" href="#/map">Go to the map</a></p></div></div>` };
}

function routeView(ctx: Ctx, r: Route): View {
  const { model } = ctx;
  switch (r.kind) {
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

// ---- boot
const withDs = (path: string, ds: string): string => `${path}?ds=${encodeURIComponent(ds)}`;

async function loadDatasets(): Promise<readonly DatasetInfo[]> {
  const res = await fetch("/api/datasets", { cache: "no-store" });
  if (!res.ok) throw new Error(`datasets: HTTP ${res.status}`);
  return DatasetList.parse(await res.json());
}

async function loadModel(ds: string): Promise<Model> {
  const res = await fetch(withDs("/data/review.json", ds), { cache: "no-store" });
  if (!res.ok) throw new Error(`plan data: HTTP ${res.status}`);
  return buildModel(ReviewFile.parse(await res.json()).issues);
}

async function loadProposal(ds: string): Promise<Proposal> {
  const res = await fetch(withDs("/data/proposal.json", ds), { cache: "no-store" });
  if (!res.ok) throw new Error(`proposal data: HTTP ${res.status}`);
  return ProposalFile.parse(await res.json());
}

const glossary = (): Raw => html`<dialog id="glossary" aria-labelledby="gl-h"><form method="dialog"><h2 id="gl-h">Words used here</h2>
  <dl class="keys gloss">${join(GLOSSARY.map((g) => html`<dt>${g.term}</dt><dd>${g.plain}</dd>`))}</dl><button class="btn" value="close">Close</button></form></dialog>`;

function shell(datasets: readonly DatasetInfo[], current: DatasetInfo): void {
  const app = byId("root");
  if (!app) throw new Error("#root missing");
  const planName = datasets.length > 1
    ? html`<label class="visually-hidden" for="ds">Plan</label><select id="ds" class="hdr-ds" data-act="dataset">${join(datasets.map((d) => html`<option value="${d.id}" ${d.id === current.id ? "selected" : ""}>${d.name}</option>`))}</select>`
    : html`<span class="hdr-ds-name">${current.name}</span>`;
  app.innerHTML = html`<a class="skip" href="#main">Skip to content</a>
    <header class="gh-header"><div class="hdr-inner">
      <a class="hdr-logo" href="#/map" aria-label="Roadmap review: the map">${logo()}</a>
      <span class="hdr-title">Roadmap review</span>${planName}<span class="preview-pill" title="Nothing here exists on GitHub yet">Planned, not created</span>
      <form class="hdr-search" role="search" data-act="global-search"><label class="visually-hidden" for="gsearch">Search issues, repositories and projects</label>${icon("search", 16)}<input id="gsearch" type="search" placeholder="Search titles and keys" autocomplete="off" spellcheck="false"><kbd class="slash">/</kbd></form>
      <nav class="hdr-nav" aria-label="Main"><a href="#/map" data-nav="map">${icon("map", 14)}Map</a><a href="#/review" data-nav="review" class="hdr-review"><span id="rv-ring"></span>Review <span id="rv-count">…</span></a><a href="#/browse" data-nav="browse">${icon("repo", 14)}Browse</a></nav>
      <button type="button" class="icon-btn" id="help-btn" data-act="help" aria-label="Keyboard shortcuts">${icon("keyboard", 16)}</button>
      <button type="button" class="icon-btn" id="theme-btn" data-act="theme" aria-label="Switch theme">${icon("sun", 16, "sun")}${icon("moon", 16, "moon")}</button>
    </div></header>
    <main id="main" tabindex="-1"></main>
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
    <div id="undo" class="toast ok undo" role="status" aria-live="polite" hidden></div>
    ${DRAWER}${TOUR}${glossary()}
    <dialog id="help" aria-labelledby="help-h"><form method="dialog"><h2 id="help-h">Keyboard shortcuts</h2>
      <dl class="keys"><dt><kbd>/</kbd></dt><dd>Search</dd><dt><kbd>j</kbd> <kbd>k</kbd></dt><dd>Next and previous row in a list; next and previous issue on an issue page</dd><dt><kbd>o</kbd> <kbd>Enter</kbd></dt><dd>Open the selected row</dd><dt><kbd>a</kbd></dt><dd>Approve</dd><dt><kbd>r</kbd></dt><dd>Ask for a change (then type what should change)</dd><dt><kbd>q</kbd></dt><dd>Ask a question (then type it)</dd><dt><kbd>Esc</kbd></dt><dd>Map: close the task card, or go up one level. Also skips the tour</dd><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Map: move between boxes</dd><dt><kbd>y</kbd></dt><dd>Map: show only your tasks</dd><dt><kbd>?</kbd></dt><dd>This help</dd></dl>
      <button class="btn" value="close">Close</button></form></dialog>`.value;
}

let ctx: Ctx;
let view: View | null = null;
let kbdIndex = -1;

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("#main [data-issue]")].filter((e) => e.closest(".issue-page") === null);
}

/** The header's one count: task groups reviewed. The same number as the map and the Review page. */
function updateChrome(): void {
  const tally = overallTally(ctx);
  const c = byId("rv-count");
  if (c) c.textContent = `${tally.approved + tally.change + tally.question}/${tally.total}`;
  const r = byId("rv-ring");
  if (r) r.innerHTML = ring(tally, 16, "").value;
  const link = document.querySelector<HTMLElement>(".hdr-review");
  if (link) link.title = tallyWords(tally, "task groups");
  const t = byId("toast");
  if (!t) return;
  const failed = ctx.reviews.failedCount();
  const busy = ctx.reviews.busyCount();
  t.hidden = !(failed || busy || !ctx.reviews.online);
  t.classList.toggle("bad", failed > 0 || !ctx.reviews.online);
  if (!ctx.reviews.online) t.textContent = `Review server unreachable (${ctx.reviews.loadError}). Reviews cannot be saved.`;
  else if (failed) {
    t.textContent = `${plural(failed, "review")} not saved. `;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn-link";
    b.dataset["act"] = "retry-all";
    b.textContent = "Retry all";
    t.append(b);
  } else t.textContent = `Saving ${busy}…`;
}

/** In-place re-renders (group toggles, show more) keep scroll positions and keyboard focus. */
function rerender(): void {
  const y = window.scrollY;
  const inner = [".rm-scroll", ".table-wrap"].flatMap((sel) => {
    const e = document.querySelector(sel);
    return e instanceof HTMLElement ? [{ sel, top: e.scrollTop, left: e.scrollLeft }] : [];
  });
  const a = document.activeElement;
  const key = a instanceof HTMLElement ? { act: a.dataset["act"], key: a.dataset["key"] } : null;
  render(false);
  window.scrollTo(0, y);
  for (const s of inner) {
    const e = document.querySelector(s.sel);
    if (e instanceof HTMLElement) e.scrollTo(s.left, s.top);
  }
  if (key?.act && key.key) {
    for (const el of document.querySelectorAll<HTMLElement>("[data-act][data-key]")) if (el.dataset["act"] === key.act && el.dataset["key"] === key.key) el.focus({ preventScroll: true });
  }
}

function render(fromHash: boolean): void {
  const route = parseHash(location.hash);
  let v: View;
  try {
    v = routeView(ctx, route);
  } catch (e) {
    v = { title: "Error", body: html`<div class="container page-body"><div class="blankslate big"><h1>Something broke</h1><pre class="err">${e instanceof Error ? (e.stack ?? e.message) : String(e)}</pre></div></div>` };
  }
  view = v;
  const main = byId("main");
  if (!main) return;
  main.innerHTML = v.body.value;
  document.title = `${v.title} · Roadmap review`;
  kbdIndex = -1;
  if (fromHash) {
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
  const gs = byId("gsearch");
  if (gs instanceof HTMLInputElement && route.kind === "search") gs.value = route.params.get("q") ?? "";
  v.after?.(main);
  updateChrome();
  setNav(route);
  syncTour(ctx, route);
}

/** Mark where you are in the main navigation. Every GitHub-style page counts as Browse; the plan itself is reference only. */
function setNav(route: Route): void {
  const here = route.kind === "map" ? "map" : route.kind === "review" ? "review" : route.kind === "proposal" || route.kind === "notfound" ? null : "browse";
  for (const a of document.querySelectorAll<HTMLAnchorElement>(".hdr-nav a[data-nav]")) {
    if (a.dataset["nav"] === here) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

/** A new hash: re-render in place when only a selection changed, zoom when the map goes one level in or out. */
function navigate(oldUrl: string): void {
  const next = parseHash(location.hash);
  if (view?.keep?.(next)) return rerender();
  const zoom = mapZoom(parseHash(new URL(oldUrl).hash), next);
  if (!zoom || matchMedia("(prefers-reduced-motion: reduce)").matches || !("startViewTransition" in document)) return render(true);
  const tag = (sel: string): void => document.querySelector<HTMLElement>(sel)?.style.setProperty("view-transition-name", "mp-zoom");
  tag(zoom.from);
  document.startViewTransition(() => {
    render(true);
    tag(zoom.to);
  });
}

function patchSlots(id: string | null): void {
  for (const slot of document.querySelectorAll<HTMLElement>("#main .rv-slot[data-for]")) {
    const sid = slot.dataset["for"];
    if (!sid || (id !== null && sid !== id)) continue;
    slot.innerHTML = markPill(ctx.reviews, sid).value;
  }
}

// ---- review actions
const isStatus = (v: string | undefined): v is ReviewStatus => STATUSES.some((s) => s === v);
const commentBox = (): HTMLTextAreaElement | null => find(HTMLTextAreaElement, "#review-comment");

function currentIssueId(): string | null {
  const box = byId("main")?.querySelector("[data-review-for]");
  return box instanceof HTMLElement ? (box.dataset["reviewFor"] ?? null) : null;
}

function setVerdict(id: string, status: ReviewStatus): void {
  const ta = commentBox();
  const onPage = currentIssueId() === id;
  const text = onPage && ta ? ta.value : (ctx.reviews.draft(id) ?? ctx.reviews.get(id)?.comment ?? "");
  ctx.reviews.setDraft(id, text);
  ctx.reviews.save(id, status, text);
}

let commentTimer: number | undefined;
function onComment(ta: HTMLTextAreaElement): void {
  const id = currentIssueId();
  if (!id) return;
  ta.style.height = "auto";
  ta.style.height = `${Math.min(ta.scrollHeight + 2, 420)}px`;
  ctx.reviews.setDraft(id, ta.value);
  window.clearTimeout(commentTimer);
  const status = ctx.reviews.status(id);
  if (!status) return;
  const line = byId("save-line");
  if (line) line.innerHTML = '<span class="sv">Saving…</span>';
  commentTimer = window.setTimeout(() => ctx.reviews.save(id, status, ta.value), 700);
}

function setMode(mode: string): void {
  const ta = commentBox();
  const prev = byId("review-preview");
  if (!ta || !prev) return;
  const preview = mode === "preview";
  ta.hidden = preview;
  prev.hidden = !preview;
  if (preview) prev.innerHTML = ta.value.trim() ? renderMarkdown(ta.value).value : '<p class="muted">Nothing to preview.</p>';
  for (const b of document.querySelectorAll<HTMLElement>("[data-act=mode]")) b.setAttribute("aria-pressed", b.dataset["mode"] === mode ? "true" : "false");
}

function onClick(e: MouseEvent): void {
  const t = e.target;
  if (!(t instanceof Element)) return;
  for (const d of document.querySelectorAll("details.dd[open]")) if (!d.contains(t)) d.removeAttribute("open");
  const scroll = t.closest<HTMLElement>("[data-scroll]");
  if (scroll) {
    e.preventDefault();
    byId(scroll.dataset["scroll"] ?? "")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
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
  if (act.startsWith("r-")) return reviewAction(ctx, act, el, (wave) => waveScope(ctx, wave));
  const id = currentIssueId();
  switch (act) {
    case "theme":
      return toggleTheme();
    case "help":
      return void find(HTMLDialogElement, "#help")?.showModal();
    case "verdict":
      if (id && isStatus(el.dataset["status"])) {
        setVerdict(id, el.dataset["status"]);
        if (el.dataset["status"] !== "approved" && ctx.reviews.online) commentBox()?.focus();
      }
      return;
    case "save-review": {
      const s = id ? ctx.reviews.get(id)?.status : undefined;
      if (id && s) setVerdict(id, s);
      return;
    }
    case "dataset":
      return;
    case "g-open":
      return void find(HTMLDialogElement, "#glossary")?.showModal();
    case "clear-review":
      if (id) {
        ctx.reviews.clear(id);
        const ta = commentBox();
        if (ta) ta.value = "";
      }
      return;
    case "retry":
      return ctx.reviews.retry(el.dataset["id"] ?? "");
    case "retry-all":
      return ctx.reviews.retryAll();
    case "mode":
      return setMode(el.dataset["mode"] ?? "write");
    case "edit-review":
      commentBox()?.focus();
      return;
    default:
      if (projectAction(act, el.dataset["key"] ?? "")) rerender();
  }
}

function onSubmit(e: SubmitEvent): void {
  const f = e.target;
  if (!(f instanceof HTMLFormElement)) return;
  const act = f.dataset["act"];
  if (act === "global-search") {
    e.preventDefault();
    const q = find(HTMLInputElement, "input", f)?.value.trim() ?? "";
    location.hash = `#/search?q=${encodeURIComponent(q)}`;
  } else if (act === "query-form") {
    e.preventDefault();
    const q = find(HTMLInputElement, "input[name=q]", f)?.value ?? "";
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
      location.replace("#/map");
      return;
    }
    const menu = document.querySelector("details.dd[open]") !== null;
    for (const d of document.querySelectorAll("details.dd[open]")) d.removeAttribute("open");
    if (!typing && !menu && !modal) view?.onKey?.(e);
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  const dlg = find(HTMLDialogElement, "#help");
  if (modal) return;
  if (view?.onKey?.(e)) {
    e.preventDefault();
    return;
  }
  const pageId = currentIssueId();
  const focusedId = pageId ?? rows()[kbdIndex]?.dataset["issue"] ?? null;
  switch (e.key) {
    case "/":
      e.preventDefault();
      byId("gsearch")?.focus();
      return;
    case "?":
      dlg?.showModal();
      return;
    case "j":
    case "k": {
      if (pageId) {
        const link = find(HTMLAnchorElement, e.key === "j" ? 'a[aria-label="Next issue"]' : 'a[aria-label="Previous issue"]');
        if (link) location.hash = link.getAttribute("href") ?? "";
      } else moveRow(e.key === "j" ? 1 : -1);
      return;
    }
    case "o":
    case "Enter": {
      if (e.key === "Enter" && t instanceof HTMLElement && t.closest("a,button,summary")) return;
      const link = find(HTMLAnchorElement, "a.row-link", rows()[kbdIndex] ?? document.createElement("div"));
      if (link && !pageId) location.hash = link.getAttribute("href") ?? "";
      return;
    }
    case "a":
    case "r":
    case "q": {
      if (!focusedId || !ctx.reviews.online) return;
      const status: ReviewStatus = e.key === "a" ? "approved" : e.key === "r" ? "change" : "question";
      e.preventDefault();
      setVerdict(focusedId, status);
      if (pageId && status !== "approved") commentBox()?.focus();
    }
  }
}

const failed = (what: string, e: unknown): void => {
  const target = byId("main") ?? byId("root");
  if (target) target.innerHTML = html`<div class="container page-body"><div class="blankslate big"><h1>${what}</h1><pre class="err">${e instanceof Error ? e.message : String(e)}</pre><p><button class="btn" type="button" onclick="location.reload()">Reload</button></p></div></div>`.value;
};

/** The header's height changes with the width; sticky bars below it read it from here. */
function trackHeader(): void {
  const header = document.querySelector(".gh-header");
  if (!header) return;
  const set = (): void => document.documentElement.style.setProperty("--hdr-h", `${header.getBoundingClientRect().height}px`);
  new ResizeObserver(set).observe(header);
  set();
}

async function boot(): Promise<void> {
  let datasets: readonly DatasetInfo[];
  try {
    datasets = await loadDatasets();
  } catch (e) {
    failed("The plans did not load", e);
    return;
  }
  const first = datasets[0];
  if (!first) {
    failed("No plan is configured", "datasets.ts lists no plans.");
    return;
  }
  // The plan shown is part of the page address (?ds=id); the default plan has no parameter.
  const dataset = datasets.find((d) => d.id === new URLSearchParams(location.search).get("ds")) ?? first;
  const stored = storedTheme();
  shell(datasets, dataset);
  trackHeader();
  applyTheme(stored ?? systemTheme());
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (!storedTheme()) applyTheme(systemTheme());
  });
  const main = byId("main");
  if (main) main.innerHTML = '<div class="container page-body"><p class="muted loading">Loading the plan…</p></div>';
  const reviews = new ReviewStore(dataset.id);
  let model: Model;
  let proposal: Proposal;
  try {
    [model, proposal] = await Promise.all([loadModel(dataset.id), loadProposal(dataset.id), reviews.init()]);
  } catch (e) {
    failed("The plan did not load", e);
    return;
  }
  const review = (id: string): ReviewKey => reviews.status(id) ?? (reviews.isStale(id) ? "stale" : "none");
  ctx = { model, proposal, dataset, reviews, match: { review } };
  wireDrawer(ctx);
  reviews.subscribe((id) => {
    updateChrome();
    patchSlots(id);
    patchDrawer(ctx, id);
    // One mark changed on its own: Undo for "Approve all" would no longer put things back exactly.
    if (id !== null) hideBanner();
    if (view?.onReview?.(id)) rerender();
    else {
      const cur = id ? model.byId.get(id) : undefined;
      if (cur && currentIssueId() === cur.id) patchReview(ctx, cur);
    }
  });
  document.addEventListener("click", onClick);
  document.addEventListener("submit", onSubmit);
  document.addEventListener("keydown", onKey);
  document.addEventListener("input", (e) => {
    if (e.target instanceof HTMLTextAreaElement && e.target.id === "review-comment") onComment(e.target);
  });
  document.addEventListener("change", (e) => {
    const sel = e.target;
    if (sel instanceof HTMLSelectElement && sel.dataset["act"] === "dataset") location.assign(`${location.pathname}${sel.value === first.id ? "" : `?ds=${encodeURIComponent(sel.value)}`}#/map`);
  });
  window.addEventListener("hashchange", (e) => navigate(e.oldURL));
  render(true);
  autoStartTour(parseHash(location.hash));
}

void boot();
