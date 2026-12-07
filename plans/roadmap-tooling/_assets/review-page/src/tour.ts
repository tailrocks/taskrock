import type { Ctx } from "./ctx";
import { html } from "./html";
import { mapData } from "./mapdata";
import { hrefs, type Route } from "./router";

// The guided tour: six short steps on the big picture, skippable at any step, shown once on a first visit.
// The step lives in the URL (#/map?tour=3), so Back, Forward and Reload keep your place.

interface Step {
  readonly title: string;
  readonly text: (ctx: Ctx) => string;
  /** The part of the page to light up. */
  readonly target: string;
}

const STEPS: readonly Step[] = [
  { title: "Seven waves, in order", target: ".mp-journey", text: (c) => `${mapData(c).waves.length} waves, roughly in the order to build them: left to right, or top to bottom on a phone. A wave is one stage of the work.` },
  { title: "Start with your decisions", target: ".mp-stop", text: (c) => { const w = mapData(c).waves[0]; return w ? `${w.id} holds ${w.owner} tasks only you can do. Later waves wait for them, so begin here.` : "Begin with the first card."; } },
  { title: "What each wave needs", target: ".mp-rel-words", text: () => "Every card says what it needs and what it unlocks, in plain words. You do not need to point at anything to see it." },
  { title: "The longest path", target: ".mp-path", text: () => "This strip is the longest chain of waves. It sets the least time the work can take. Click a stop to go there." },
  { title: "Open a wave", target: ".mp-stop-link", text: () => "Open a wave to see its task groups, then a task group to see its tasks. Back, or the Esc key, goes up one level. The Words button explains any term." },
  { title: "Review as you go", target: ".mp-review", text: (c) => { const w = mapData(c).waves[1] ?? mapData(c).waves[0]; return `${w ? `Inside a wave, "Approve all in ${w.id}" marks everything in it and shows a summary with Undo. ` : ""}One count follows you: task groups reviewed. The Review page lists what you asked to change.`; } },
];

const KEY = "review-tour-seen";
let seenInMemory = false;
const seen = (): boolean => {
  try {
    return localStorage.getItem(KEY) === "1" || seenInMemory;
  } catch {
    return seenInMemory;
  }
};
const markSeen = (): void => {
  seenInMemory = true;
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    /* storage can be blocked; the tour then stays skippable and is only shown again after a reload */
  }
};

export const TOUR = html`<dialog id="tour" class="tour" aria-labelledby="tour-h" aria-describedby="tour-b">
  <p class="tour-n" id="tour-n"></p><h2 id="tour-h" tabindex="-1"></h2><p id="tour-b"></p>
  <div class="tour-act"><a class="btn-link" id="tour-skip" href="#/map">Skip the tour</a><span class="tour-sp"></span><a class="btn" id="tour-back" href="#/map">Back</a><a class="btn btn-primary" id="tour-next" href="#/map">Next</a></div>
</dialog>`;

const dialog = (): HTMLDialogElement | null => {
  const d = document.getElementById("tour");
  return d instanceof HTMLDialogElement ? d : null;
};

export const tourOpen = (): boolean => dialog()?.open === true;

/** On a first visit to the big picture, start the tour once. */
export function autoStartTour(route: Route): void {
  if (route.kind === "map" && route.at.level === 0 && !route.params.has("tour") && !route.params.has("mine") && !seen()) location.replace(hrefs.map({ level: 0 }, { tour: "1" }));
}

/** Show the step the URL names, or close the tour. Call after every render. */
export function syncTour(ctx: Ctx, route: Route): void {
  const d = dialog();
  if (!d) return;
  for (const e of document.querySelectorAll(".tour-hl")) e.classList.remove("tour-hl");
  const n = route.kind === "map" && route.at.level === 0 ? Number(route.params.get("tour")) : 0;
  const step = Number.isInteger(n) ? STEPS[n - 1] : undefined;
  if (!step) {
    if (d.open) d.close();
    return;
  }
  markSeen();
  const set = (id: string, text: string): void => {
    const e = document.getElementById(id);
    if (e) e.textContent = text;
  };
  const link = (id: string, href: string | null): void => {
    const e = document.getElementById(id);
    if (!(e instanceof HTMLAnchorElement)) return;
    e.hidden = href === null;
    if (href !== null) e.href = href;
  };
  set("tour-n", `Step ${n} of ${STEPS.length}`);
  set("tour-h", step.title);
  set("tour-b", step.text(ctx));
  link("tour-skip", n < STEPS.length ? hrefs.map({ level: 0 }) : null);
  link("tour-back", n > 1 ? hrefs.map({ level: 0 }, { tour: String(n - 1) }) : null);
  link("tour-next", n < STEPS.length ? hrefs.map({ level: 0 }, { tour: String(n + 1) }) : hrefs.map({ level: 0 }));
  set("tour-next", n < STEPS.length ? "Next" : "Done");
  const target = document.querySelector<HTMLElement>(`#main ${step.target}`);
  if (target) {
    target.classList.add("tour-hl");
    target.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  if (!d.open) d.show();
  document.getElementById("tour-h")?.focus({ preventScroll: true });
}
