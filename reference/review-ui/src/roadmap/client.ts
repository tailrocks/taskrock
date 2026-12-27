import { renderMarkdown } from "../md";
import { plural } from "../html";
import { describeHit, hiddenIn, revealHidden } from "../hidden";
import { Snapshot, type Report } from "./model";
import { pages } from "./pages";

const source = document.getElementById("report")!;
const report: Report = JSON.parse(source.textContent!, (_, value) => typeof value === "string" ? revealHidden(value) : value);
const snapshot = new Snapshot(report);
source.insertAdjacentHTML("afterend", pages(snapshot).value);
source.remove();
document.title = report.plan.id + " · TaskRock roadmap";

const all = (selector: string, root: ParentNode = document) => Array.from(root.querySelectorAll<HTMLElement>(selector));
for (const bar of all(".Progress [data-percent]")) bar.style.width = bar.dataset.percent + "%";
const device = matchMedia("(prefers-color-scheme: dark)");
function appearance(theme: string) {
  const system = device.matches ? "dark" : "light";
  document.documentElement.dataset.theme = theme === "device" ? system : theme;
  const root = document.documentElement;
  root.dataset.colorMode = root.dataset.theme === "light" ? "light" : "dark";
  root.dataset.darkTheme = theme === "dark_dimmed" ? theme : "dark";
  for (const b of all("button[data-theme]")) b.setAttribute("aria-pressed", String(b.dataset.theme === theme));
}
function current() {
  return document.querySelector<HTMLElement>("button[data-theme][aria-pressed=true]")?.dataset.theme ?? "device";
}
device.onchange = () => appearance(current());
for (const button of all("button[data-theme]")) button.onclick = () => {
  const theme = button.dataset.theme ?? "device";
  appearance(theme);
  try { localStorage.setItem("roadmap-theme", theme); } catch { /* Optional on file URLs. */ }
};
let preference = "device";
try { preference = localStorage.getItem("roadmap-theme") ?? preference; } catch { /* Device is the default. */ }
appearance(["light", "dark", "dark_dimmed"].includes(preference) ? preference : "device");

for (const button of all("[data-copy]")) {
  let timer: ReturnType<typeof setTimeout>;
  button.onclick = async () => {
    const message = button.nextElementSibling!;
    clearTimeout(timer);
    button.classList.remove("copied");
    try {
      await navigator.clipboard.writeText(button.dataset.copy!);
      button.classList.add("copied");
      message.textContent = "Copied";
      timer = setTimeout(() => {
        button.classList.remove("copied");
        message.textContent = "";
      }, 1600);
    } catch {
      message.textContent = "Copy failed. Retry or select the key.";
    }
  };
}

const path = () => location.hash.slice(1).split("?")[0] || "/overview";
const query = () => new URLSearchParams(location.hash.split("?")[1]);
const views = all(".view");
const remember = () => history.replaceState({ y: scrollY, focus: all("a,button,input,select").indexOf(document.activeElement as HTMLElement) }, "");
history.scrollRestoration = "manual";
document.addEventListener("click", e => {
  if (e.target instanceof Element && e.target.closest("a")) remember();
});
function replace(params: URLSearchParams) {
  history.replaceState(null, "", `#${path()}${params.size ? "?" + params : ""}`);
}

const inventory = new WeakMap<HTMLElement, HTMLElement[]>();
const statuses = new Map([["blocked","Blocked"],["in-work","In progress"],["planned","Todo"],["done","Done"]]);

function sizeBoard() {
  const board = document.querySelector<HTMLElement>('.view:not([hidden]) [data-layout=board] .rows');
  if (board) board.style.setProperty("--board-top", (board.getBoundingClientRect().top + scrollY) + "px");
}
window.addEventListener("resize", sizeBoard);
document.addEventListener("toggle", sizeBoard, true);

function directory(root: HTMLElement) {
  const form = root.querySelector("form")!;
  const rows = root.querySelector<HTMLElement>(".rows")!;
  const entries = inventory.get(root) ?? all("[data-key]", rows);
  inventory.set(root, entries);
  const params = query();
  const layout = root.classList.contains("tasks") ? "list" :
    ["board","roadmap"].includes(params.get("layout") ?? "") ? params.get("layout")! : "table";
  root.dataset.layout = layout;
  const initial = layout === "table" || layout === "list" ? root.dataset.initial! : "";
  const state = params.get("state") ?? initial;
  const set = (name: string, value: string) => {
    const field = form.elements.namedItem(name) as HTMLSelectElement;
    field.value = value;
  };
  for (const field of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select")) field.value = params.get(field.name) ?? "";
  set("state",state);
  if (state === "week" && !params.has("by")) set("by","assignee");
  function fields() {
    const p = new URLSearchParams();
    for (const [key,v] of new FormData(form)) if (v || key === "state" && initial) p.set(key,String(v));
    if (params.has("epic")) p.set("epic",params.get("epic")!);
    if (layout === "board" || layout === "roadmap") p.set("layout",layout);
    return p;
  }
  function update() {
    const p = fields();
    const candidates = entries.filter(({ dataset: d }) => {
      for (const k of ["owner", "org"]) if (p.get(k) && !JSON.parse(d[k]!).includes(p.get(k))) return false;
      return (!p.has("epic") || d.epic!.split(" ").includes(p.get("epic")!))
        && d.name!.toLowerCase().includes(p.get("q")?.trim().toLowerCase() ?? "");
    });
    const filter = p.get("state");
    const matches = filter ? candidates.filter(el => el.dataset.state!.split(" ").includes(filter)) : candidates;
    const more = root.querySelector<HTMLAnchorElement>(".all-matches")!;
    more.hidden = !candidates.length || !!matches.length;
    if (!more.hidden) {
      const wider = new URLSearchParams(p);
      wider.set("state", "");
      more.href = "#" + path() + "?" + wider;
      more.textContent = "Show " + plural(candidates.length, "match", "matches") + " in all states";
    }
    const group = layout === "board" ? "status" : layout === "roadmap" ? "" : p.get("by") ?? "";
    const label = (el: HTMLElement) => el.dataset[group] ?? "";
    if (group) matches.sort((a,b) => label(a).localeCompare(label(b),"en",{numeric:true}));
    const pageCount = layout === "list" ? Math.ceil(matches.length / 25) : 1;
    const page = Math.max(1,Math.min(Number.parseInt(query().get("page") ?? "1",10) || 1,pageCount));
    const visible = layout === "list" ? matches.slice((page-1)*25,page*25) : matches;
    rows.replaceChildren();
    if (group) {
      const totals = new Map<string, number>();
      for (const row of matches) totals.set(label(row), (totals.get(label(row)) ?? 0) + 1);
      const keys = group === "status" ? statuses.keys() : new Set(visible.map(label));
      for (const key of keys) {
        const items = visible.filter(el => label(el) === key);
        if (!items.length && layout !== "board") continue;
        const lane = document.createElement("section");
        const heading = document.createElement("h3");
        heading.className = "group";
        heading.textContent = (group === "status" ? statuses.get(key) : key) + "  ·  " + (totals.get(key) ?? 0);
        lane.append(heading,...items);
        rows.append(lane);
      }
    } else rows.append(...visible);
    if (layout === "board") sizeBoard();
    if (layout === "roadmap") timeline(root,visible);
    root.querySelector(".counts [aria-live]")!.textContent = plural(matches.length,"task");
    root.querySelector<HTMLElement>(".empty")!.hidden = !!matches.length;
    for (const a of root.querySelectorAll<HTMLAnchorElement>("a[data-filter],a[data-layout],a[data-epic-filter]")) {
      const next = new URLSearchParams(p);
      const { filter, layout: view, epicFilter } = a.dataset;
      if (filter) {
        next.set("state",filter);
        if (filter === "week") next.set("by","assignee");
        a.setAttribute("aria-current",String(filter === p.get("state")));
      } else if (view) {
        next.set("layout",view);
        if (!params.has("state") && p.get("state") === initial) next.delete("state");
        a.setAttribute("aria-current",String(view === layout));
      } else {
        if (epicFilter) next.set("epic",epicFilter);
        else next.delete("epic");
        a.setAttribute("aria-current",String(epicFilter === (p.get("epic") ?? "")));
      }
      a.hash = path() + (next.size ? "?" + next : "");
    }
    const pages = root.querySelector(".pagination")!;
    pages.replaceChildren();
    if (pageCount > 1) for (let n = 1; n <= pageCount; n++) {
      const a = document.createElement("a");
      a.textContent = String(n);
      a.setAttribute("aria-label","Page " + n);
      a.setAttribute("aria-current",String(n === page));
      p.set("page",String(n));
      a.href = "#" + path() + "?" + p;
      pages.append(a);
    }
  }
  form.oninput = () => { replace(fields()); update(); };
  form.onreset = event => {
    event.preventDefault();
    const p = new URLSearchParams();
    p.set("state","");
    if (layout === "board" || layout === "roadmap") p.set("layout",layout);
    replace(p);
    directory(root);
  };
  form.onsubmit = event => {
    event.preventDefault();
    rows.querySelector<HTMLAnchorElement>("h3 a")?.click();
  };
  const dialog = root.querySelector("dialog")!;
  dialog.querySelector("button")!.onclick = () => dialog.close();
  for (const el of entries) el.querySelector("button")!.onclick = () => {
    for (const item of all("[data-info]",dialog)) item.hidden = item.dataset.info !== el.dataset.key;
    dialog.showModal();
  };
  update();
}

function timeline(root: HTMLElement, entries: HTMLElement[]) {
  const days = all("[data-day]",root).map(el => Number(el.dataset.day));
  const step = (days[1] ?? 1) - (days[0] ?? 0);
  const canvas = root.querySelector<HTMLElement>(".canvas")!;
  const today = days.indexOf(0);
  canvas.style.setProperty("--days",String(days.length+1));
  canvas.style.setProperty("--today",String(today));
  for (const entry of entries) {
    const day = entry.dataset.offset!;
    entry.style.setProperty("--day",String(day ? today + Math.floor(Number(day) / step) : days.length));
  }
  canvas.scrollLeft = today * 144;
}

function navigate(initial = false) {
  document.querySelector<HTMLDialogElement>("dialog[open]")?.close();
  const view = views.find(v => v.id === path());
  for (const el of views) el.hidden = el !== view;
  document.getElementById("missing")!.hidden = !!view;
  const active = path().split("/")[1];
  const tab = view?.dataset.tab ?? (active === "project" ? "projects" : active === "issue" ? "tasks" : active);
  for (const a of document.querySelectorAll("nav a")) {
    if (a.getAttribute("href") === `#/${tab}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (!view) return;
  if (active === "milestones") {
    const requested = query().get("state");
    const scope = requested === "done" || requested === "late" ? requested : "open";
    for (const el of all("[data-list]", view)) el.hidden = el.dataset.list !== (scope === "done" ? "done" : "open");
    for (const el of all("[data-late]", view)) el.hidden = scope === "late" && el.dataset.late !== "true";
    for (const el of all("[data-scope]", view)) el.setAttribute("aria-current", String(el.dataset.scope === scope));
    view.querySelector<HTMLElement>(".empty")!.hidden = !!view.querySelector("[data-list]:not([hidden]) article:not([hidden])");
  }
  for (const pre of all("pre.markdown", view)) {
    const body = document.createElement("div");
    body.className = "markdown markdown-body";
    const text = pre.textContent ?? "";
    const hits = hiddenIn("body", text);
    if (hits.length) {
      const notice = document.createElement("p");
      notice.textContent = hits.map(describeHit).join(" · ");
      pre.before(notice);
    }
    body.innerHTML = renderMarkdown(text).value;
    for (const img of all("img", body)) img.remove();
    for (const a of all("a", body)) a.replaceWith(...a.childNodes);
    pre.replaceWith(body);
  }
  const list = view.querySelector<HTMLElement>(".directory");
  if (list) directory(list);
  const state = history.state;
  const prior = state && all("a,button,input,select")[state.focus];
  if (!initial) (prior ?? view).focus({ preventScroll: true });
  scrollTo(0, state?.y ?? 0);
}
window.addEventListener("hashchange", () => navigate());
document.addEventListener("keydown", event => {
  if (document.querySelector("dialog[open]")) return;
  if (event.target instanceof Element && event.target.closest(".entry") && ["ArrowDown", "ArrowUp"].includes(event.key)) {
    const row = event.target.closest<HTMLElement>(".entry")!;
    const rows = all(".entry",row.closest(".rows")!);
    const target = rows[rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)];
    event.preventDefault();
    target?.querySelector<HTMLElement>("h3 a")?.focus();
  }
  if (event.key === "/" && !event.ctrlKey && !event.metaKey && !(event.target instanceof HTMLInputElement)) {
    const input = document.querySelector<HTMLInputElement>(".view:not([hidden]) input[type=search]");
    if (input) {
      event.preventDefault();
      input.focus();
    }
  }
});
navigate(true);
document.documentElement.classList.add("ready");
