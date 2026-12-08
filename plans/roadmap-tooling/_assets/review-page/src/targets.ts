// What can be reviewed, and what each review is a verdict on. The server hashes this text to tell when a mark is out
// of date; the client builds the same ids from `sliceId` and the proposal. No DOM here: both sides import it.
//
// The review model:
//  - a part (wave or step) is reviewed under its proposal `reviewId`;
//  - a task group is one epic's tasks inside one part, reviewed under `slice/<part>/<epic>`. An epic that spans several
//    parts has one task group in each, reviewed on its own, so approving one part never marks work in another part;
//  - a task, and any issue on its issue page, is reviewed under its own id.
import type { Content, Proposal, RawIssueT } from "./schema";

export const sliceId = (part: string, epic: string): string => `slice/${part}/${epic}`;
export const issueId = (i: Pick<RawIssueT, "plan" | "key">): string => `${i.plan}/${i.key}`;

/** The tasks of an epic that sit in one part: the proposal's list, else every child of the epic. */
export function sliceTasks(e: Proposal["steps"][number]["epics"][number], childrenOf: (id: string) => readonly string[]): readonly string[] {
  return e.taskIds ?? childrenOf(e.id);
}

/** Every review target with the text its verdict is about, as one canonical string. */
export function reviewTargets(issues: readonly RawIssueT[], proposal: Proposal, content: Content): Map<string, string> {
  const byId = new Map(issues.map((i) => [issueId(i), i]));
  const children = new Map<string, string[]>();
  for (const i of issues) if (i.parent) children.set(`${i.plan}/${i.parent}`, [...(children.get(`${i.plan}/${i.parent}`) ?? []), issueId(i)]);
  const issueText = (i: RawIssueT): unknown[] => [i.title, i.sections.map((s) => [s.heading, s.body]), i.blocked_by, i.cross_blocked_by, i.parent];
  const out = new Map<string, string>();
  for (const i of issues) out.set(issueId(i), JSON.stringify(issueText(i)));
  for (const step of proposal.steps) {
    const tasks: string[] = [];
    for (const e of step.epics) {
      const ids = sliceTasks(e, (id) => children.get(id) ?? []);
      tasks.push(...ids);
      const own = ids.flatMap((id) => {
        const t = byId.get(id);
        return t ? [[id, issueText(t)]] : [];
      });
      out.set(sliceId(step.phase, e.id), JSON.stringify([step.phase, e.id, e.title, content.epicLabels[e.id] ?? null, e.line, own]));
    }
    // A part is reviewed on what its page shows: its words and which work it holds, not every task's full text.
    if (!byId.has(step.reviewId)) {
      out.set(step.reviewId, JSON.stringify([step.name, step.short, step.delivers, step.gets, content.waves[step.phase] ?? null, content.story?.parts[step.phase] ?? null, step.epics.map((e) => e.id), tasks]));
    }
  }
  return out;
}
