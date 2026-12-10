// One plan's data as the server serves it, rebuilt only when a source file changes, and never on the event loop: the build (parse,
// validate, hash, serialise) runs on a worker thread and compression on the thread pool, so a big plan cannot hold up another request.
//  - the boot payload (/data/plan.json): issues without their sections, the proposal and the plan's words, compressed once per encoding;
//  - each issue's sections (/data/sections.json?id=…), loaded when an issue page or drawer opens;
//  - each issue's content hash (the unit of a review), which decides when a mark is out of date, and the ids of the parts and
//    task groups an owner may ask about.
import { stat } from "node:fs/promises";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { CheckFile, ContentFile, PACE_WORDS, ProposalFile, ReviewFile, ScheduleFile, type CheckFileT, type Content, type PaceMilestoneT, type PaceT, type PlanPayloadT, type PlanScheduleT, type RawIssueT, type SectionT, isLeafKind } from "../src/schema";
import { groupIds, issueId, partOwners, planLinks } from "../src/targets";
import { draftOf, planDigestOf, planHashes, readableIssue, structure, type Derived } from "./approval-hash";
import type { Dataset } from "./config";
import { buildHealth } from "./health";

export class DataError extends Error {
  override readonly name = "DataError";
}

export type Encoding = "gzip" | "br";
export interface Asset {
  readonly body: Uint8Array<ArrayBuffer>;
  readonly type: string;
  readonly etag: string;
  /**
   * The body in one encoding, compressed on the thread pool by the first request that takes it, then kept: the event loop never
   * compresses, and a rebuild of the plan does not compress bytes nobody has asked for. Brotli is at a quality that costs milliseconds,
   * not seconds, and is about a fifth smaller than gzip on the plan data.
   */
  encoded(enc: Encoding): Promise<Uint8Array<ArrayBuffer>>;
}

export interface Loaded {
  readonly plan: Asset;
  readonly sections: ReadonlyMap<string, readonly SectionT[]>;
  /** GET /data/summaries.json */
  readonly summaries: Asset;
  /** Issue id to its content hash. */
  readonly hashes: ReadonlyMap<string, string>;
  /** The digest of this plan: the apply result and the check result name the version of the plan they are about by it. */
  readonly digest: string;
  /** Issue id to the text the owner reads (what a mark keeps as "seen", and what "What changed" compares). */
  readonly texts: ReadonlyMap<string, string>;
  /** Parts and task groups the owner may ask a question or a change about. */
  readonly groups: ReadonlySet<string>;
}

const sha256 = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);
const compress = async (enc: Encoding, body: Uint8Array): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(enc === "br" ? await brotliAsync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : await gzipAsync(body));

function assetOfBytes(body: Uint8Array<ArrayBuffer>, type: string, etag: string): Asset {
  const done = new Map<Encoding, Promise<Uint8Array<ArrayBuffer>>>();
  return {
    body,
    type,
    etag,
    encoded: (enc) => {
      let p = done.get(enc);
      if (!p) {
        p = compress(enc, body);
        done.set(enc, p);
        // A failed compression is forgotten, so the next request tries again.
        p.catch(() => done.delete(enc));
      }
      return p;
    },
  };
}
const etagOf = (text: string): string => `"${sha256(text).slice(0, 32)}"`;
export const asset = (text: string, type: string): Asset => assetOfBytes(new TextEncoder().encode(text), type, etagOf(text));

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
  if (missing.size > 0) throw new DataError(`The proposal names ${missing.size} issues that are not in the issue file (first: ${[...missing][0]}).`);
}

/** No e-mail address ever reaches the page: accounts are named by their labels, and text that holds an "@" is dropped. */
const safe = (v: unknown): string | null => (typeof v === "string" && !v.includes("@") ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null);

/** The paces this page has words for come first, in the order it shows them; any other pace the file holds follows. */
const paceOrder = (ids: readonly string[]): string[] => [...Object.keys(PACE_WORDS).filter((k) => ids.includes(k)), ...ids.filter((k) => !(k in PACE_WORDS))];
const wordsOf = (id: string, label: string | undefined): { label: string; short: string } => (id in PACE_WORDS ? PACE_WORDS[id as keyof typeof PACE_WORDS] : { label: label ?? id, short: label ?? id });

/** The schedule, reduced to what pages show. A missing or malformed file means no dates: the chart shows steps. */
async function loadSchedule(path: string): Promise<PlanScheduleT | null> {
  const f = Bun.file(path);
  if (!(await f.exists())) return null;
  const r = ScheduleFile.safeParse(await f.json().catch(() => null));
  if (!r.success) {
    console.warn(`${path}: not a valid schedule; the plan chart shows steps`);
    return null;
  }
  const d = r.data;
  const lanesOf = (l: (typeof d.accounts)[number]["lanes"]): number | null => (typeof l === "number" ? l : (l?.steady ?? null));
  // A task names its account by label, or by some other field of it (an id, an address): either way, show the label.
  // Labels come from the whole list; only then are the accounts that serve "what if" scenarios left out of what is shown.
  const labels = d.accounts.map((a, i) => safe(a.label) ?? `Account ${i + 1}`);
  const accounts = d.accounts.flatMap((a, i) => (a.routed === false ? [] : [{ label: labels[i] ?? "", lanes: lanesOf(a.lanes) }]));
  const notes = d.notes.filter((n) => !n.includes("@"));
  const day = (t: string): string => t.slice(0, 10);
  // Only what the pages draw leaves the server: each task's three days (not times of day, not waits) and, for the owner's tasks, `agent: false`.
  const dated = (t: Record<string, { start: string | null; end: string | null; p90end: string | null; estimated?: boolean | undefined }>): PaceT["tasks"] =>
    Object.fromEntries(Object.entries(t).flatMap(([id, x]) => (x.start === null || x.end === null || x.p90end === null ? [] : [[id, { start: day(x.start), end: day(x.end), p90end: day(x.p90end), ...(d.tasks[id]?.lane === "owner-gate" ? { agent: false } : {}), ...(x.estimated === true ? { estimated: true } : {}) }]])));
  // Each part's agent tasks (a part is a wave here), and the share of them done by 31 December: the scheduler's `byWaveDone`.
  const partTasks = (): Record<string, { tasks: number; estimated: number }> => {
    const n: Record<string, { tasks: number; estimated: number }> = {};
    for (const x of Object.values(d.tasks)) {
      if (!x.wave || x.status || x.lane === "owner-gate" || x.conditional) continue;
      const part = (n[x.wave] ??= { tasks: 0, estimated: 0 });
      part.tasks++;
      if (x.estimated === true) part.estimated++;
    }
    return n;
  };
  const inParts = partTasks();
  // The older top-level fields are one pace (the file names it, the agent pace today); an older scheduler has only them.
  const legacyId = d.legacyFieldsPace ?? "agent";
  const topMilestones = d.milestones;
  const milestonesOf = (list: typeof topMilestones): PaceMilestoneT[] => list.map((m) => ({ wave: m.wave, release: m.release ?? null, p50: day(m.p50), p90: day(m.p90), tasks: m.tasks ?? null, done: m.doneBy1231P50 ?? null }));
  const ids = d.paces ? paceOrder(Object.keys(d.paces)) : [legacyId];
  const paces = ids.map((id): PaceT => {
    const p = d.paces?.[id];
    const w = wordsOf(id, p?.label);
    const tasks = dated(p?.tasks ?? d.tasks);
    const ms = milestonesOf(p?.milestones ?? topMilestones);
    const done = p?.doneBy1231 ?? (d.baseline?.doneBy1231P50 !== undefined ? { p50: d.baseline.doneBy1231P50, of: d.baseline.totalLive ?? 0 } : null);
    const all = p?.finishAll ?? null;
    return {
      id,
      ...w,
      tasks,
      milestones: ms,
      parts: Object.fromEntries(Object.entries(p?.byWaveDone ?? {}).flatMap(([wave, share]) => (inParts[wave] ? [[wave, { tasks: inParts[wave].tasks, share, ...(inParts[wave].estimated > 0 ? { estimated: inParts[wave].estimated } : {}) }] as const] : []))),
      doneByYearEnd: done ? { p10: done.p10 ?? null, p50: Math.round(done.p50), p90: done.p90 ?? null, of: done.of, ...("ofEstimated" in done && done.ofEstimated ? { ofEstimated: done.ofEstimated } : {}) } : null,
      finish: all ? { p50: day(all.p50), p90: day(all.p90) } : null,
      startsAt: p?.startPredecessors?.applyStartsP50 ? day(p.startPredecessors.applyStartsP50) : null,
      mLaneDays: p?.mLaneDays ?? null,
    };
  });
  const generated = (d.generated ?? new Date((await stat(path)).mtimeMs).toISOString()).slice(0, 10);
  const rangeNote = d.range?.note && !d.range.note.includes("@") ? d.range.note : null;
  const estimate = d.estimate && safe(d.estimate.note) !== null ? { epics: d.estimate.epics, tasks: d.estimate.tasks, note: d.estimate.note } : null;
  return { generated, notes, rangeNote, ...(estimate ? { estimate } : {}), accounts, paces };
}

/** The check result of this plan: null when there is none, "unreadable" when the file is there and is not a check document, "other" when it was made of another version of the plan. */
async function loadCheck(path: string | null, planDigest: string): Promise<CheckFileT | "unreadable" | "other" | null> {
  if (!path) return null;
  const f = Bun.file(path);
  if (!(await f.exists())) return null;
  const r = CheckFile.safeParse(await f.json().catch(() => null));
  if (!r.success) {
    console.warn(`${path}: not a valid check result (schema 1, ok, complete, plan, findings)`);
    return "unreadable";
  }
  return r.data.plan !== null && r.data.plan.digest !== null && r.data.plan.digest !== planDigest ? "other" : r.data;
}

const cache = new Map<string, { stamp: string; loaded: Promise<Loaded> }>();

/** Above this many issues the boot payload is too big for the Slow 4G budget (about 4-5k issues break it; see R4-38). */
const BIG_PLAN = 3_000;

export async function loadDataset(ds: Dataset, log: (msg: string) => void = console.warn): Promise<Loaded> {
  const files = [ds.review, ds.proposal, ...(ds.content ? [ds.content] : [])];
  // A file counts as changed when its time, its size or its identity (a replaced file has a new inode) changes.
  const mark = (s: { mtimeMs: number; size: number; ino: number }): string => `${s.mtimeMs}:${s.size}:${s.ino}`;
  let stamp = "";
  try {
    stamp = (await Promise.all(files.map(async (f) => mark(await stat(f))))).join("|");
  } catch {
    throw new DataError("A data file of this plan is missing.");
  }
  // The schedule and the check results may appear (or change) while the server runs: their presence is part of the stamp. The apply result is not: it is its own resource.
  for (const optional of [ds.schedule, ds.check]) if (optional) stamp += `|${await stat(optional).then(mark, () => "none")}`;
  const hit = cache.get(ds.id);
  if (hit && hit.stamp === stamp) return hit.loaded;
  const loaded = build(ds, log);
  cache.set(ds.id, { stamp, loaded });
  // A failed build is forgotten, unless a newer build already replaced it.
  loaded.catch(() => {
    if (cache.get(ds.id)?.loaded === loaded) cache.delete(ds.id);
  });
  return loaded;
}

// ---- the build: validated, hashed and serialised on a worker thread
/** What a build hands back: plain data only, so it crosses the thread as a structured clone (the two bodies by transfer). */
interface Built {
  readonly digest: string;
  readonly plan: { readonly body: Uint8Array<ArrayBuffer>; readonly etag: string };
  readonly summaries: { readonly body: Uint8Array<ArrayBuffer>; readonly etag: string };
  readonly sections: ReadonlyMap<string, readonly SectionT[]>;
  readonly hashes: ReadonlyMap<string, string>;
  readonly texts: ReadonlyMap<string, string>;
  readonly groups: ReadonlySet<string>;
}
type Reply = { readonly ok: true; readonly built: Built } | { readonly ok: false; readonly data: boolean; readonly message: string };

/** One worker per build: it holds no state, so a crash or a bad plan leaves nothing behind. */
function buildOffThread(ds: Dataset): Promise<Built> {
  return new Promise((ok, fail) => {
    const w = new Worker(new URL(import.meta.url));
    const end = (then: () => void): void => {
      void w.terminate();
      then();
    };
    w.onmessage = (e: MessageEvent<Reply>) => end(() => (e.data.ok ? ok(e.data.built) : fail(e.data.data ? new DataError(e.data.message) : new Error(e.data.message))));
    w.onerror = (e) => end(() => fail(new Error(e.message)));
    w.postMessage(ds);
  });
}
if (!Bun.isMainThread) {
  const scope = self as unknown as { onmessage: (e: MessageEvent<Dataset>) => void; postMessage: (m: Reply, transfer: Transferable[]) => void };
  scope.onmessage = (e) => {
    buildPlan(e.data).then(
      (built) => scope.postMessage({ ok: true, built }, [built.plan.body.buffer, built.summaries.body.buffer]),
      (err: unknown) => scope.postMessage({ ok: false, data: err instanceof DataError, message: err instanceof Error ? err.message : String(err) }, []),
    );
  };
}

async function build(ds: Dataset, log: (msg: string) => void): Promise<Loaded> {
  const b = await buildOffThread(ds);
  // Once per build, not per request: a plan is built when it first loads and again only when its files change.
  if (b.hashes.size > BIG_PLAN) {
    log(`${ds.id}: ${b.hashes.size} issues; the boot payload will pass the Slow 4G budget; split plan.json (R4-38)`);
  }
  return { digest: b.digest, plan: assetOfBytes(b.plan.body, "application/json", b.plan.etag), summaries: assetOfBytes(b.summaries.body, "application/json", b.summaries.etag), sections: b.sections, hashes: b.hashes, texts: b.texts, groups: b.groups };
}

/** GitHub refuses an issue body of more than this many characters, so such a plan could never be applied. */
const MAX_BODY = 65_536;
/** The body of an issue as taskrock writes it: each section under its heading. */
const bodyOf = (i: RawIssueT): string => i.sections.map((s) => `## ${s.heading}\n\n${s.body}`).join("\n\n");
const blank = (s: string): boolean => s.trim() === "";
/**
 * The plan the page cannot show honestly, as one sentence naming the first issue and what is wrong with it (null when there is none): a
 * blank title or milestone, a blocker or parent that is nothing, a body GitHub would refuse. A key used twice is the draft check's.
 */
function refusal(issues: readonly RawIssueT[]): string | null {
  const ids = new Set(issues.map(issueId));
  const link = (v: string): boolean => /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/[0-9]+$/.test(v);
  const faults: string[] = [];
  for (const i of issues) {
    const id = issueId(i);
    if (blank(i.title)) faults.push(`Issue ${id} has a blank title.`);
    if (blank(i.milestone)) faults.push(`Issue ${id} has a blank milestone.`);
    for (const b of i.blocked_by) if (!ids.has(`${i.plan}/${b}`) && !link(b)) faults.push(`Issue ${id} is blocked by ${b}, which is not in this plan.`);
    for (const b of i.cross_blocked_by) if (!ids.has(b) && !link(b)) faults.push(`Issue ${id} is blocked by ${b}, which is not in this plan.`);
    if (i.parent !== null && !ids.has(`${i.plan}/${i.parent}`) && !link(i.parent)) faults.push(`Issue ${id} has parent ${i.parent}, which is not in this plan.`);
    const body = bodyOf(i);
    if (body.length > MAX_BODY && [...body].length > MAX_BODY) faults.push(`Issue ${id} has a body of ${[...body].length.toLocaleString("en-US")} characters; GitHub accepts at most ${MAX_BODY.toLocaleString("en-US")}.`);
  }
  const [first] = faults;
  return first === undefined ? null : faults.length === 1 ? first : `${first} (${faults.length - 1} more problems like it.)`;
}

async function buildPlan(ds: Dataset): Promise<Built> {
  const parse = <T>(r: { success: true; data: T } | { success: false }, what: string): T => {
    if (!r.success) throw new DataError(`The ${what} file of this plan does not have the expected shape.`);
    return r.data;
  };
  const reviewFile = parse(ReviewFile.safeParse(await readJson(ds.review, "issue")), "issue");
  const issues = reviewFile.issues;
  const proposal = parse(ProposalFile.safeParse(await readJson(ds.proposal, "proposal")), "proposal");
  const content: Content = ds.content ? parse(ContentFile.safeParse(await readJson(ds.content, "content")), "content") : ContentFile.parse({});
  const byId = new Map(issues.map((i) => [issueId(i), i]));
  checkProposal(byId, proposal);
  const refused = refusal(issues);
  if (refused !== null) throw new DataError(refused);
  // An issue's part in the hash is its wave: the owner's part, numbered in the proposal's order. A file that is not a valid draft has no hashes at all.
  const links = planLinks(issues);
  const owners = partOwners(proposal.steps, links);
  const waveOfPart = new Map([...proposal.steps].sort((a, b) => a.n - b.n).map((s, k) => [s.phase, String(k)] as const));
  const hashed = planHashes(issues, (id) => waveOfPart.get(owners.get(id) ?? "") ?? null);
  if (!hashed) throw new DataError(`The issue file is not a valid draft: ${structure(issues.map(draftOf))[0]?.message ?? "no hash can be made"}.`);
  const { hashes, derived } = hashed;
  const slim = issues.map((i) => {
    const { sections, file: _file, estimate_tasks, ...rest } = i;
    return { ...rest, ...(estimate_tasks == null ? {} : { estimate_tasks }), stage2: sections.some((s) => /server stage 2/i.test(s.body)), hash: hashes.get(issueId(i)) ?? "" };
  });
  // An issue that no part holds can never be approved through a part: the page says so rather than showing a plan that looks complete.
  const inParts = new Set(owners.keys());
  const unassigned = issues.map(issueId).filter((id) => !inParts.has(id));
  const generated = new Date((await stat(ds.review)).mtimeMs).toISOString();
  const planDigest = planDigestOf(ds.id, hashes);
  const health = buildHealth(issues, reviewFile.counts, await loadCheck(ds.check, planDigest));
  const payload: PlanPayloadT = { digest: planDigest, issues: slim, proposal, content, schedule: ds.schedule ? await loadSchedule(ds.schedule) : null, health, generated, unassigned };
  const summaries = Object.fromEntries(issues.flatMap((i) => (isLeafKind(i.type) && summaryOf(i) !== "" ? [[issueId(i), summaryOf(i)] as const] : [])));
  const bytes = (v: unknown): { body: Uint8Array<ArrayBuffer>; etag: string } => {
    const text = JSON.stringify(v);
    return { body: new TextEncoder().encode(text), etag: etagOf(text) };
  };
  return { digest: planDigest, plan: bytes(payload), summaries: bytes(summaries), sections: new Map(issues.map((i) => [issueId(i), i.sections])), hashes, texts: new Map(issues.map((i) => [issueId(i), readableIssue(i, derived.get(issueId(i)) as Derived)])), groups: groupIds(proposal) };
}
