import type { ScheduleFacts } from "./facts";
import type { Raw } from "./html";
import type { Model } from "./model";

import type { ReviewStore } from "./reviews";
import type { Route } from "./router";
import type { AppliedViewT, Content, DatasetInfo, PlanHealthT, PlanScheduleT, Proposal } from "./schema";

export interface Ctx {
  readonly model: Model;
  readonly reviews: ReviewStore;
  readonly proposal: Proposal;
  /** The plan's own words: wave names, products, the story. */
  readonly content: Content;
  readonly dataset: DatasetInfo;
  /** When the plan's issue file was written (ISO). */
  readonly generated: string;
  /** Issues no part holds: they cannot be approved through a part, so the plan is not ready while there are any. */
  readonly unassigned: readonly string[];
  /** The capacity-based date estimate, when the plan has one. */
  readonly schedule: PlanScheduleT | null;
  /** The headline numbers of the schedule, computed once (src/facts.ts); null without a schedule. */
  readonly facts: ScheduleFacts | null;
  /** What the page may say about the apply result: nothing yet, a result, one that cannot be read, or one about another version of the plan. It changes while the page is open, without the plan being loaded again. */
  applied: AppliedViewT;
  /** What the converter's report and the check results say about the plan; empty when the data has none. */
  readonly health: PlanHealthT;
  /** The plan digest the apply run prints (`sha256:` and 64 hex); null or absent when there is none to show. */
  readonly digest?: string | null;

}

export interface View {
  readonly title: string;
  readonly body: Raw;
  /** Called once the body is in the DOM. */
  readonly after?: (root: HTMLElement) => void;
  /** Called before the next view is drawn: release what the view holds outside its markup (the map's React root). */
  readonly dispose?: () => void;
  /** Called when a review mark changed; return true when the view needs a full re-render. */
  readonly onReview?: (id: string | null) => boolean;
  /** A key the view handles itself; return true when handled. */
  readonly onKey?: (e: KeyboardEvent) => boolean;
  /** The next route changes only what this view can patch in place (a selection): patch it and return true. */
  readonly update?: (next: Route) => boolean;
  /** True when the next route only changes a selection of this view, so it re-renders in place. */
  readonly keep?: (next: Route) => boolean;
}
