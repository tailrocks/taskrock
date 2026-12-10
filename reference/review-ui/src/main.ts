// Boot and the views: fetch the plan, build the model, draw the page for the address, and draw it again when the address or the marks move.
// The header, the keys, the clicks and the polling are in app-shell.ts.
import type { Ctx, View } from "./ctx";
import { byId, renderNav, resetRows, savedY, switchedPlan, storedTheme, systemTheme, applyTheme, trackHeader, updateChrome, watchApplied, watchPlan, wireDocument, tagOf, type Host } from "./app-shell";
import { planView } from "./gantt";
import { html, join, raw, type Raw } from "./html";
import { icon, logo } from "./icons";
import { issueView } from "./issue";
import { milestonesView, milestoneView } from "./issues";
import { mapRedirect, mapView, mapZoom } from "./zoom-view";
import { scheduleFacts } from "./facts";
import { focusKeyOf, restoreFocus } from "./focus";
import { isOwner, mapData } from "./mapdata";
import { buildModel, type Model } from "./model";
import { advanced, hasModeSwitch, mode, type Mode } from "./mode";
import { cutView } from "./cut-view";
import { reviewView } from "./review";
import { DRAWER, wireDrawer } from "./review-ui";
import { ReviewStore } from "./reviews";
import { homeHref, parseHash, type Route } from "./router";
import { AppliedView, DatasetList, PlanPayload, type DatasetInfo, type PlanPayloadT } from "./schema";
import { ensureText, hasText } from "./sections";
import { loadSummaries, useDataset } from "./summaries";
import { syncTour, TOUR } from "./tour";

// ---- views
function notFound(path: string, simple = false): View {
  const text = simple ? html`This part is not in this plan.` : html`Nothing at <code>${path || "/"}</code>. It may be an issue or milestone that is not in this plan.`;
  return { title: "Not found", body: html`<div class="container page-body"><div class="blankslate big">${icon("search", 40)}<h1>Not found</h1><p>${text}</p><p><a class="btn btn-primary" href="#/">Go to the whole plan</a></p></div></div>` };
}

/** Issues whose text could not be fetched: their page is drawn anyway, with the error where the text would be. */
const textFailed = new Set<string>();

function routeView(ctx: Ctx, r: Route): View {
  const { model } = ctx;
  switch (r.kind) {
    case "redirect":
      return { title: "Map", body: html`` };
    case "plan":
      return planView(ctx, r.params);
    case "map":
      return mapView(ctx, r.at, r.params);
    case "issue": {
      const issue = model.byId.get(`${r.plan}/${r.key}`);
      if (!issue) return notFound(`issue/${r.plan}/${r.key}`);
      // The text arrives first, then the page is drawn once: a page that grows when its text lands moves everything under it.
      if (!hasText(issue.id) && !textFailed.has(issue.id)) {
        const at = location.hash;
        const draw = (): void => {
          if (location.hash === at) render(false, window.scrollY);
        };
        // A failed fetch is drawn too: the page then shows its own "did not load" line instead of waiting for ever.
        void ensureText(issue.id).then(draw, () => {
          textFailed.add(issue.id);
          draw();
        });
        return { title: issue.title, body: html`<div class="container page-body"><p class="muted loading">Loading the text…</p></div>` };
      }
      return issueView(ctx, issue, r.params);
    }
    case "milestones":
      return milestonesView(ctx);
    case "milestone": {
      const m = model.repos.get(`${r.org}/${r.repo}`)?.milestones[r.number - 1];
      return m ? milestoneView(ctx, m, r.params) : notFound(`milestones/${r.org}/${r.repo}/${r.number}`);
    }
    case "review":
      return reviewView(ctx, r.params);
    case "cut":
      return cutView(ctx, r.params);
    case "notfound":
      return notFound(r.path);
  }
}

/** Pages that only Advanced mode links to. Opened in Simple mode (a shared link, Back), they say so in one line. */
const TECHNICAL: ReadonlySet<Route["kind"]> = new Set(["issue", "milestones", "milestone"]);

// ---- boot
/** One way to fetch what the page boots from: a refusal says the server's own sentence, and the answer's validator comes with its body. */
async function getJson(url: string, what: string): Promise<{ readonly json: unknown; readonly tag: string }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch((e: unknown) => {
    throw new Error(`${what}: ${e instanceof DOMException && e.name === "TimeoutError" ? "the server took too long to answer" : "the server did not answer"}`);
  });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new Error(`${what}: ${typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : `HTTP ${res.status}`}`);
  }
  return { json: await res.json(), tag: tagOf(res) };
}

/** The plan as the page needs it: the answer, checked, with its issues linked into a model. A plan that does not link up fails here, with the reason, like one the server refuses. */
async function loadPlan(url: string): Promise<{ readonly plan: PlanPayloadT; readonly model: Model; readonly tag: string }> {
  const { json, tag } = await getJson(url, "The plan");
  const plan = PlanPayload.parse(json);
  return { plan, model: buildModel(plan.issues), tag };
}

const BOOT_RETRY = [2_000, 4_000, 8_000, 16_000, 30_000];
/** Load, and on a failure say why on the page and try again, a little slower each time, until it works: a plan that is repaired shows up without a reload by hand. */
async function untilLoaded<T>(what: string, load: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await load();
    } catch (e) {
      failed(what, e);
      await new Promise((done) => setTimeout(done, BOOT_RETRY[Math.min(tries, BOOT_RETRY.length - 1)]));
    }
  }
}

const glossary = (): Raw => html`<dialog id="glossary" aria-labelledby="gl-h"><form method="dialog"><h2 id="gl-h">Words used here</h2>
  <dl class="keys gloss" id="gl-terms"></dl><button class="btn" value="close">Close</button></form></dialog>`;

function shell(datasets: readonly DatasetInfo[], current: DatasetInfo): void {
  const app = byId("root");
  if (!app) throw new Error("#root missing");
  const planName = datasets.length > 1
    ? html`<label class="hdr-ds-l" for="ds">Plan</label><select id="ds" class="hdr-ds" data-act="dataset" autocomplete="off">${join(datasets.map((d) => html`<option value="${d.id}" ${d.id === current.id ? "selected" : ""}>${d.name}</option>`))}</select><button type="button" class="btn sm" id="ds-go" aria-label="Switch to the plan chosen" hidden>Switch</button>`
    : html`<span class="hdr-ds-name">${current.name}</span>`;
  app.innerHTML = html`<a class="skip" href="#main">Skip to content</a>
    <header class="gh-header"><div class="hdr-inner">
      <a class="hdr-logo" href="${homeHref(location.pathname, current === datasets[0] ? null : current.id)}" aria-label="taskrock home: the map of the plan" title="taskrock home">${logo()}<span class="hdr-word">taskrock</span></a>
      ${planName}<span class="preview-pill" title="Nothing here is built, and nothing exists on GitHub yet"><span class="pill-long">Proposal, not built</span><span class="pill-short">Proposal</span></span>

      <nav class="hdr-nav" id="hdr-nav" aria-label="Main"></nav>
      <div class="hdr-tools"><button type="button" class="icon-btn" id="help-btn" data-act="help" aria-label="Keyboard shortcuts">${icon("keyboard", 16)}</button>
      <div class="mode-slot" id="mode-slot"></div>
      <button type="button" class="icon-btn" id="theme-btn" data-act="theme" aria-label="Switch theme">${icon("sun", 16, "sun")}${icon("moon", 16, "moon")}</button></div>
    </div></header>
    <main id="main" tabindex="-1"></main>
    <div id="live" class="visually-hidden" role="status" aria-live="polite"></div>
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
    <div id="plan-new" class="toast bad" role="status" aria-live="polite" hidden></div>
    <div id="undo" class="toast ok undo" role="status" aria-live="polite" popover="manual" hidden></div>
    ${DRAWER}${TOUR}${glossary()}
    <dialog id="help" aria-labelledby="help-h"><form method="dialog"><h2 id="help-h">Keyboard shortcuts</h2>
      <dl class="keys" id="help-keys"></dl><div id="help-opt"></div>
      <button class="btn" value="close">Close</button></form></dialog>`.value;
}

/** The Simple or Advanced switch, drawn into the header's reserved slot only on the views that differ between the two. */
const modeButton = (m: Mode, label: string): Raw => html`<button type="button" class="btn-seg" data-act="mode-set" data-mode="${m}" data-key="mode-${m}" aria-pressed="${m === mode() ? "true" : "false"}" title="${m === "simple" ? "The proposal in plain words" : "The same pages with more detail: the map, epics, tasks and milestones"}">${label}</button>`;


const modeSwitch = (): Raw => html`<div class="mode-switch seg-btns" role="group" aria-label="How much detail">${modeButton("simple", "Simple")}${modeButton("advanced", "Advanced")}</div>`;
/** Fill or empty the slot for this view. A switch that stays is left alone, so it keeps focus through its own click. */
function syncModeSwitch(kind: Route["kind"]): void {
  const slot = byId("mode-slot");
  if (!slot) return;
  const want = hasModeSwitch(kind);
  if (want !== (slot.firstElementChild !== null)) slot.innerHTML = want ? modeSwitch().value : "";
}

let ctx: Ctx;
let view: View | null = null;
let viewMode: Mode = "simple";
/** One line shown above the first page drawn (an unknown plan id was replaced), then forgotten. */
let notice = "";

/** In-place re-renders (group toggles, mode switch) keep scroll positions and keyboard focus. */
function rerender(keepInner = true): void {
  const y = window.scrollY;
  // After a mode switch the rows differ, so an old position inside a scroller means nothing: keep only the page's.
  const inner = (keepInner ? [".rm-scroll", ".table-wrap", ".gt-scroll"] : []).flatMap((sel) => {
    const e = document.querySelector(sel);
    return e instanceof HTMLElement ? [{ sel, top: e.scrollTop, left: e.scrollLeft }] : [];
  });
  const key = focusKeyOf(document.activeElement);
  render(false, y);
  for (const s of inner) {
    const e = document.querySelector(s.sel);
    if (e instanceof HTMLElement) e.scrollTo(s.left, s.top);
  }
  restoreFocus(document, key, true);
}

/** Draw the page for the current address. `y` keeps the scroll position; it is restored before anything that scrolls itself. */
function render(fromHash: boolean, y = 0): void {
  const route = parseHash(location.hash);
  // An address that moved (an old page, a level with one block, a parameter that is gone) is replaced, so Back never returns to it.
  const to = mapRedirect(ctx, route);
  if (to !== null) {
    if (to !== location.hash) location.replace(to);
    return;
  }
  view?.dispose?.();
  let v: View;
  try {
    v = routeView(ctx, route);
  } catch (e) {
    v = { title: "Error", body: html`<div class="container page-body"><div class="blankslate big"><h1>Something broke</h1><pre class="err">${e instanceof Error ? (e.stack ?? e.message) : String(e)}</pre></div></div>` };
  }
  view = v;
  viewMode = mode();
  syncModeSwitch(route.kind);
  const main = byId("main");
  if (!main) return;
  // A page that is only "not found" has no technical detail to switch to: it says so once, in its own words.
  const note = !advanced() && TECHNICAL.has(route.kind) && v.title !== "Not found" ? html`<div class="container"><p class="tech-note">${icon("graph", 14)}<span>This page shows technical detail. <button type="button" class="btn-link" data-act="mode-set" data-mode="advanced">Switch to Advanced</button> or <a href="#/">go to the map</a>.</span></p></div>` : raw("");
  const said = notice ? html`<div class="container"><p class="notice" role="status">${notice}</p></div>`.value : "";
  notice = "";
  main.innerHTML = said + note.value + v.body.value;
  nameMain(main);
  document.title = `${v.title} · taskrock`;
  resetRows();
  window.scrollTo(0, y);
  if (fromHash) main.focus({ preventScroll: true });
  try {
    v.after?.(main);
  } catch (e) {
    main.insertAdjacentHTML("afterbegin", html`<div class="container"><p class="sv bad">Part of this page failed: ${e instanceof Error ? e.message : String(e)}</p></div>`.value);
  }
  // The header, the navigation and the tour are updated whatever the page did.
  updateChrome(ctx);
  setNav(route);
  syncTour(ctx, route);
}

/** The region is named by the page's own heading, so a screen reader that lands on it after a route change says which page it is. */
function nameMain(main: HTMLElement): void {
  const h1 = main.querySelector("h1");
  if (!h1) return main.removeAttribute("aria-labelledby");
  h1.id ||= "page-title";
  main.setAttribute("aria-labelledby", h1.id);
}

/** Mark where you are in the main navigation. Every level of the map is the Map tab; an issue and a milestone count as Milestones. */
function setNav(route: Route): void {
  const here = route.kind === "map" ? "map" : route.kind === "plan" || route.kind === "cut" ? "plan" : route.kind === "review" ? "review" : route.kind === "notfound" || route.kind === "redirect" ? null : "milestones";
  for (const a of document.querySelectorAll<HTMLAnchorElement>(".hdr-nav a[data-nav]")) {
    if (a.dataset["nav"] === here) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

/** A new hash: patch a selection in place, re-render when only the view's state changed, zoom when the map moves a level. */
function navigate(oldUrl: string): void {
  const prev = parseHash(new URL(oldUrl).hash);
  const next = parseHash(location.hash);
  if (viewMode !== mode()) return prev.kind === next.kind ? rerender(false) : render(true, savedY());
  if (view?.update?.(next)) return;
  if (view?.keep?.(next)) return rerender();
  const zoom = mapZoom(ctx, prev, next);
  if (!zoom || matchMedia("(prefers-reduced-motion: reduce)").matches || !("startViewTransition" in document)) return render(true, savedY());
  const tag = (sel: string): void => document.querySelector<HTMLElement>(sel)?.style.setProperty("view-transition-name", "mp-zoom");
  tag(zoom.from);
  const back = savedY();
  const t = document.startViewTransition(() => {
    render(true, back);
    tag(zoom.to);
  });
  // A transition that is skipped (the page was hidden, another one started) rejects these; the page is already drawn.
  for (const p of [t.ready, t.finished, t.updateCallbackDone]) p.catch(() => undefined);
}

function failed(what: string, e: unknown): void {
  const target = byId("main") ?? byId("root");
  if (target) target.innerHTML = html`<div class="container page-body"><div class="blankslate big"><h1>${what}</h1><p class="sv bad">${e instanceof Error ? e.message : String(e)}</p><p><button class="btn" type="button" id="reload-btn">Reload</button></p></div></div>`.value;
  // The page's own listeners are not wired yet when a boot step fails; the button carries its own.
  byId("reload-btn")?.addEventListener("click", () => location.reload());
}

async function boot(): Promise<void> {
  // The plan shown is part of the page address (?ds=id); the default plan has no parameter. An unknown id falls back to the first plan.
  const asked = new URLSearchParams(location.search).get("ds");
  const datasets = await untilLoaded("The plans did not load", async () => DatasetList.parse((await getJson("/api/datasets", "The list of plans")).json));
  const first = datasets[0];
  if (!first) return failed("No plan is configured", "The config file lists no plans.");
  const known = datasets.find((d) => d.id === asked);
  const dataset = known ?? first;
  if (asked !== null && !known) {
    history.replaceState(history.state, "", `${location.pathname}${location.hash}`);
    notice = `There is no plan called "${asked}", so this is ${first.name}.`;
  }
  const planUrl = `/data/plan.json${dataset === first ? "" : `?ds=${encodeURIComponent(dataset.id)}`}`;
  const planP = untilLoaded("The plan did not load", () => loadPlan(planUrl));
  const appliedUrl = `/data/applied.json${dataset === first ? "" : `?ds=${encodeURIComponent(dataset.id)}`}`;
  const appliedP = fetch(appliedUrl, { cache: "no-cache", signal: AbortSignal.timeout(10_000) })
    .then(async (res) => (res.ok ? { view: AppliedView.parse(await res.json()), tag: tagOf(res) } : { view: { kind: "none" as const }, tag: "" }))
    .catch(() => ({ view: { kind: "none" as const }, tag: "" }));
  shell(datasets, dataset);
  // Chrome restores a form control's old value when the page comes back from history: the plan that is drawn decides what it shows.
  const pick = byId("ds");
  if (pick instanceof HTMLSelectElement) pick.value = dataset.id;
  if (switchedPlan() && pick) pick.focus({ preventScroll: true });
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
  const { plan, model, tag: planTag } = await planP;
  reviews.hashOf = (id) => model.byId.get(id)?.hash;
  const base = { model, proposal: plan.proposal, content: plan.content, dataset };
  const D = mapData(base);
  const facts = plan.schedule
    ? scheduleFacts({ schedule: plan.schedule, parts: D.waves.map((w) => ({ id: w.id, releases: w.releases.map((r) => r.label), taskIds: w.tasks.map((t) => t.id), ownerTaskIds: w.tasks.filter(isOwner).map((t) => t.id) })), cutIds: new Set(plan.proposal.cuts.map((c) => c.id)), planTaskIds: new Set(D.steps.tasks.map((t) => t.id)), now: new Date(), scenario: "Baseline" })
    : null;
  const applied = await appliedP;
  const proto = { ...base, schedule: plan.schedule, facts, applied: applied.view, health: plan.health, digest: plan.digest, generated: plan.generated, unassigned: plan.unassigned };
  ctx = { ...proto, reviews };
  wireDrawer();
  watchPlan(planUrl, planTag, reviews);
  const host: Host = { ctx, view: () => view, rerender, navigate };
  watchApplied(host, appliedUrl, applied);
  wireDocument(host, dataset, first);
  // One render, as soon as the plan is here: the marks patch it in place when they come (the Review page shows a skeleton until then).
  void reviewsLoaded;
  render(false, savedY());
  // The summaries arrive after the first paint; a page that shows them is drawn again once they are here.
  void loadSummaries().then(() => {
    const r = parseHash(location.hash);
    // Only a page that shows a summary is drawn again: a map with a task card open.
    if (r.kind === "map" && r.params.has("t")) rerender();
  });
}

void boot();
