import type { Ctx, View } from "./ctx";
import { mapData } from "./mapdata";
import { planHooks, planHrefIn } from "./plan-events";
import { bodyHtml, namingOf, planOf } from "./plan-view";
import { storyOf } from "./story";

// The plan as a Gantt chart without dates (#/plan). The x-axis is the dependency step (mapdata.ts owns it): bars that
// overlap can run in parallel. Selecting a bar marks what it waits for and what it unlocks; that is patched in place.
// The model is plan-model.ts (pure), the drawing plan-view.ts, the page's behaviour plan-events.ts; this file composes them.

export { planAction } from "./plan-events";

export function planView(ctx: Ctx, params: URLSearchParams): View {
  const P = planOf(ctx, params);
  return { title: "Plan", body: bodyHtml(P), ...planHooks(P) };
}

/** The plan address after the detail level changes: the selection moves to the row that holds it in the new mode. */
export function planHrefFor(ctx: Pick<Ctx, "model" | "proposal" | "content" | "dataset">, params: URLSearchParams, from: "simple" | "advanced", to: "simple" | "advanced"): string {
  return planHrefIn(mapData(ctx), namingOf(storyOf(ctx)), ctx.model.byId, params, from, to);
}
