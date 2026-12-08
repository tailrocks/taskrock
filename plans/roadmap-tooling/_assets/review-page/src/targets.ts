// What a review is a verdict on. The unit is the issue: every Initiative, Epic and Task has its own mark, tied to the hash of
// everything the owner is asked to approve about it. A part (wave or step) and a task group (one epic inside one part) hold
// no mark: their state is derived from the marks of the issues in them (src/groups.ts). The owner may still ask a question
// or a change about a part or a task group; that "ask" has a name (`partId`, `groupId`) and no hash.
import type { Proposal, ProposalStepT, RawIssueT } from "./schema";

export const issueId = (i: Pick<RawIssueT, "plan" | "key">): string => `${i.plan}/${i.key}`;
/** A task group: one epic's tasks inside one part. An epic that spans several parts has one group in each. */
export const groupId = (part: string, epic: string): string => `group/${part}/${epic}`;

/** Marks of an older format named a part or a task group like these; a store file may still hold them (server/store.ts sets them aside). */
const OLD_TARGETS = ["slice", "wave"];
export const isOldTarget = (id: string): boolean => OLD_TARGETS.some((p) => id.startsWith(`${p}/`));

/** The tasks of an epic inside one part: the proposal's list, else every child of the epic. */
export const groupTaskIds = (e: ProposalStepT["epics"][number], childrenOf: (id: string) => readonly string[]): readonly string[] => e.taskIds ?? childrenOf(e.id);

interface PlanLinks {
  readonly childrenOf: (id: string) => readonly string[];
  readonly parentOf: (id: string) => string | null;
}
/** Which part holds each issue: issue id to the part's `phase`. */
export type PartOwners = ReadonlyMap<string, string>;

/**
 * Every issue belongs to exactly one part, so the parts' counts add up to the plan's and approving one part never moves another's.
 * A task belongs to the part that lists it. An epic or an Initiative belongs to the first part (in plan order) where one of its
 * tasks sits, and is listed there once. An epic with no task in any part, and an owner task, go to the part that names them.
 */
export function partOwners(steps: readonly ProposalStepT[], plan: PlanLinks): PartOwners {
  const owner = new Map<string, string>();
  const claim = (id: string, phase: string): void => {
    for (let cur: string | null = id; cur !== null && !owner.has(cur); cur = plan.parentOf(cur)) owner.set(cur, phase);
  };
  const ordered = [...steps].sort((a, b) => a.n - b.n);
  for (const s of ordered) for (const e of s.epics) for (const t of groupTaskIds(e, plan.childrenOf)) claim(t, s.phase);
  for (const s of ordered) {
    for (const e of s.epics) claim(e.id, s.phase);
    for (const o of s.ownerTasks) claim(o.id, s.phase);
  }
  return owner;
}

/** Every issue a part holds, from `partOwners`. Approving the part approves exactly these, so approving all parts leaves no issue unmarked. */
export function partIssueIds(step: ProposalStepT, owners: PartOwners): readonly string[] {
  return [...owners].filter(([, phase]) => phase === step.phase).map(([id]) => id);
}

/** The issues of one task group: its tasks in this part, and the epic itself only in the part that holds the epic. */
export function groupIssueIds(e: ProposalStepT["epics"][number], phase: string, owners: PartOwners, childrenOf: (id: string) => readonly string[]): readonly string[] {
  return [...(owners.get(e.id) === phase ? [e.id] : []), ...groupTaskIds(e, childrenOf)];
}

/** The ids the owner may ask about: each part, and each task group. Names only, no hash. */
export function groupIds(proposal: Proposal): ReadonlySet<string> {
  const out = new Set<string>();
  for (const s of proposal.steps) {
    out.add(s.reviewId);
    for (const e of s.epics) out.add(groupId(s.phase, e.id));
  }
  return out;
}

/** Child and parent lookups over a plan file's issues, for `partIssueIds` on the server. */
export function planLinks(issues: readonly RawIssueT[]): { readonly childrenOf: (id: string) => readonly string[]; readonly parentOf: (id: string) => string | null } {
  const children = new Map<string, string[]>();
  const parent = new Map<string, string | null>();
  for (const i of issues) {
    const p = i.parent ? `${i.plan}/${i.parent}` : null;
    parent.set(issueId(i), p);
    if (p) children.set(p, [...(children.get(p) ?? []), issueId(i)]);
  }
  return { childrenOf: (id) => children.get(id) ?? [], parentOf: (id) => parent.get(id) ?? null };
}
