// Words the app itself uses. The plan's own words (wave names, products, the story) live in content/<plan>.json.

/** Waves beyond W6, or a plan in steps, reuse the seven hues in turn (`--w0` to `--w6` in app.css). */
const HUES = 7;
export const hueOf = (n: number): number => ((n % HUES) + HUES) % HUES;

/**
 * What one step of a plan is called. A plan with a waves file has waves; any other plan has one step per milestone.
 * Every page reads the noun from here, so the words follow the data.
 */
export interface StepWords {
  readonly noun: "wave" | "milestone";
  readonly Noun: "Wave" | "Milestone";
  /** The order the steps are in, for prose: "in priority order" or "in order". */
  readonly ordered: string;
}
const WAVE_WORDS: StepWords = { noun: "wave", Noun: "Wave", ordered: "in priority order" };
const MILESTONE_WORDS: StepWords = { noun: "milestone", Noun: "Milestone", ordered: "in order" };
export const stepWords = (mode: "steps" | "waves"): StepWords => (mode === "waves" ? WAVE_WORDS : MILESTONE_WORDS);

/** The glossary. Plain words for every term the map uses, in the order a newcomer meets them. */
export const glossaryOf = (W: StepWords, first: string, last: string, releases: boolean): readonly { readonly term: string; readonly plain: string }[] => [
  { term: W.Noun, plain: `One stage of the roadmap, ${first} to ${last}, ${W.ordered}. Start at ${first}.` },
  ...(releases ? [{ term: "Release", plain: `A piece of a ${W.noun} that can ship on its own, in order.` }] : []),
  { term: "Task group", plain: `Tasks that belong together, inside one ${W.noun}. GitHub calls it an epic; an epic that spans several ${W.noun}s has one task group in each, reviewed on its own.` },
  { term: "Task", plain: "One piece of work, for one builder or for you." },
  { term: "Area", plain: "The product or part of the system a task group is in, such as Atlas or Audit." },
  { term: "Yours", plain: "A task only you can do: a decision, an account, a sign-off." },
  { term: "Needs", plain: "Work that must finish before this can start." },
  { term: "Unlocks", plain: "Work that can start once this is done." },
  { term: "Step", plain: "A round of work. Everything in one step can run at the same time, once the steps it waits for are done. Steps are not dates." },
  { term: "Longest path", plain: "The longest chain of needs, also called the critical path. It sets the least time the work can take." },
  { term: "Simple, Advanced", plain: "Simple shows the proposal in plain words. Advanced adds the map, epics, tasks, repositories and issue pages." },
  { term: "Out of date", plain: "You reviewed it, then its text changed. Look again and confirm." },
  { term: "ID", plain: "The plan's own code for a task, such as 01 A2.6. Shown in the card and on hover." },
];

/** The glossary in Simple mode: only the words the Simple pages use. */
export const SIMPLE_GLOSSARY: readonly { readonly term: string; readonly plain: string }[] = [
  { term: "Part", plain: "One piece of the plan with one outcome, such as Atlas or Forge. The parts are in your order of priority." },
  { term: "Step", plain: "A round of work on the Plan chart. Everything in one step can run at the same time, once the steps it waits for are done. Steps are not dates." },
  { term: "Runs in parallel", plain: "Bars that overlap on the Plan chart can be worked on at the same time." },
  { term: "Waits for", plain: "Work that must finish before this can start." },
  { term: "Unlocks", plain: "Work that can start once this is done." },
  { term: "Longest path", plain: "The longest chain of work that must happen one after another. Nothing can finish sooner than it." },
  { term: "Needs you", plain: "A task only you can do: an answer, an account, a key or a sign-off." },
  { term: "Estimate", plain: "A forecast from today's measured pace, not a promise. It is checked again after the first release." },
  { term: "Simple, Advanced", plain: "Simple shows the proposal in plain words. Advanced adds the map, epics, tasks, repositories and issue pages." },
];

