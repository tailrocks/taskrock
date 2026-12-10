// The one-line summaries of tasks, loaded after the first paint, and the plan the page is showing (the data URLs name it). No DOM here: labels use it.
import { Summaries } from "./schema";

let dataset = "";
export const useDataset = (ds: string): void => {
  dataset = ds;
};
export const datasetId = (): string => dataset;

// Nothing on a first screen needs the summaries, so they come after the first paint.
let summaries: Readonly<Record<string, string>> = {};
let summariesP: Promise<void> | null = null;
/** The first paragraph of a task's Outcome; empty until `loadSummaries` has finished. */
export const summaryOf = (id: string): string => summaries[id] ?? "";
export function loadSummaries(): Promise<void> {
  summariesP ??= fetch(`/data/summaries.json?ds=${encodeURIComponent(dataset)}`, { signal: AbortSignal.timeout(20_000) })
    .then(async (res) => {
      if (res.ok) summaries = Summaries.parse(await res.json());
    })
    .catch(() => undefined);
  return summariesP;
}

