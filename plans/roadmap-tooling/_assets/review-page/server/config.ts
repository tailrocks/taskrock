// The plans this site shows, from a config file (default: taskrock-review.json next to server.ts).
// Paths in the file are relative to the file itself. The first plan is the default.
import { realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import * as z from "zod/mini";

const DatasetEntry = z.object({
  id: z.string().check(z.regex(/^[a-z0-9-]+$/)),
  name: z.string().check(z.minLength(1)),
  /** The issue file. */
  review: z.string().check(z.minLength(1)),
  /** The generated overview (bun scripts/gen-proposal.ts). */
  proposal: z.string().check(z.minLength(1)),
  /** The plan's own words (content/<plan>.json); a plan without one gets words built from its proposal. */
  content: z.optional(z.string()),
  /** The file that stores the owner's marks for this plan. */
  reviews: z.string().check(z.minLength(1)),
  /** Optional: the capacity-based schedule (schedule.json). Without it, the plan chart shows steps only. */
  schedule: z.optional(z.string()),
  /** Optional sources gen-proposal reads. */
  waves: z.optional(z.string()),
  plan: z.optional(z.string()),
  /** Optional: `taskrock check --json` output for this plan. The plan-health strip shows it when present. */
  check: z.optional(z.string()),
  /** Optional: the result file `taskrock apply` writes. The review page shows its progress and the key-to-issue map when present. */
  applied: z.optional(z.string()),
});
const ConfigFile = z.object({ datasets: z.array(DatasetEntry).check(z.minLength(1)) });

export interface Dataset {
  readonly id: string;
  readonly name: string;
  readonly review: string;
  readonly proposal: string;
  readonly content: string | null;
  readonly reviews: string;
  readonly schedule: string | null;
  readonly waves: string | null;
  readonly plan: string | null;
  readonly check: string | null;
  readonly applied: string | null;
}
export interface Config {
  readonly file: string;
  readonly datasets: readonly [Dataset, ...Dataset[]];
}

/** The file a path names, with symbolic links followed when it exists, so two spellings of one file compare equal. */
const real = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

/** A store is rewritten on start and on every mark: it must be a file of its own, never a plan input or another plan's store. */
function refuseSharedStores(config: string, datasets: readonly Dataset[]): void {
  const owner = new Map<string, string>([[real(config), "the config file"]]);
  for (const d of datasets) {
    for (const [what, p] of [["review", d.review], ["proposal", d.proposal], ["content", d.content], ["schedule", d.schedule], ["waves", d.waves], ["plan", d.plan], ["check", d.check], ["applied", d.applied]] as const) if (p) owner.set(real(p), `the ${what} file of ${d.id}`);
  }
  const stores = new Map<string, string>();
  for (const d of datasets) {
    const r = real(d.reviews);
    const input = owner.get(r);
    if (input) throw new Error(`${config}: the "reviews" file of ${d.id} (${d.reviews}) is ${input}. A reviews file must be its own file, or the plan would be overwritten.`);
    const other = stores.get(r);
    if (other) throw new Error(`${config}: ${d.id} and ${other} use the same "reviews" file (${d.reviews}). Each plan needs its own.`);
    stores.set(r, d.id);
  }
}

export const DEFAULT_CONFIG = join(import.meta.dir, "..", "taskrock-review.json");

export async function loadConfig(file: string = DEFAULT_CONFIG): Promise<Config> {
  const path = resolve(file);
  const raw = ConfigFile.parse(await Bun.file(path).json());
  const at = (p: string): string => (isAbsolute(p) ? p : join(dirname(path), p));
  const ids = new Set<string>();
  const datasets = raw.datasets.map((d): Dataset => {
    if (ids.has(d.id)) throw new Error(`${path}: plan id ${d.id} is listed twice`);
    ids.add(d.id);
    return { id: d.id, name: d.name, review: at(d.review), proposal: at(d.proposal), content: d.content ? at(d.content) : null, reviews: at(d.reviews), schedule: d.schedule ? at(d.schedule) : null, waves: d.waves ? at(d.waves) : null, plan: d.plan ? at(d.plan) : null, check: d.check ? at(d.check) : null, applied: d.applied ? at(d.applied) : null };
  });
  refuseSharedStores(path, datasets);
  const [first, ...rest] = datasets;
  if (!first) throw new Error(`${path}: no plans`);
  return { file: path, datasets: [first, ...rest] };
}
