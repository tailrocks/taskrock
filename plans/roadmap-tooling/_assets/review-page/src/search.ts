// Finding issues by what the owner types in the filter on the Milestones page. Every word has to appear in the issue's title, key, plan, repository or milestone.
import type { Issue } from "./model";

export interface Found {
  /** The first `limit` matches, in plan order. */
  readonly hits: readonly Issue[];
  /** How many match in all. */
  readonly total: number;
}

/** A query of fewer than two characters finds nothing: one letter matches nearly everything and lists it all. */
export function findIssues(issues: readonly Issue[], query: string, limit: number): Found {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.join("").length < 2) return { hits: [], total: 0 };
  const all = issues.filter((i) => words.every((w) => i.searchText.includes(w)));
  return { hits: all.slice(0, limit), total: all.length };
}

let asked = false;
/** The / key was pressed on another page: the filter takes focus when the Milestones page is drawn. */
export const askForSearch = (): void => {
  asked = true;
};
/** True once after `askForSearch`. */
export function takeSearchRequest(): boolean {
  const was = asked;
  asked = false;
  return was;
}
