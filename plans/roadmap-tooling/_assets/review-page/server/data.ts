// One plan's data as the server serves it, rebuilt only when a source file changes:
//  - the boot payload (/data/plan.json): issues without their sections, the proposal and the plan's words, gzipped once;
//  - each issue's sections (/data/sections.json?id=…), loaded when an issue page or drawer opens;
//  - the review targets and their content hashes, which decide when a mark is out of date.
import { stat } from "node:fs/promises";
import { ContentFile, ProposalFile, ReviewFile, ScheduleFile, type Content, type PlanPayloadT, type PlanScheduleT, type RawIssueT, type SectionT } from "../src/schema";
import { issueId, reviewTargets } from "../src/targets";
import type { Dataset } from "./config";

export class DataError extends Error {
  override readonly name = "DataError";
}

export interface Asset {
  readonly body: Uint8Array<ArrayBuffer>;
  readonly gzip: Uint8Array<ArrayBuffer>;
  readonly type: string;
  readonly etag: string;
}

export interface Loaded {
  readonly plan: Asset;
  readonly sections: ReadonlyMap<string, readonly SectionT[]>;
  readonly hashes: ReadonlyMap<string, string>;
}

const sha256 = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");

export function asset(text: string, type: string): Asset {
  const body = new TextEncoder().encode(text);
  return { body, gzip: Bun.gzipSync(body), type, etag: `"${sha256(text).slice(0, 32)}"` };
}

/** The first paragraph of the Outcome, in plain text: what short titles and task cards borrow when a title says little. */
function summaryOf(i: RawIssueT): string {
  const outcome = (i.sections.find((s) => s.heading === "Outcome")?.body ?? "").split(/\n\s*\n/)[0] ?? "";
  const flat = outcome.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  return flat.length > 260 ? flat.slice(0, 260) : flat;
}

async function readJson(path: string, what: string): Promise<unknown> {
  try {
    return await Bun.file(path).json();
  } catch {
    throw new DataError(`The ${what} file of this plan is missing or is not valid JSON.`);
  }
}

/** Check that every id the proposal names exists in the issue file, once, with one clear message. */
function checkProposal(issues: ReadonlyMap<string, RawIssueT>, p: PlanPayloadT["proposal"]): void {
  const missing = new Set<string>();
  for (const s of p.steps) {
    for (const e of s.epics) for (const id of [e.id, ...(e.taskIds ?? [])]) if (!issues.has(id)) missing.add(id);
    for (const o of s.ownerTasks) if (!issues.has(o.id)) missing.add(o.id);
  }
  if (missing.size > 0) throw new DataError(`The proposal names ${missing.size} issues that are not in the issue file (first: ${[...missing][0]}). Run: bun scripts/gen-proposal.ts`);
}

/** No e-mail address ever reaches the page: accounts are named by their labels, and text that holds an "@" is dropped. */
const safe = (v: unknown): string | null => (typeof v === "string" && !v.includes("@") ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null);

/** The schedule, reduced to what pages show. A missing or malformed file means no dates: the chart shows steps. */
async function loadSchedule(path: string): Promise<PlanScheduleT | null> {
  const f = Bun.file(path);
  if (!(await f.exists())) return null;
  const r = ScheduleFile.safeParse(await f.json().catch(() => null));
  if (!r.success) {
    console.warn(`${path}: not a valid schedule; the plan chart shows steps`);
    return null;
  }
  const lanesOf = (l: (typeof r.data.accounts)[number]["lanes"]): number | null => (typeof l === "number" ? l : (l?.steady ?? null));
  // Capacity is what the baseline routes to: accounts marked routedInBase: false only serve "what if" scenarios.
  const accounts = r.data.accounts.flatMap((a, i) => (a["routedInBase"] === false ? [] : [{ label: safe(a.label) ?? `Account ${i + 1}`, lanes: lanesOf(a.lanes) }]));
  // A task names its account by label, or by some other field of it (an id, an address): either way, show the label.
  const labelOf = (v: unknown): string => {
    const i = r.data.accounts.findIndex((a) => Object.values(a).some((x) => x === v));
    return i >= 0 ? (accounts[i]?.label ?? "") : (safe(v) ?? "");
  };
  // Only sentences are shown: a list of strings, or one string. Keyed settings (now, seed, runs) are for the scheduler.
  const a = r.data.assumptions;
  const assumptions = (Array.isArray(a) ? a : [a]).flatMap((x) => (typeof x === "string" && !x.includes("@") ? [x] : []));
  const tasks = Object.fromEntries(Object.entries(r.data.tasks).map(([id, t]) => [id, { start: t.start.slice(0, 10), end: t.end.slice(0, 10), p90end: t.p90end.slice(0, 10), account: labelOf(t.account) }]));
  const milestones = r.data.milestones.map((m) => ({ wave: m.wave, release: m.release ?? null, p50: m.p50.slice(0, 10), p90: m.p90.slice(0, 10) }));
  return { assumptions, accounts, tasks, milestones };
}

const cache = new Map<string, { stamp: string; loaded: Promise<Loaded> }>();

export async function loadDataset(ds: Dataset): Promise<Loaded> {
  const files = [ds.review, ds.proposal, ...(ds.content ? [ds.content] : [])];
  // A file counts as changed when its time, its size or its identity (a replaced file has a new inode) changes.
  const mark = (s: { mtimeMs: number; size: number; ino: number }): string => `${s.mtimeMs}:${s.size}:${s.ino}`;
  let stamp = "";
  try {
    stamp = (await Promise.all(files.map(async (f) => mark(await stat(f))))).join("|");
  } catch {
    throw new DataError("A data file of this plan is missing.");
  }
  // The schedule may appear (or change) while the server runs: its presence is part of the stamp.
  if (ds.schedule) stamp += `|${await stat(ds.schedule).then(mark, () => "none")}`;
  const hit = cache.get(ds.id);
  if (hit && hit.stamp === stamp) return hit.loaded;
  const loaded = build(ds);
  cache.set(ds.id, { stamp, loaded });
  // A failed build is forgotten, unless a newer build already replaced it.
  loaded.catch(() => {
    if (cache.get(ds.id)?.loaded === loaded) cache.delete(ds.id);
  });
  return loaded;
}

async function build(ds: Dataset): Promise<Loaded> {
  const parse = <T>(r: { success: true; data: T } | { success: false }, what: string): T => {
    if (!r.success) throw new DataError(`The ${what} file of this plan does not have the expected shape.`);
    return r.data;
  };
  const issues = parse(ReviewFile.safeParse(await readJson(ds.review, "issue")), "issue").issues;
  const proposal = parse(ProposalFile.safeParse(await readJson(ds.proposal, "proposal")), "proposal");
  const content: Content = ds.content ? parse(ContentFile.safeParse(await readJson(ds.content, "content")), "content") : ContentFile.parse({});
  const byId = new Map(issues.map((i) => [issueId(i), i]));
  checkProposal(byId, proposal);
  const slim = issues.map((i) => {
    const { sections, ...rest } = i;
    return { ...rest, summary: i.type === "Task" ? summaryOf(i) : "", stage2: sections.some((s) => /server stage 2/i.test(s.body)) };
  });
  const payload: PlanPayloadT = { issues: slim, proposal, content, schedule: ds.schedule ? await loadSchedule(ds.schedule) : null };
  const hashes = new Map([...reviewTargets(issues, proposal, content)].map(([id, text]) => [id, sha256(text)]));
  return { plan: asset(JSON.stringify(payload), "application/json"), sections: new Map(issues.map((i) => [issueId(i), i.sections])), hashes };
}
