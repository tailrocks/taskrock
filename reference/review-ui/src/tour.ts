import type { Ctx } from "./ctx";
import { html } from "./html";
import { mapData } from "./mapdata";
import { restoreFocus } from "./focus";
import { hrefs, type Route } from "./router";

// The guided tour: four short steps through the map's home page, skippable at any step, started only by the "Walk me through it" button.
// The step lives in the URL (#/?tour=3), so Back, Forward and Reload keep your place.

interface Step {
  readonly title: string;
  readonly text: (ctx: Ctx) => string;
  /** The part of the page to light up. */
  readonly target: string;
  /** Whether this plan has the section; steps without it are left out. */
  readonly when?: (ctx: Ctx) => boolean;
}

const CANVAS = ".zv-canvas, #zv-list";
const ALL: readonly Step[] = [
  { title: "What we propose", target: ".zv-head", text: () => "The first sentence is the whole proposal. The blocks below are its parts, and the panel at the side tells the rest." },
  { title: "A block is a part of the plan", target: CANVAS, text: (c) => `Each block is one ${mapData(c).words.noun}: its name, one line, how many tasks it holds and where your review stands. An arrow means the work at its end cannot start until the work at its start is done.` },
  { title: "Go in", target: CANVAS, text: () => "Click a block to read about it at the side. Double-click it, press Enter, or zoom in on it to open it. A part opens into its areas, then its task groups, then its tasks." },
  { title: "Always a way back", target: ".mp-crumbs", text: () => "The path above shows where you are. Click any name, press Back, or zoom out to go up." },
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
  const n = route.kind === "map" && route.at.kind === "plan" ? Number(route.params.get("tour")) : 0;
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
  const home = (tour?: number): string => hrefs.map({ kind: "plan" }, tour === undefined ? {} : { tour: String(tour) });
  link("tour-skip", n < STEPS.length ? home() : null);
  link("tour-back", n > 1 ? home(n - 1) : null);
  link("tour-next", n < STEPS.length ? home(n + 1) : home());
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
