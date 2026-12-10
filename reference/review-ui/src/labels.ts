// Short names for tasks: the one place a task title is trimmed for a card, a chart row or a list.
import { isLeafKind } from "./schema";
import type { Issue } from "./model";
import type { MapData } from "./mapdata";
import { hrefs } from "./router";
import { summaryOf } from "./summaries";

/** "00 F0.7" from "00 F0.7: Confirm ..."; "00 F3" for an epic; "Plan 00" for an initiative. */
export function refOf(i: Issue): string {
  return /^(\d+ [A-Za-z]+\d*(?:\.\d+)?):/.exec(i.title)?.[1] ?? (i.kind === "Initiative" ? `Plan ${i.plan.slice(0, 2)}` : i.key);
}

export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  let cut = s.slice(0, max).replace(/\s+\S*$/, "");
  if ((cut.match(/`/g)?.length ?? 0) % 2 === 1) cut = cut.slice(0, cut.lastIndexOf("`")).trimEnd();
  return `${cut.replace(/[\s,;:(]+$/, "")}…`;
}

/** The task title without its id. A title of under four words says little, so it borrows the start of the Outcome. */
export function shortTitle(i: Issue): string {
  // The repository is shown on its own, so a leading "In `repo`:" says nothing.
  const bare = (t: string): string => t.replace(/^In `[^`]+`:?\s*/, "");
  const title = bare(i.title.replace(/^\d+ [A-Za-z]+\d*\.\d+: /, "")).replace(/\.\.\.$/, "…");
  if (title.split(/\s+/).length >= 4) return title;
  const outcome = bare(summaryOf(i.id));
  return outcome.length > title.length ? clip(outcome, 100) : title;
}

/** Where a task lives on the map. */
export function taskHref(D: MapData, t: Issue): string {
  const w = D.waveOf.get(t.id);
  const s = D.sliceOf.get(t.id);
  if (!w || !s) return hrefs.issue(t);
  return hrefs.map({ kind: "group", part: w.id, epic: s.id }, { t: t.id });
}

/** A short name for a task: the written label or note of an owner task, else its title. */
const labels = new WeakMap<Issue, string>();
export function labelOf(D: MapData, t: Issue): string {
  const hit = labels.get(t);
  if (hit !== undefined) return hit;
  const made = D.ownerLabel(t.id) ?? (D.ownerNote.has(t.id) ? clip(fullLabelOf(D, t), 70) : shortTitle(t));
  labels.set(t, made);
  return made;
}
/** The same name whole: where a card has room, its title is never cut. */
export function fullLabelOf(D: MapData, t: Issue): string {
  const note = D.ownerNote.get(t.id);
  return D.ownerLabel(t.id) ?? (note ? (note.split(/(?<=\.)\s/)[0] ?? note) : shortTitle(t));
}

/** One line for an issue in a list: a task by its short title, an epic or an Initiative by its title without the plan's number. */
export const issueLine = (i: Issue): string => (isLeafKind(i.kind) ? shortTitle(i) : i.title.replace(/^\d+ [A-Za-z]+\d*(?:\.\d+)?: /, "").replace(/^In `[^`]+`:?\s*/, ""));
