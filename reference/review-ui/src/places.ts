// Where a thing the owner said something about lives: a name, a kind in words, a place to open it. Shared by the review page and the export.
import type { Ctx } from "./ctx";
import { labelOf, taskHref } from "./labels";
import type { MapData, Wave } from "./mapdata";
import { partName } from "./names";
import { hrefs } from "./router";
import type { MarkLookup } from "./groups";
import { isLeafKind } from "./schema";
import type { Issue } from "./model";
import { mapData } from "./mapdata";

export interface Place {
  readonly id: string;
  readonly name: string;
  readonly kind: "part" | "task group" | "task" | "issue";
  readonly href: string;
  readonly wave: Wave | null;
}

export function placeOf(ctx: Ctx, D: MapData, id: string, ask: boolean): Place | null {
  if (ask) {
    const w = D.waves.find((x) => x.reviewId === id);
    if (w) return { id, name: partName(ctx, w), kind: "part", href: hrefs.map({ kind: "part", part: w.id }), wave: w };
    for (const home of D.waves) {
      const s = home.slices.find((x) => x.reviewId === id);
      if (s) return { id, name: s.label, kind: "task group", href: hrefs.map({ kind: "group", part: home.id, epic: s.id }), wave: home };
    }
    return null;
  }
  const issue = ctx.model.byId.get(id);
  if (!issue) return null;
  const w = D.waveOf.get(id) ?? null;
  if (isLeafKind(issue.kind)) return { id, name: labelOf(D, issue), kind: "task", href: w ? taskHref(D, issue) : hrefs.issue(issue), wave: w };
  return { id, name: issue.title.replace(/`/g, ""), kind: "issue", href: hrefs.issue(issue), wave: null };
}

/** The list an issue page walks with Prev, Next, j, k and n. */
export interface Walk {
  readonly name: string;
  readonly issues: readonly Issue[];
  /** The `in` value that brings this list back on the next page; null for the issue's own milestone, which every page can work out. */
  readonly param: string | null;
}

/** The list the owner came from (`in=g:<part or task group>`), else the issue's milestone. A list the issue is not in is no list: the milestone then. */
export function walkOf(ctx: Ctx, issue: Issue, params: URLSearchParams): Walk {
  const asked = params.get("in");
  if (asked?.startsWith("g:")) {
    const D = mapData(ctx);
    const ids = D.groupIssues.get(asked.slice(2));
    if (ids?.includes(issue.id)) {
      const issues = ids.flatMap((id) => ctx.model.byId.get(id) ?? []);
      return { name: placeOf(ctx, D, asked.slice(2), true)?.name ?? "this list", issues, param: asked };
    }
  }
  const ms = ctx.model.milestoneOf(issue);
  return { name: ms.title, issues: ms.issues, param: null };
}

/** The next issue after position `from` that has no mark or went out of date, looking on from there and then from the start; null when every other issue has been looked at. */
export function nextToReview(issues: readonly Issue[], from: number, marks: MarkLookup): Issue | null {
  for (let step = 1; step < issues.length; step++) {
    const i = issues[(from + step + issues.length) % issues.length];
    const m = i ? marks(i.id) : null;
    if (i && (!m || m.outdated)) return i;
  }
  return null;
}
