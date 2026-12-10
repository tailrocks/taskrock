// The one vocabulary. A part (a wave, or a milestone in a plan with steps) is the owner's word; its W-number is a small tag.
// A task group is Advanced detail; an issue is an Initiative, an Epic or a Task. Every page calls these, so a part has one name on every
// page, in both modes, and the plan has one way of saying how many issues it holds.
import type { Wave } from "./mapdata";

/** The name of a part. mapdata.ts puts the plan's written name (else the step's own) in `text.label`, so every page that asks gets the same one. */
export const partName = (_ctx: unknown, w: Pick<Wave, "text">): string => w.text.label;

/** "859 issues": the one way a page says how many issues the plan has. */
export function issuesText(model: { readonly issues: readonly unknown[] }): string {
  const n = model.issues.length;
  return `${n.toLocaleString("en-US")} ${n === 1 ? "issue" : "issues"}`;
}
