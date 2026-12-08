import type { Ctx } from "./ctx";
import { html, plural } from "./html";
import { mapData } from "./mapdata";
import { partOf, storyOf } from "./story";
import { restoreFocus } from "./focus";
import { hrefs, type Route } from "./router";

// The guided tour: short steps through the story on the overview, skippable at any step, started only by the "Walk me through it" link.
// The step lives in the URL (#/?tour=3), so Back, Forward and Reload keep your place.

interface Step {
  readonly title: string;
  readonly text: (ctx: Ctx) => string;
  /** The part of the page to light up. */
  readonly target: string;
  /** Whether this plan has the section; steps without it are left out. */
  readonly when?: (ctx: Ctx) => boolean;
}

const ALL: readonly Step[] = [
  { title: "What we propose", target: ".st-hero", text: () => "The first sentence is the whole proposal. Everything below explains it." },
  { title: "Why: the problem today", target: ".st-problem", when: (c) => storyOf(c).problem.length > 0, text: () => "What users cannot do today, in three lines." },
  { title: "Needs you", target: "#st-asks", text: (c) => { const w = mapData(c).waves[0]; return `Your approval first, then ${w && w.owner > 0 ? plural(w.owner, "short answer") : "a few answers"}. Building waits for them.`; } },
  { title: "31 December", target: ".st-year", when: (c) => c.facts !== null, text: () => "The honest answer in one sentence, and both estimates once. The risks of each part, with what we do about them, are on the part's page." },
  { title: "What users get", target: ".st-parts", text: (c) => (storyOf(c).written ? "One row per part, in order. Open a part for the full before and after, its risks, and your verdict." : "One row per part. Open a part to see the work in it and to give your verdict.") },
  { title: "The order, and why", target: ".st-order", when: (c) => mapData(c).waves.some((w) => partOf(storyOf(c), w).why !== ""), text: () => "Each part says why it sits where it does. The order is a priority, not a queue: work whose blockers are done starts at once." },
  { title: "The plan, step by step", target: ".st-cta", text: (c) => (c.schedule ? "The Plan page shows the same parts on a calendar estimate: what can run in parallel, and what waits for what. Click any bar." : "The Plan page shows the same parts in steps, since this plan has no dates: what can run in parallel, and what waits for what. Click any bar.") },
  { title: "Simple or Advanced", target: ".mode-switch", text: () => "Simple shows the proposal in plain words. Advanced shows the same pages with more detail: the dependency map under each part, its epics and tasks, and the milestones. Counts and names stay the same. The switch remembers your choice." },
];
const stepsFor = (ctx: Ctx): readonly Step[] => ALL.filter((s) => !s.when || s.when(ctx));

export const TOUR = html`<dialog id="tour" class="tour" aria-labelledby="tour-h" aria-describedby="tour-b">
  <p class="tour-n" id="tour-n"></p><h2 id="tour-h" tabindex="-1"></h2><p id="tour-b"></p>
  <div class="tour-act"><a class="btn-link" id="tour-skip" href="#/">Skip the tour</a><span class="tour-sp"></span><a class="btn" id="tour-back" href="#/">Back</a><a class="btn btn-primary" id="tour-next" href="#/">Next</a></div>
</dialog>`;

const dialog = (): HTMLDialogElement | null => {
  const d = document.getElementById("tour");
  return d instanceof HTMLDialogElement ? d : null;
};

export const tourOpen = (): boolean => dialog()?.open === true;

/** Show the step the URL names, or close the tour. Call after every render. */
export function syncTour(ctx: Ctx, route: Route): void {
  const d = dialog();
  if (!d) return;
  for (const e of document.querySelectorAll(".tour-hl")) e.classList.remove("tour-hl");
  const STEPS = stepsFor(ctx);
  const n = route.kind === "overview" ? Number(route.params.get("tour")) : 0;
  const step = Number.isInteger(n) ? STEPS[n - 1] : undefined;
  if (!step) {
    if (d.open) {
      d.close();
      // Skip or Done: focus goes back to the link that started the tour (the page was drawn again, so it is found by its key).
      restoreFocus(document, { act: "", key: "tour-start" });
    }
    return;
  }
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
  link("tour-skip", n < STEPS.length ? hrefs.overview() : null);
  link("tour-back", n > 1 ? hrefs.overview({ tour: String(n - 1) }) : null);
  link("tour-next", n < STEPS.length ? hrefs.overview({ tour: String(n + 1) }) : hrefs.overview());
  set("tour-next", n < STEPS.length ? "Next" : "Done");
  const target = document.querySelector<HTMLElement>(step.target);
  if (target) {
    target.classList.add("tour-hl");
    // The step's section must be on screen: scroll after this frame's layout, so no later scroll restore undoes it.
    requestAnimationFrame(() => target.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  }
  if (!d.open) d.show();
  document.getElementById("tour-h")?.focus({ preventScroll: true });
}
