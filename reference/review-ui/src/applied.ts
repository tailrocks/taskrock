// What the page does with the apply result (the shape is read in server/applied.ts): the words for its state, and the GitHub issue a draft became.
import type { AppliedViewT, ApplyResultT } from "./schema";

export const APPLY_STATE_WORD: Readonly<Record<ApplyResultT["state"], string>> = {
  running: "Running",
  done: "Done",
  budget: "Stopped on its budget: run the same command again to go on",
  rate_limit: "Paused: waiting for the GitHub rate limit",
  failed: "Stopped with errors",
};

/** The result itself, when the page has one it may show. */
const resultOf = (a: AppliedViewT): ApplyResultT | null => (a.kind === "result" ? a.result : null);

/** The issue made from a draft: the result names it by draft key, either the plan's own key or `plan/key`. */
export function issueFor(a: AppliedViewT, issue: { readonly id: string; readonly key: string }): ApplyResultT["keyToIssue"][string] | null {
  const r = resultOf(a);
  return r?.keyToIssue[issue.id] ?? r?.keyToIssue[issue.key] ?? null;
}

/** The address of a GitHub issue, built from what the result says and nothing else: a link in a result file is never followed. */
export const issueUrl = (v: { readonly repo: string; readonly number: number }): string => `https://github.com/${v.repo}/issues/${v.number}`;

/** A running apply writes its file every second; one that has not written for this long was stopped without a word. */
const STALE_RUNNING_MS = 30_000;
/** Whole minutes since the last write of a run that says it is running and has gone quiet, else null. */
export function interruptedFor(r: ApplyResultT, now: number): number | null {
  const quiet = now - Date.parse(r.updatedAt);
  return r.state === "running" && Number.isFinite(quiet) && quiet > STALE_RUNNING_MS ? Math.max(1, Math.floor(quiet / 60_000)) : null;
}

/** When a paused run may go on: its own `resumeAt`, else an hour after its last write (a secondary limit has no known end). */
export const retryAfter = (r: ApplyResultT): string => r.resumeAt ?? new Date(Date.parse(r.updatedAt) + 3_600_000).toISOString().slice(0, 19) + "Z";

/** The eight characters of a plan digest (`sha256:` and 64 hex) that an apply run prints beside the whole value: what a person can compare by eye. */
export const shortDigest = (digest: string): string => digest.replace(/^sha256:/, "").slice(0, 8);
