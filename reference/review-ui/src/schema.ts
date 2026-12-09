// Every shape that crosses a boundary (data files, the HTTP API, the review store), parsed with zod/mini.
// The server and the client import the same schemas, so a body the client sends is the body the server checks.
import * as z from "zod/mini";
import { isIconName, type IconName } from "./icons";

export const KINDS = ["Initiative", "Epic", "Task", "Bug"] as const;
export type Kind = (typeof KINDS)[number];
/** A task and a bug are the leaves of a plan: both are built, blocked, counted and reviewed as one unit of work. */
export const isLeafKind = (k: Kind): boolean => k === "Task" || k === "Bug";

const Section = z.object({ heading: z.string(), body: z.string() });
export type SectionT = z.infer<typeof Section>;
const IssueFields = {
  key: z.string(),
  plan: z.string(),
  type: z.enum(KINDS),
  title: z.string(),
  parent: z.nullable(z.string()),
  blocked_by: z.array(z.string()),
  cross_blocked_by: z.array(z.string()),
  repo: z.string().check(z.regex(/^[^/\s]+\/[^/\s]+$/)),
  milestone: z.string(),
  agent: z.nullable(z.string()),
  model: z.nullable(z.string()),
  effort: z.nullable(z.string()),
  review_agent: z.nullable(z.string()),
  review_model: z.nullable(z.string()),
  review_effort: z.nullable(z.string()),
  /** On an epic that stands for tasks not yet written ("Plan X in detail"): how many it will expand to. Absent elsewhere; never part of the hash. */
  estimate_tasks: z.optional(z.nullable(z.int())),
};
/** An issue as the plan's review file holds it. */
const RawIssue = z.object({ ...IssueFields, /** The draft file of the issue, relative to the draft folder; the hash orders the document by it. Without it the issue is `<plan>/<key>.md`. */ file: z.optional(z.string()), sections: z.array(Section) });
/** The converter's own report: the counts it wrote beside the issues. Optional: a file without it simply has no report. */
const ConverterCounts = z.looseObject({ issues: z.int(), by_type: z.optional(z.record(z.string(), z.int())), owner_tasks: z.optional(z.int()), blocked_by_links: z.optional(z.int()), cross_plan_links: z.optional(z.int()) });
export const ReviewFile = z.object({ issues: z.array(RawIssue), counts: z.optional(ConverterCounts) });
export type ReviewFileT = z.infer<typeof ReviewFile>;
export type RawIssueT = z.infer<typeof RawIssue>;
/** An issue as the browser gets it at boot: no sections (they load per issue), plus what pages need from them. */
const SlimIssue = z.object({ ...IssueFields, stage2: z.boolean(), hash: z.string() });
export type SlimIssueT = z.infer<typeof SlimIssue>;
export const SectionList = z.array(Section);
/** GET /data/summaries.json: the first paragraph of each task's Outcome, loaded after the first paint (it is a third of the boot data and no first screen needs it). */
export const Summaries = z.record(z.string(), z.string());

// ---- review marks
export const STATUSES = ["approved", "change", "question"] as const;
export type ReviewStatus = (typeof STATUSES)[number];
export const isStatus = (v: unknown): v is ReviewStatus => STATUSES.some((s) => s === v);
/** What an owner may ask about a part or a task group: a change or a question. Approving is only ever a mark on an issue. */
export const ASK_STATUSES = ["change", "question"] as const;
export type AskStatus = (typeof ASK_STATUSES)[number];
export const isAskStatus = (v: unknown): v is AskStatus => ASK_STATUSES.some((s) => s === v);
/** A change or a question with no words is nothing to act on, so it is never saved or sent. */
export const NEEDS_WORDS = "a change request or a question needs words";
/**
 * True when `s` holds nothing a person can read: only spaces, control characters, format characters (zero-width, joiners, marks that
 * only direct text) and the blank fillers U+2800, U+3164 and U+FFFC. One test for the page and the server, so what the page lets through
 * is what the server stores.
 */
export const isBlank = (s: string): boolean => s.replace(/[\p{Cf}\p{Zs}\p{Cc}\u2800\u3164\uFFFC]/gu, "") === "";
/** The longest comment, in characters; the server refuses more and the page stops typing at it. */
export const MAX_COMMENT = 10_000;
const Comment = z.string().check(z.maxLength(MAX_COMMENT));
/** The reason a request body's comment is refused when it holds a NUL or an unpaired surrogate: text that cannot travel through a file, a terminal or a hand-off. */
export const CLEAN_TEXT = "a comment holds no NUL character and no unpaired surrogate";
/** A comment as a request may carry it: stored comments are read as they are, but new words are clean text. */
const Words = z.string().check(z.maxLength(MAX_COMMENT), z.refine((c) => !c.includes("\0") && c.isWellFormed(), CLEAN_TEXT));
/** An agent's answer under a question, as the server reads it from `.review/replies.json`. `stale` says it answers an earlier wording of the question. */
const Reply = z.object({ text: z.string().check(z.minLength(1), z.maxLength(MAX_COMMENT)), by: z.string().check(z.maxLength(80)), at: z.number().check(z.gte(0)), stale: z._default(z.boolean(), false) });
export type ReplyT = z.infer<typeof Reply>;
/**
 * A mark as the store file holds it. A mark from before content hashes existed has none, so it never matches.
 * The issue as the owner read it when the mark was made (what "What changed since you approved" compares with) is kept once per content
 * hash in a file beside the store (`<store>.seen/`), so a mark stays a few hundred bytes; `hasSeen` says it exists. `seenText` is the older
 * place for it (inside the mark): it is read, and moved to the side file on the next write.
 */
export const StoredMark = z.object({
  status: z.enum(STATUSES),
  comment: Comment,
  updatedAt: z.number().check(z.gte(0)),
  contentHash: z._default(z.string(), ""),
  seenText: z._default(z.string(), ""),
  hasSeen: z._default(z.boolean(), false),
});
export type StoredMarkT = z.infer<typeof StoredMark>;
/** An ask as the store file holds it: about a part or task group, with no content hash. */
export const StoredAsk = z.object({ status: z.enum(ASK_STATUSES), comment: Comment, updatedAt: z.number().check(z.gte(0)) });
export type StoredAskT = z.infer<typeof StoredAsk>;
/** An ask as the server reports it: the stored ask, and the agent's answer when `.review/replies.json` holds one. */
export const Ask = z.object({ ...StoredAsk.shape, reply: z._default(z.nullable(Reply), null) });
export type AskT = z.infer<typeof Ask>;
/** A mark as the server reports it: `outdated` says the issue changed since the mark was made; `orphan` says the issue left the plan. */
export const Review = z.object({ status: z.enum(STATUSES), comment: z.string(), updatedAt: z.number(), contentHash: z.string(), outdated: z.boolean(), orphan: z._default(z.boolean(), false), reply: z._default(z.nullable(Reply), null), hasSeen: z._default(z.boolean(), false) });
export type ReviewT = z.infer<typeof Review>;
/** GET /api/changes/<id>: the issue as the owner read it when the mark was made (null when the mark did not keep it), and as it is now. */
export const Changes = z.object({ seen: z.nullable(z.string()), now: z.string() });
export type ChangesT = z.infer<typeof Changes>;
/** GET /api/reviews. `ignoredReplies` counts entries of the replies file that are not answers. */
export const ReviewsReply = z.object({ marks: z.record(z.string(), Review), asks: z.record(z.string(), Ask), ignoredReplies: z._default(z.number(), 0) });
/**
 * PUT /api/reviews/<id>. `seen` is the issue hash the page showed (the server refuses a verdict on text the owner did not
 * read) and `base` the `updatedAt` of the mark the page last saw, null for none (the server refuses a write over a newer one).
 * No other field is accepted: the server stamps the time and the hash itself.
 */
export const MarkBody = z.strictObject({ status: z.enum(STATUSES), comment: Words, seen: z.string().check(z.minLength(1), z.maxLength(100)), base: z.nullable(z.number()) }).check(z.refine((b) => b.status === "approved" || !isBlank(b.comment), NEEDS_WORDS));
/** PUT /api/asks/<groupId>. `base` is the `updatedAt` of the ask the page last saw, null for none: the server refuses a write over a newer one. */
export const AskBody = z.strictObject({ status: z.enum(ASK_STATUSES), comment: Words, base: z.nullable(z.number()) }).check(z.refine((b) => !isBlank(b.comment), NEEDS_WORDS));
const MAX_BULK_IDS = 5000;
/**
 * POST /api/reviews. `approve` approves many issues the page showed at these hashes (`seen`), each over the mark the page last saw (`base`: its
 * `updatedAt`, null for none); the server refuses the whole request when any base is not the stored mark's time. An issue that holds an open
 * change request or question, or an approval that went out of date, is left alone and named in `skipped`: only `overwrite: true`, on a request
 * for exactly one issue (the owner pressing that issue's own Approve), replaces it. `restore` undoes one `approve` by its token.
 */
export const BulkBody = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("approve"), opId: z.string().check(z.minLength(8), z.maxLength(100)), overwrite: z.optional(z.boolean()), /** The part or task group these issues are, when the request approves one: while it holds a change request or a question the server approves nothing through it. */ group: z.optional(z.string().check(z.maxLength(200))), seen: z.record(z.string(), z.string().check(z.minLength(1), z.maxLength(100))).check(z.refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= MAX_BULK_IDS, "1 to 5000 ids")), base: z.record(z.string(), z.nullable(z.number())) }).check(z.refine((b) => Object.keys(b.seen).every((id) => id in b.base) && (b.overwrite !== true || Object.keys(b.seen).length === 1), "base for every id; overwrite only for one issue")),
  z.strictObject({ op: z.literal("restore"), undo: z.string().check(z.maxLength(200)) }),
]);
/** Why a bulk approve left an issue alone: it holds an open change request or question, or its approval is out of date. */
export const SKIPPED = ["change", "question", "stale"] as const;
export const BulkResult = z.object({ marks: z.record(z.string(), Review), skipped: z._default(z.record(z.string(), z.enum(SKIPPED)), {}), previous: z.record(z.string(), z.nullable(z.object({ status: z.enum(STATUSES), outdated: z.boolean() }))), unchanged: z._default(z.number(), 0), undo: z.string() });
/** `skipped`: marks written after the bulk, which Undo leaves as they are. */
export const RestoreResult = z.object({ marks: z.record(z.string(), z.nullable(Review)), skipped: z.array(z.string()) });
export const DatasetList = z.array(z.object({ id: z.string(), name: z.string() }));
export type DatasetInfo = z.infer<typeof DatasetList>[number];
export const ApiError = z.object({ error: z.string() });
/** What the page keeps in session storage for words the server does not hold (a failed save): enough to put them back as an unsaved entry. */
export const Unsaved = z.array(z.object({ kind: z.enum(["mark", "ask"]), id: z.string(), status: z.enum(STATUSES), comment: Comment, seen: z.string() }));
/** 409: the page worked from an old copy. `current` is what the server holds now; `changed` lists ids of a bulk whose hash moved. */
export const Conflict = z.object({ error: z.string(), current: z.optional(z.object({ hash: z.string(), mark: z.nullable(Review), ask: z.optional(z.nullable(Ask)) })), changed: z.optional(z.array(z.string())), reason: z.optional(z.enum(["text", "marks"])) });

// ---- proposal.json: the plan overview, the plan overview
const Int = z.int();
const StepLink = z.object({ step: Int, links: Int });
const NamedText = z.object({ name: z.string(), text: z.string() });
const ProposalEpic = z.object({ id: z.string(), title: z.string(), line: z.string(), group: z.string(), tasks: Int, all: Int, owner: Int, taskIds: z.optional(z.array(z.string())) });
const ProposalStep = z.object({
  n: Int,
  label: z.string(),
  phase: z.string(),
  name: z.string(),
  short: z.string(),
  plans: z.array(z.string()),
  reviewId: z.string(),
  delivers: z.string(),
  gets: z.string(),
  critical: z.array(z.string()),
  contents: z.string(),
  releases: z.array(z.object({ label: z.string(), title: z.string(), tasks: Int, text: z.string(), taskIds: z._default(z.array(z.string()), []), ownerIds: z._default(z.array(z.string()), []) })),
  why: z.string(),
  waits: z.string(),
  decisions: z.array(z.object({ text: z.string(), od: z.array(Int) })),
  counts: z.object({ epics: Int, tasks: Int, owner: Int }),
  waitsOn: z.array(StepLink),
  laterWaits: z.array(StepLink),
  unblocks: z.array(StepLink),
  epics: z.array(ProposalEpic),
  ownerTasks: z.array(z.object({ id: z.string(), note: z.string(), decided: z.boolean() })),
});
export const ProposalFile = z.object({
  mode: z.enum(["steps", "waves"]),
  intro: z.object({ paragraph: z.string(), /** For a plan introduced in its Initiative's words: the first sentences of its Why. Absent for a plan with written words. */ problem: z.optional(z.array(z.string())), products: z.array(NamedText), foundation: z.array(NamedText), rules: z.array(NamedText), decisionCount: Int }),
  phases: z.array(z.object({ id: z.string(), label: z.string(), hue: Int })),
  steps: z.array(ProposalStep),
  notes: z.array(z.string()),
  cuts: z.array(z.object({ id: z.string(), title: z.string(), action: z.string(), into: z.string(), reason: z.string() })),
  relaxed: z.object({ key: z.string(), groups: z.array(z.object({ reason: z.string(), pairs: z.array(z.object({ from: z.string(), to: z.string() })) })) }),
  risks: z.array(z.object({ step: Int, text: z.string(), source: z.string() })),
  totals: z.object({ steps: Int, epics: Int, tasks: Int, owner: Int, decisions: Int }),
});
export type Proposal = z.infer<typeof ProposalFile>;
export type ProposalStepT = Proposal["steps"][number];

// ---- content/<plan>.json: the plan's own words. Nothing plan-specific is compiled into the app.
const Icon = z.custom<IconName>(isIconName, "unknown icon name");
const YearKinds = ["now", "fits", "stretch", "later"] as const;
export type YearKind = (typeof YearKinds)[number];
const YearEnd = z.object({ kind: z.enum(YearKinds), text: z.string() });
export type YearEnd = z.infer<typeof YearEnd>;
const PartStory = z.object({
  /** The outcome as a headline. */
  title: z.string(),
  /** A short name for lists and chart sections. */
  name: z.string(),
  line: z.string(),
  today: z.array(z.string()),
  after: z.array(z.string()),
  /** Releases in order, when the part ships in steps. */
  ships: z.array(z.string()),
  why: z.string(),
  /** What the owner gives for this part, in plain words; "" when nothing. */
  fromYou: z.string(),
  year: z.nullable(YearEnd),
  /** Parts this one is only allowed to start after (an owner rule); the plan chart explains early preparation from it. */
  waitsFor: z._default(z.array(z.string()), []),
});
export type PartStory = z.infer<typeof PartStory>;
/** A claim that the owner decided something (`You accepted this risk`) is allowed only with the record of it: when, and where it is written. */
const RecordedDecision = z.object({ when: z.string(), ref: z.string() });
const Risk = z.object({ risk: z.string(), action: z.string(), part: z.string(), decision: z.optional(RecordedDecision) });
export type Risk = z.infer<typeof Risk>;
const Story = z.object({
  proposal: z.string(),
  status: z.string(),
  problem: z.array(z.string()),
  parts: z.record(z.string(), PartStory),
  orderNote: z.string(),
  firstAsks: z.array(z.object({ title: z.string(), text: z.string(), ids: z.array(z.string()) })),
  risks: z.array(Risk),
  /** Plain area names by plan, for the Simple chart. */
  areas: z.record(z.string(), z.string()),
});
export type WrittenStory = z.infer<typeof Story>;
const WaveText = z.object({ label: z.string(), goal: z.string(), icon: Icon, gets: z.string() });
export type WaveText = z.infer<typeof WaveText>;
export const ContentFile = z.object({
  waves: z._default(z.record(z.string(), WaveText), {}),
  releases: z._default(z.record(z.string(), z.object({ label: z.string(), goal: z.string() })), {}),
  products: z._default(z.record(z.string(), z.object({ name: z.string(), icon: Icon })), {}),
  epicLabels: z._default(z.record(z.string(), z.string()), {}),
  ownerLabels: z._default(z.record(z.string(), z.string()), {}),
  story: z._default(z.nullable(Story), null),
});
export type Content = z.infer<typeof ContentFile>;

// ---- schedule.json: a capacity-based estimate of dates, computed outside this app. Optional per plan.
// The scheduler writes the estimate at two paces and neither is "the" answer (owner decision D2): `paces.agent` (how fast coding
// agents build) and `paces.accepted` (0.5 day per M task per lane). The page keeps both, with equal weight, wherever a date or a
// 31 December count appears. A file with no `paces` (an older scheduler) is read as one pace.
const Day = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}/));
const FilePaceTasks = z.record(z.string(), z.looseObject({ start: Day, end: Day, p90end: Day, estimated: z.optional(z.boolean()) }));
const FileMilestone = z.looseObject({ wave: z.string(), release: z.optional(z.nullable(z.string())), p50: Day, p90: Day, tasks: z.optional(z.number()), doneBy1231P50: z.optional(z.number()) });
const FileDoneBy = z.looseObject({ p10: z.optional(z.number()), p50: z.number(), p90: z.optional(z.number()), of: z.number(), /** How many of `of` are estimated tasks (R5-D5). */ ofEstimated: z.optional(z.number()) });
const FilePace = z.looseObject({
  label: z.optional(z.string()),
  tasks: z.optional(FilePaceTasks),
  milestones: z.optional(z.array(FileMilestone)),
  doneBy1231: z.optional(FileDoneBy),
  /** Each part's share of its tasks done by 31 December in a typical run (0 to 1). */
  byWaveDone: z.optional(z.record(z.string(), z.number())),
  finishAll: z.optional(z.looseObject({ p50: Day, p90: Day })),
  mLaneDays: z.optional(z.number()),
  startPredecessors: z.optional(z.looseObject({ applyStartsP50: z.optional(Day) })),
});
/** The file as the scheduler writes it. Accounts may carry private details; only labels ever leave the server. */
export const ScheduleFile = z.object({
  /** When the scheduler ran (ISO). The calendar starts here, not at the viewer's clock. */
  generated: z.optional(z.string()),
  assumptions: z.optional(z.looseObject({ bottleneckModel: z.optional(z.looseObject({ repoLanes: z.optional(z.record(z.string(), z.number())), defaultRepoLanes: z.optional(z.number()) })) })),
  /** Plain sentences about the estimate, one per entry. */
  notes: z._default(z.array(z.string()), []),
  // `lanes` is a count, or the scheduler's object ({ steady, untilReset, maxSessions }). `routed: false` is a what-if account.
  accounts: z._default(z.array(z.looseObject({ label: z.string(), routed: z.optional(z.boolean()), lanes: z.optional(z.union([z.number(), z.looseObject({ steady: z.optional(z.number()) })])) })), []),
  // The older fields: one pace (`legacyFieldsPace`, the agent pace in the current scheduler).
  // A Bug is never scheduled (it comes when it is reported): the scheduler lists it with no dates, and the pages draw no bar for it.
  tasks: z.record(z.string(), z.looseObject({ start: z.nullable(Day), end: z.nullable(Day), p90end: z.nullable(Day), account: z.optional(z.unknown()), wave: z.optional(z.string()), lane: z.optional(z.unknown()), status: z.optional(z.string()), conditional: z.optional(z.boolean()), estimated: z.optional(z.boolean()), physicalWaitDays: z.optional(z.looseObject({ p50: z.number() })), answerBy: z.optional(Day) })),
  milestones: z._default(z.array(FileMilestone), []),
  /** The epics whose tasks are not written yet and are counted from their estimate: how many epics, how many tasks, and the scheduler's sentence about it. */
  estimate: z.optional(z.looseObject({ epics: z.number(), tasks: z.number(), note: z.string() })),
  baseline: z.optional(z.looseObject({ totalLive: z.optional(z.number()), doneBy1231P50: z.optional(z.number()) })),
  legacyFieldsPace: z.optional(z.string()),
  paces: z.optional(z.record(z.string(), FilePace)),
  /** Both paces side by side, as the scheduler words them. Only its note is shown. */
  range: z.optional(z.looseObject({ note: z.optional(z.string()) })),
});
/** The two paces this page has words for, in the order it shows them. Any other pace the file holds is shown under its own label. */
export const PACE_WORDS = {
  agent: { label: "If agents build at full speed", short: "Full speed" },
  accepted: { label: "At the accepted 0.5 day per task", short: "0.5 day per task" },
} as const;
/** One milestone of the plan (a part, or one of its releases) at one pace. */
const PaceMilestone = z.object({ wave: z.string(), release: z.nullable(z.string()), p50: Day, p90: Day, tasks: z.nullable(z.number()), done: z.nullable(z.number()) });
export type PaceMilestoneT = z.infer<typeof PaceMilestone>;
const Pace = z.object({
  id: z.string(),
  label: z.string(),
  short: z.string(),
  /** Each planned task: its start, its typical end and the date 9 in 10 estimates beat, as days. `agent` is false (and only then present) for a task only the owner can do. */
  tasks: z.record(z.string(), z.object({ start: Day, end: Day, p90end: Day, agent: z.optional(z.literal(false)), estimated: z.optional(z.literal(true)) })),
  /** Per part: its tasks that agents build (owner, cut and conditional tasks left out) and the share of them done by 31 December in a typical run. */
  parts: z._default(z.record(z.string(), z.object({ tasks: Int, share: z.number(), /** How many of `tasks` are estimated; absent when none. */ estimated: z.optional(Int) })), {}),
  milestones: z.array(PaceMilestone),
  /** Tasks done by 31 December across the scheduler's runs: typical, and the 10th and 90th percentile. */
  doneByYearEnd: z.nullable(z.object({ p10: z.nullable(z.number()), p50: z.number(), p90: z.nullable(z.number()), of: z.number(), /** How many of `of` are estimated tasks; absent when none. */ ofEstimated: z.optional(z.number()) })),
  finish: z.nullable(z.object({ p50: Day, p90: Day })),
  /** When the typical run starts building (after the owner's review, taskrock and apply). */
  startsAt: z.nullable(Day),
  mLaneDays: z.nullable(z.number()),
});
export type PaceT = z.infer<typeof Pace>;
/** The schedule as the browser gets it: dates, account labels and plain-text notes, nothing else. */
export const PlanSchedule = z.object({
  /** The day the estimate was made (YYYY-MM-DD). */
  generated: Day,
  notes: z.array(z.string()),
  /** What the scheduler says about both paces together (the owner's accepted calibration, what is not measured yet). */
  rangeNote: z.nullable(z.string()),
  /** The epics counted from their estimate rather than from written tasks (absent when none): every count and date that includes them says so. */
  estimate: z.optional(z.object({ epics: z.number(), tasks: z.number(), note: z.string() })),
  accounts: z.array(z.object({ label: z.string(), lanes: z.nullable(z.number()) })),
  /** One or two paces, in the order they are shown. Never one picked as the answer. */
  paces: z.array(Pace).check(z.minLength(1)),
});
export type PlanScheduleT = z.infer<typeof PlanSchedule>;

// ---- the apply result: written by `taskrock apply --result` (schema 1); server/applied.ts reads the file, this is what the page gets.
const ApplyResult = z.object({
  updatedAt: z.string(),
  state: z.enum(["running", "done", "budget", "rate_limit", "failed"]),
  total: z.int(),
  done: z.int(),
  created: z.int(),
  existing: z.int(),
  failed: z.int(),
  failures: z.array(z.object({ key: z.string(), message: z.string(), at: z.string() })),
  resumeAt: z.nullable(z.string()),
  /** Draft key to the GitHub issue made from it. */
  keyToIssue: z.record(z.string(), z.object({ repo: z.string(), number: z.int(), outcome: z.enum(["created", "existing"]) })),
});
export type ApplyResultT = z.infer<typeof ApplyResult>;
/** GET /data/applied.json: what the page may say about the apply result. It is its own resource, so progress never reloads the plan. */
export const AppliedView = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("other") }),
  z.object({ kind: z.literal("unreadable"), done: z.nullable(z.int()), total: z.nullable(z.int()) }),
  z.object({ kind: z.literal("result"), result: ApplyResult }),
]);
export type AppliedViewT = z.infer<typeof AppliedView>;

// ---- plan health: the converter's own report (the counts in the issue file) and check results, where the plan's data has them.
const HEALTH_STATUSES = ["pass", "warn", "fail"] as const;
const HealthCheck = z.object({ id: z.string(), label: z.string(), status: z.enum(HEALTH_STATUSES), detail: z.string() });
export type HealthCheckT = z.infer<typeof HealthCheck>;
const PlanHealth = z.object({
  /** The converter's counts, when the issue file carries them. */
  report: z.nullable(z.object({ issues: z.int(), initiatives: z.int(), epics: z.int(), tasks: z.int(), owner: z.int(), blockers: z.nullable(z.int()), crossPlan: z.nullable(z.int()) })),
  /** `taskrock check --json` findings, when the plan names a check file. */
  checks: z.array(HealthCheck),
  /** What the checks read, by name: "converter report", "check results", "quality checks over the issue text". */
  sources: z.array(z.string()),
  /** Issues per review model family ("sonnet", "opus", "haiku", "other"), over the issues that name a review model; absent when none does. */
  reviewers: z.optional(z.record(z.string(), Int)),
});
export type PlanHealthT = z.infer<typeof PlanHealth>;
/** `taskrock check --json`: the document's own fields are all required, so `{}` or another schema version is not a passing check. */
export const CheckFile = z.looseObject({
  schema: z.literal(1),
  ok: z.boolean(),
  /** False when the check could not look at the whole draft. */
  complete: z.boolean(),
  /** The plan the check was made of; `digest` is null for an invalid draft. */
  plan: z.nullable(z.looseObject({ digest: z.nullable(z.string()) })),
  findings: z.array(z.looseObject({ severity: z.enum(["error", "warning"]), rule: z.string(), message: z.string() })),
});
export type CheckFileT = z.infer<typeof CheckFile>;

/** GET /data/plan.json: everything the pages need at boot, in one response. */
export const PlanPayload = z.object({ /** The plan digest the apply run prints (`sha256:` and 64 hex): what an approval here is a verdict on, as a whole. */ digest: z.nullable(z.string()), issues: z.array(SlimIssue), proposal: ProposalFile, content: ContentFile, schedule: z.nullable(PlanSchedule), health: PlanHealth, generated: z.string(), unassigned: z.array(z.string()) });
export type PlanPayloadT = z.infer<typeof PlanPayload>;
