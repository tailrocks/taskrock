import { renderMarkdown } from "../md";
import { plural } from "../html";

const all = (selector: string, root: ParentNode = document) => Array.from(root.querySelectorAll<HTMLElement>(selector));
const device = matchMedia("(prefers-color-scheme: dark)");
function appearance(theme: string) {
  const system = device.matches ? "dark" : "light";
  document.documentElement.dataset.theme = theme === "device" ? system : theme;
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
appearance(["light", "dark"].includes(preference) ? preference : "device");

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
function directory(root: HTMLElement) {
  const form = root.querySelector("form")!;
  const rows = root.querySelector<HTMLElement>(".rows")!;
  const entries = inventory.get(root) ?? all("[data-key]", rows);
  inventory.set(root, entries);
  const params = query();
  for (const field of form.querySelectorAll("input,select")) field.value = params.get(field.name) ?? "";
  const fields = () => new URLSearchParams(Array.from(new FormData(form), ([k, v]) => [k, String(v)] as [string, string]).filter(([, v]) => v));
  function update() {
    const p = query();
    const filter = fields();
    const matches = entries.filter(({ dataset: d }) => {
      for (const k of ["owner", "org"]) if (filter.get(k) && !JSON.parse(d[k]!).includes(filter.get(k))) return false;
      return (!p.has("epic") || d.epic!.split(" ").includes(p.get("epic")!))
        && (!filter.has("state") || d.state!.split(" ").includes(filter.get("state")!))
        && d.name!.toLowerCase().includes(filter.get("q")?.trim().toLowerCase() ?? "");
    });
    const selected = matches.find(el => el.dataset.key === p.get("sel")) ?? matches[0];
    const group = filter.get("by") || "steps";
    const label = (el: HTMLElement) => el.dataset[group]!;
    matches.sort((a, b) => label(a).localeCompare(label(b), "en", { numeric: true }));
    rows.replaceChildren();
    let previous;
    for (const el of matches) {
      if (label(el) !== previous) {
        const h = document.createElement("h3");
        h.textContent = previous = label(el);
        rows.append(h);
      }
      el.querySelector("button")!.setAttribute("aria-pressed", String(el === selected));
      rows.append(el);
    }
    root.querySelector(".results h2")!.textContent = plural(matches.length, "task");
    root.querySelector<HTMLElement>(".empty")!.hidden = !!matches.length;
    root.querySelector<HTMLElement>(".inspector")!.hidden = !selected;
    for (const el of all("[data-info]", root)) el.hidden = el.dataset.info !== selected?.dataset.key;
    for (const a of root.querySelectorAll<HTMLAnchorElement>(".tree a:has(.counter)")) {
      const scope = new URLSearchParams(a.hash.split("?")[1]).get("epic");
      const options = fields();
      if (scope) options.set("epic", scope);
      a.hash = path() + (options.size ? "?" + options : "");
      a.setAttribute("aria-current", String(scope === p.get("epic")));
    }
  }
  form.oninput = () => {
    const p = fields();
    if (params.has("epic")) p.set("epic", params.get("epic")!);
    replace(p);
    update();
  };
  form.onreset = event => {
    event.preventDefault();
    replace(new URLSearchParams());
    directory(root);
  };
  form.onsubmit = event => {
    event.preventDefault();
    rows.querySelector<HTMLAnchorElement>("a")?.click();
  };
  for (const el of entries) el.querySelector("button")!.onclick = () => {
    const p = query();
    p.set("sel", el.dataset.key!);
    replace(p);
    update();
    const item = root.querySelector<HTMLElement>("[data-info]:not([hidden]) a");
    item?.focus();
  };
  update();
}

function navigate(initial = false) {
  const view = views.find(v => v.id === path());
  for (const el of views) el.hidden = el !== view;
  document.getElementById("missing")!.hidden = !!view;
  const active = path().split("/")[1];
  const tab = active === "project" ? "projects" : active === "issue" ? "tasks" : active;
  for (const a of document.querySelectorAll("nav a")) {
    if (a.getAttribute("href") === `#/${tab}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (!view) return;
  for (const pre of all("pre.markdown", view)) {
    const body = document.createElement("div");
    body.className = "markdown";
    body.innerHTML = renderMarkdown(pre.textContent ?? "").value;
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
