// The plans this site can show. The first entry is the default.
// `review` is the issue file; `proposal` is the generated overview (bun scripts/gen-proposal.ts).
// `waves` and `plan` are the optional sources gen-proposal reads: waves.json and plan.md.
// `reviews` is the file that stores the owner's marks for this plan.
// Set DATASETS_FILE to a JSON file with the same shape to replace the list (used by tests).
import { join } from "node:path";
import { z } from "zod";

const Dataset = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  review: z.string().min(1),
  proposal: z.string().min(1),
  reviews: z.string().min(1),
  waves: z.string().optional(),
  plan: z.string().optional(),
});
export type Dataset = z.infer<typeof Dataset>;

const root = import.meta.dir;
const vitalik = "/private/tmp/claude-501/-Users-donbeave-Projects-ChainArgos/8019bf17-5d24-43ad-b27c-a2f27a6d85c7/scratchpad/vitalik";

const BUILT_IN: readonly Dataset[] = [
  { id: "chainargos", name: "ChainArgos roadmap", review: "review.next.json", proposal: "proposal.json", reviews: "reviews.json", waves: join(vitalik, "waves.json"), plan: join(vitalik, "plan.md") },
];

const override = process.env["DATASETS_FILE"];
export const DATASETS: readonly Dataset[] = override ? z.array(Dataset).min(1).parse(await Bun.file(override).json()) : BUILT_IN;
export const DEFAULT_DATASET: Dataset = DATASETS[0] ?? (() => { throw new Error("no datasets"); })();
export const datasetPath = (file: string): string => (file.startsWith("/") ? file : join(root, file));
