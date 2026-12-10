// Words the app itself uses. The plan's own words (wave names, products, the story) live in content/<plan>.json.

/** Waves beyond W6, or a plan in steps, reuse the seven hues in turn (`--w0` to `--w6` in app.css). */
const HUES = 7;
export const hueOf = (n: number): number => ((n % HUES) + HUES) % HUES;

/**
 * What one step of a plan is called. A plan with a waves file has parts (W0, W1, ...); any other plan has one step per milestone. The owner's word is "part" in Simple and Advanced alike.
 * Every page reads the noun from here, so the words follow the data.
 */
export interface StepWords {
  readonly noun: "part" | "milestone";
  readonly Noun: "Part" | "Milestone";
  /** The order the steps are in, for prose: "in priority order" or "in order". */
  readonly ordered: string;
}
const WAVE_WORDS: StepWords = { noun: "part", Noun: "Part", ordered: "in priority order" };
const MILESTONE_WORDS: StepWords = { noun: "milestone", Noun: "Milestone", ordered: "in order" };
export const stepWords = (mode: "steps" | "waves"): StepWords => (mode === "waves" ? WAVE_WORDS : MILESTONE_WORDS);

/** One pace of the schedule, as the glossary needs it: its own label and how long it holds a builder for a medium task. */
export interface PaceTerm {
  readonly id: string;
  readonly label: string;
  readonly mLaneDays: number | null;
}
/** What the glossary takes from the plan: the schedule's paces (null without a schedule) and a few names of its own for examples. */
export interface GlossaryData {
  readonly paces: readonly PaceTerm[] | null;
  /** Names of the plan's first parts and areas; the glossary gives them as examples, and gives none when there are none. */
  readonly parts: readonly string[];
  readonly areas: readonly string[];
}
type Term = { readonly term: string; readonly plain: string };
const suchAs = (names: readonly string[]): string => (names.length === 0 ? "" : `, such as ${names.slice(0, 2).join(" or ")}`);
const daysText = (n: number): string => (n === 0.5 ? "half a day" : n === 1 ? "a day" : `${n} days`);

/** The words about the estimate: only for a plan that has a schedule, each pace named as the schedule names it. The same in Simple and Advanced. */
const estimateTerms = (paces: readonly PaceTerm[] | null): readonly Term[] =>
  paces === null || paces.length === 0
    ? []
    : [
        { term: "Estimate", plain: "A forecast, not a promise. It is shown at two paces and neither is measured yet; the first releases show which one the builders follow." },
        ...paces.map((p): Term => ({ term: p.label, plain: p.id === "agent" || p.mLaneDays === null ? "The estimate when coding agents build, review and merge as fast as they typically do." : `The estimate when the typical medium task holds a builder for ${daysText(p.mLaneDays)}, until the real rate is measured.` })),
        { term: "Cut a part", plain: "Leave a part out and see when everything else would finish at each pace, and which tasks disappear with it." },
      ];

/** The glossary. Plain words for every term the map uses, in the order a newcomer meets them. */
export const glossaryOf = (W: StepWords, first: string, last: string, releases: boolean, g: GlossaryData): readonly Term[] => [
  { term: W.Noun, plain: `One stage of the roadmap, ${first} to ${last}, ${W.ordered}. Start at ${first}.` },
  ...(releases ? [{ term: "Release", plain: `A piece of a ${W.noun} that can ship on its own, in order.` }] : []),
  { term: "Task group", plain: `Tasks that belong together, inside one ${W.noun}. GitHub calls it an epic; an epic that spans several ${W.noun}s has one task group in each, reviewed on its own.` },
  { term: "Block, arrow", plain: `On the map, a block is a ${W.noun}, an area or a task group. An arrow from one block to another means the tasks it points at cannot start until the tasks it leaves are done. A dashed block at the side is a neighbour outside the canvas you are on.` },
  { term: "Task", plain: "One piece of work, for one builder or for you." },
  { term: "Area", plain: `The product or part of the system a task group is in${suchAs(g.areas)}.` },
  { term: "Yours", plain: "A task only you can do: a decision, an account, a sign-off." },
  { term: "Needs", plain: "Work that must finish before this can start." },
  { term: "Unlocks", plain: "Work that can start once this is done." },
  { term: "Step", plain: "A round of work. Everything in one step can run at the same time, once the steps it waits for are done. Steps are not dates." },
  { term: "Longest path", plain: "The longest chain of needs, also called the critical path. It sets the least time the work can take." },
  ...estimateTerms(g.paces),
  { term: "Simple, Advanced", plain: "Simple shows the proposal in plain words. Advanced shows the same pages with more detail: the dependency map under each part, its epics and tasks, and the milestones. Counts and names are the same." },
  { term: "Out of date", plain: "You reviewed it, then its text changed. Look again and confirm." },
  { term: "ID", plain: "The plan's own code for a task, such as 01 A2.6. Shown in the card and on hover." },
];

/** The glossary in Simple mode: only the words the Simple pages use. */
export const simpleGlossaryOf = (g: GlossaryData): readonly Term[] => [
  { term: "Part", plain: `One piece of the plan with one outcome${suchAs(g.parts)}. The parts are in your order of priority.` },
  { term: "Map", plain: "The home page. Each block is a part of the plan; an arrow means the work it points at cannot start until the work it leaves is done. Open a block to see what is inside it: its areas, then its task groups, then its tasks. Zooming in on a block opens it, and zooming out goes back up." },
  { term: "Area", plain: `The product or part of the system a group of tasks belongs to${suchAs(g.areas)}.` },
  { term: "Task group", plain: "Tasks that belong together, inside one part. Approve it, or ask about it, on its own." },
  { term: "Step", plain: "A round of work on the Plan chart. Everything in one step can run at the same time, once the steps it waits for are done. Steps are not dates." },
  { term: "Runs in parallel", plain: "Bars that overlap on the Plan chart can be worked on at the same time." },
  { term: "Waits for", plain: "Work that must finish before this can start." },
  { term: "Unlocks", plain: "Work that can start once this is done." },
  { term: "Longest path", plain: "The longest chain of work that must happen one after another. Nothing can finish sooner than it." },
  { term: "Needs you", plain: "A task only you can do: an answer, an account, a key or a sign-off." },
  ...estimateTerms(g.paces),
  { term: "Simple, Advanced", plain: "Simple shows the proposal in plain words. Advanced shows the same pages with more detail: the dependency map under each part, its epics and tasks, and the milestones. Counts and names are the same." },
];

