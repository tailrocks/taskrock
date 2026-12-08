import type { Raw } from "./html";
import type { Model } from "./model";
import type { MatchCtx } from "./query";
import type { ReviewStore } from "./reviews";
import type { Route } from "./router";
import type { Content, DatasetInfo, PlanScheduleT, Proposal } from "./schema";

export interface Ctx {
  readonly model: Model;
  readonly reviews: ReviewStore;
  readonly proposal: Proposal;
  /** The plan's own words: wave names, products, the story. */
  readonly content: Content;
  readonly dataset: DatasetInfo;
  /** The capacity-based date estimate, when the plan has one. */
  readonly schedule: PlanScheduleT | null;
  readonly match: MatchCtx;
}

export interface View {
  readonly title: string;
  readonly body: Raw;
  /** Called once the body is in the DOM. */
  readonly after?: (root: HTMLElement) => void;
  /** Called when a review mark changed; return true when the view needs a full re-render. */
  readonly onReview?: (id: string | null) => boolean;
  /** A key the view handles itself; return true when handled. */
  readonly onKey?: (e: KeyboardEvent) => boolean;
  /** The next route changes only what this view can patch in place (a selection): patch it and return true. */
  readonly update?: (next: Route) => boolean;
  /** True when the next route only changes a selection of this view, so it re-renders in place. */
  readonly keep?: (next: Route) => boolean;
}
