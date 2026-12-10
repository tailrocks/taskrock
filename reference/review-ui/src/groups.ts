// What a part (a wave or step) or a task group (one epic inside one part) is, as far as review goes: a list of issues and
// maybe an ask. It holds no mark of its own. Its state is derived here, from the marks of its issues and from its ask, so
// every page that shows it shows the same thing. Pure: no DOM, no store; callers pass lookups.
import type { AskStatus, ReviewStatus } from "./schema";

/** The mark of an issue as it counts: its verdict, and whether the issue changed since. */
export interface Mark {
  readonly status: ReviewStatus;
  readonly outdated: boolean;
}
export type MarkLookup = (id: string) => Mark | null | undefined;
export type AskLookup = (groupId: string) => AskStatus | null | undefined;

/** The issues under a group with an open question or change request, by what the request is. A question outranks a change. */
export type AskedIssues = ReadonlyMap<string, "change" | "question">;

/** `groups` maps a part or task group to its issues; `asks` are the open asks by group id. */
export function askedIssues(groups: ReadonlyMap<string, readonly string[]>, asks: Iterable<readonly [string, { readonly status: AskStatus }]>): AskedIssues {
  const out = new Map<string, "change" | "question">();
  for (const [group, a] of asks) {
    for (const id of groups.get(group) ?? []) if (out.get(id) !== "question") out.set(id, a.status);
  }
  return out;
}

/**
 * The marks as they count while requests are open: an approval under an open ask counts as asked, so a part with a request open is
 * never all approved. The stored marks stay as they are, so closing the request brings the approvals back. One rule for every page.
 */
export function withAsks(marks: MarkLookup, asked: AskedIssues): MarkLookup {
  if (asked.size === 0) return marks;
  return (id) => {
    const m = marks(id);
    const a = asked.get(id);
    return m && a && m.status === "approved" && !m.outdated ? { status: a, outdated: false } : m;
  };
}

/** Issues by what the owner has said about them. Every issue is in exactly one of the five. */
export interface Counts {
  readonly total: number;
  readonly approved: number;
  /** A verdict was given, then the issue changed. */
  readonly stale: number;
  /** An issue marked "Ask for change". */
  readonly change: number;
  /** An issue marked "Ask a question". */
  readonly question: number;
  readonly unmarked: number;
}

/** The one word for a group, strongest first: an open question, an open change, something out of date, partly done, nothing yet, all approved. */
export type Verdict = "question" | "change" | "stale" | "partial" | "none" | "approved";

export interface GroupState {
  readonly counts: Counts;
  /** The group's own open ask, when it has one. */
  readonly ask: AskStatus | null;
  readonly verdict: Verdict;
}

export function countIssues(issueIds: Iterable<string>, marks: MarkLookup): Counts {
  let total = 0;
  let approved = 0;
  let stale = 0;
  let change = 0;
  let question = 0;
  for (const id of issueIds) {
    total++;
    const m = marks(id);
    if (!m) continue;
    if (m.outdated) stale++;
    else if (m.status === "approved") approved++;
    else if (m.status === "change") change++;
    else question++;
  }
  return { total, approved, stale, change, question, unmarked: total - approved - stale - change - question };
}

/**
 * The state of a group. Precedence: an open question, then an open change (the group's own ask, or an issue marked so), then
 * out of date, then partly marked or not marked, then approved. A group with an open ask is never "approved", whatever its issues say.
 */
export function groupState(issueIds: readonly string[], marks: MarkLookup, asks: AskLookup, groupId: string): GroupState {
  const counts = countIssues(issueIds, marks);
  const ask = asks(groupId) ?? null;
  const verdict: Verdict =
    ask === "question" || counts.question > 0
      ? "question"
      : ask === "change" || counts.change > 0
        ? "change"
        : counts.stale > 0
          ? "stale"
          : counts.total > 0 && counts.approved === counts.total
            ? "approved"
            : counts.approved === 0
              ? "none"
              : "partial";
  return { counts, ask, verdict };
}

/** How many parts are approved: every issue approved at its current text and no ask open. */
export function partsApproved(parts: readonly { readonly id: string; readonly issueIds: readonly string[] }[], marks: MarkLookup, asks: AskLookup): { readonly approved: number; readonly total: number } {
  return { approved: parts.filter((p) => groupState(p.issueIds, marks, asks, p.id).verdict === "approved").length, total: parts.length };
}
