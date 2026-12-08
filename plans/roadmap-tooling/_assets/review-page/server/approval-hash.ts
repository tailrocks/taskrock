// The approval hash, as the taskrock plan's contract fixes it (plans/roadmap-tooling/_spec/approval-hash.md, "taskrock-approval-1").
// What the owner approves is "this issue, in this part (wave), after this issue, as an owner gate or not": a mark is tied to the SHA-256 of a
// canonical JSON record of those 13 keys (plus the optional ones while present). The page never computes it: the server does, once per plan,
// and sends the hash with each issue. test/approval-vectors.test.ts runs every case of the contract's vectors file (a copy of
// _spec/approval-hash-vectors.json) and checks every hash of the real plan against the contract's own reference implementation.
import { createHash } from "node:crypto";
import type { RawIssueT } from "../src/schema";
import { issueId } from "../src/targets";

type Json = null | boolean | string | readonly Json[] | { readonly [k: string]: Json };

export const ALGORITHM = "taskrock-approval-1";
const PLAN_ALGORITHM = "taskrock-plan-1";
const DIGEST_ALGORITHM = "taskrock-digest-1";
/** The 13 keys every record has. `size` and `builds` join the issue record, `story` and each milestone's `wave` the plan record, only while present. */
export const RECORD_FIELDS = ["after", "blocked_by", "key", "milestone", "owner_gate", "parent", "part", "project", "repo", "routing", "sections", "title", "type"] as const;

/** A lone surrogate cannot be written as UTF-8: it is an error here and in every other implementation, never silently replaced by U+FFFD. */
function wellFormed(s: string): string {
  if (!s.isWellFormed()) throw new RangeError("a lone surrogate cannot be hashed");
  return s;
}

/**
 * Free text: BOM out, one line ending, no blank lines at either end, a line of only spaces and tabs is empty, trailing spaces and tabs removed from
 * every line except that a line that is not the last and ends with two or more U+0020 is kept as it is (a Markdown hard break), no final newline.
 */
export function normalise(text: string): string {
  const raw = wellFormed(text);
  const lines = (raw.startsWith("﻿") ? raw.slice(1) : raw).replace(/\r\n?/g, "\n").split("\n");
  const blank = (l: string): boolean => /^[ \t]*$/.test(l);
  let a = 0;
  let b = lines.length;
  while (a < b && blank(lines[a] ?? "")) a++;
  while (b > a && blank(lines[b - 1] ?? "")) b--;
  const kept = lines.slice(a, b);
  return kept.map((l, n) => (blank(l) ? "" : n < kept.length - 1 && / {2}$/.test(l) ? l : l.replace(/[ \t]+$/, ""))).join("\n");
}

const ESCAPES: Readonly<Record<string, string>> = { '"': '\\"', "\\": "\\\\", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r" };
/** Only the quote, the backslash and the control characters are written differently; every other character, astral ones included, stays as it is. */
const SPECIAL = /["\\\u0000-\u001f]/g;
const quote = (s: string): string => `"${wellFormed(s).replace(SPECIAL, (ch) => ESCAPES[ch] ?? `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`)}"`;
/** Ascending order of the UTF-8 bytes (the order of Unicode code points), not of UTF-16 code units. */
export const byBytes = (a: string, b: string): number => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
/** Sorted keys, no whitespace, strings escaped as the contract says, UTF-8 for everything else. Only strings, booleans, null, arrays and objects. */
export function canonical(v: Json): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "string") return quote(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as { readonly [k: string]: Json };
  return `{${Object.keys(o).sort(byBytes).map((k) => `${quote(k)}:${canonical(o[k] as Json)}`).join(",")}}`;
}
const sha256 = (algorithm: string, payload: string): string => `sha256:${createHash("sha256").update(`${algorithm}\n${payload}`, "utf8").digest("hex")}`;
/** The hex SHA-256 of a text (store names, content hashes). Everything else here hashes through the contract above. */
export const sha256hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

interface Routing {
  readonly agent: string | null;
  readonly runtime: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly review_agent: string | null;
  readonly review_runtime: string | null;
  readonly review_model: string | null;
  readonly review_effort: string | null;
}
/** An issue as the contract reads it: the parsed draft with the plan's defaults applied. */
export interface DraftIssue {
  /** The path of the draft file, relative to the draft folder: the order of the document is the byte order of this. */
  readonly file: string;
  readonly key: string;
  readonly type: string;
  readonly title: string;
  readonly repo: string;
  readonly project: string;
  readonly parent: string | null;
  readonly blocked_by: readonly string[];
  readonly milestone: string | null;
  readonly routing: Routing;
  readonly sections: readonly { readonly heading: string; readonly body: string }[];
  /** Keys added after the first release of the record: omitted from the record while absent (no size, no builds). */
  readonly size?: string;
  readonly builds?: readonly string[];
  /** The issue's own `wave` key (R5-D21): it is not a record key and beats the wave of the milestone. */
  readonly wave?: number;
}
export interface Milestone {
  readonly title: string;
  readonly description: string | null;
  readonly wave?: number;
}
export interface Derived {
  /** The wave of the issue, as a decimal string. */
  readonly part: string | null;
  readonly after: string | null;
  readonly owner_gate: boolean;
}
/** The wave of a leaf issue (Task, Bug, Feature): where it gets it from is the caller's: the plan's milestones in the contract, the owner's parts in the prototype. */
export type WaveOf = (leaf: DraftIssue) => string | null;
/** The contract's rule: the issue's own `wave`, else the wave of its milestone, null when it has neither. Wave 0 is a wave. */
export const waveOfMilestones = (milestones: readonly Milestone[]): WaveOf => (leaf) => {
  if (leaf.wave !== undefined) return String(leaf.wave);
  const w = leaf.milestone === null ? undefined : milestones.find((m) => m.title === leaf.milestone)?.wave;
  return w === undefined ? null : String(w);
};

const isLeaf = (i: DraftIssue): boolean => i.type !== "Initiative" && i.type !== "Epic";
const isIssueLink = (v: string): boolean => /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/[0-9]+$/.test(v);

export interface Fault {
  readonly rule: "duplicate-key" | "parent" | "parent-cycle";
  readonly key: string;
  readonly message: string;
}
/** The structural rules. While one is broken no hash is defined (section 7 of the contract): a key used twice, a parent that is nothing, parents in a loop. */
export function structure(issues: readonly DraftIssue[]): Fault[] {
  const faults: Fault[] = [];
  const keys = new Set<string>();
  for (const i of issues) {
    if (keys.has(i.key)) faults.push({ rule: "duplicate-key", key: i.key, message: `key ${i.key} is used twice` });
    keys.add(i.key);
  }
  const parent = new Map<string, string>();
  for (const i of issues) {
    if (i.parent === null) continue;
    if (keys.has(i.parent)) parent.set(i.key, i.parent);
    else if (!isIssueLink(i.parent)) faults.push({ rule: "parent", key: i.key, message: `parent ${i.parent} is not a key or an issue link` });
  }
  const reported = new Set<string>();
  for (const k of parent.keys()) {
    const seen = new Set<string>();
    for (let at: string | undefined = k; at !== undefined; at = parent.get(at)) {
      if (seen.has(at)) {
        if (!reported.has(at)) {
          for (const s of seen) reported.add(s);
          faults.push({ rule: "parent-cycle", key: k, message: `parents form a cycle through ${at}` });
        }
        break;
      }
      seen.add(at);
    }
  }
  return faults;
}

/** The part, the issue before it in that part and the owner-gate flag of every issue. `issues` are in document order and structurally valid. */
function derive(issues: readonly DraftIssue[], waveOf: WaveOf): Map<string, Derived> {
  const kids = new Map<string, DraftIssue[]>();
  for (const i of issues) if (i.parent !== null) kids.set(i.parent, [...(kids.get(i.parent) ?? []), i]);
  const descendants = (key: string): Set<DraftIssue> => {
    const seen = new Set<string>([key]);
    const out = new Set<DraftIssue>();
    const stack = [key];
    for (let k = stack.pop(); k !== undefined; k = stack.pop()) {
      for (const c of kids.get(k) ?? []) {
        if (!seen.has(c.key)) {
          seen.add(c.key);
          out.add(c);
          stack.push(c.key);
        }
      }
    }
    return out;
  };
  const part = (i: DraftIssue): string | null => {
    if (isLeaf(i)) return waveOf(i);
    const below = descendants(i.key);
    const first = issues.find((x) => isLeaf(x) && below.has(x) && waveOf(x) !== null);
    return first ? waveOf(first) : waveOf(i);
  };
  const last = new Map<string, string>();
  const out = new Map<string, Derived>();
  for (const i of issues) {
    const p = part(i);
    out.set(i.key, { part: p, after: p === null ? null : (last.get(p) ?? null), owner_gate: i.routing.agent === "Owner" });
    if (p !== null) last.set(p, i.key);
  }
  return out;
}

function record(i: DraftIssue, d: Derived): { [k: string]: Json } {
  return {
    key: i.key,
    type: i.type,
    title: normalise(i.title),
    repo: i.repo,
    project: i.project,
    parent: i.parent,
    blocked_by: [...i.blocked_by],
    milestone: i.milestone,
    routing: { ...i.routing },
    sections: i.sections.map((s) => ({ heading: normalise(s.heading), body: normalise(s.body) })),
    part: d.part,
    after: d.after,
    owner_gate: d.owner_gate,
    ...(i.size === undefined ? {} : { size: i.size }),
    ...(i.builds === undefined || i.builds.length === 0 ? {} : { builds: [...i.builds] }),
  };
}

export interface Hashed {
  readonly key: string;
  readonly derived: Derived;
  readonly json: string;
  readonly hash: string;
}
/**
 * The record and the hash of every issue in document order, or null when the draft is not structurally valid. `issues` may arrive in any order:
 * the document order is the ascending byte order of `file`, and it is sorted here, once, so no caller can get it wrong.
 */
export function hashDraft(issues: readonly DraftIssue[], waveOf: WaveOf): Hashed[] | null {
  if (structure(issues).length > 0) return null;
  const ordered = [...issues].sort((a, b) => byBytes(a.file, b.file));
  const d = derive(ordered, waveOf);
  return ordered.map((i) => {
    const derived = d.get(i.key) as Derived;
    const json = canonical(record(i, derived));
    return { key: i.key, derived, json, hash: sha256(ALGORITHM, json) };
  });
}

export interface PlanIdentity {
  readonly id: string;
  readonly repo: string;
  readonly project: string;
  readonly portfolio: string | null;
  readonly milestone: string | null;
  readonly story?: string;
  readonly milestones: readonly Milestone[];
}
const planRecord = (p: PlanIdentity): Json => ({
  id: p.id,
  repo: p.repo,
  project: p.project,
  portfolio: p.portfolio,
  milestone: p.milestone,
  ...(p.story === undefined ? {} : { story: p.story }),
  milestones: p.milestones.map((m) => ({ title: m.title, description: m.description, ...(m.wave === undefined ? {} : { wave: String(m.wave) }) })),
});
export const planHash = (p: PlanIdentity): string => sha256(PLAN_ALGORITHM, canonical(planRecord(p)));
/** The one hash of a whole plan's marks: it changes when any issue's hash does, or the plan's own identity. */
export const digest = (plan: string, hashes: ReadonlyMap<string, string>): string =>
  sha256(DIGEST_ALGORITHM, `${plan}\n${[...hashes.keys()].sort(byBytes).map((k) => `${k} ${hashes.get(k) ?? ""}\n`).join("")}`);

/** The digest of a prototype plan: the plan's id stands for its identity (the review file has no plan.toml), the hashes are the issues'. */
export const planDigestOf = (planId: string, hashes: ReadonlyMap<string, string>): string => digest(planHash({ id: planId, repo: "", project: "", portfolio: null, milestone: null, milestones: [] }), hashes);

// ---- the prototype's issue file as a draft
/**
 * One issue of the plan's review file, read as a draft issue. The key is the draft key across the whole plan (`plan/key`), since
 * several plans share one review. The file is the one the review file names, else `<plan>/<key>.md`. The review file carries no project URL and no
 * runtime; those two stay empty until the converter writes them (the hash made here differs from the core's until then).
 * Blockers in other plans are already written `plan/key`, and follow the plan's own, in file order.
 */
export function draftOf(i: RawIssueT): DraftIssue {
  const id = issueId(i);
  return {
    file: i.file ?? `${i.plan}/${i.key}.md`,
    key: id,
    type: i.type,
    title: i.title,
    repo: i.repo,
    project: "",
    parent: i.parent === null ? null : `${i.plan}/${i.parent}`,
    blocked_by: [...i.blocked_by.map((b) => `${i.plan}/${b}`), ...i.cross_blocked_by],
    milestone: i.milestone === "" ? null : i.milestone,
    routing: { agent: i.agent, runtime: null, model: i.model, effort: i.effort, review_agent: i.review_agent, review_runtime: null, review_model: i.review_model, review_effort: i.review_effort },
    sections: i.sections,
  };
}

/**
 * The hash of every issue of a plan's review file, and the part (wave), the issue before it and the gate flag the hash covers. `waveOf` gives a
 * leaf issue its wave by the issue's id: the review file names no waves, the owner's parts are the waves. Null when the file is not a valid draft.
 */
export function planHashes(issues: readonly RawIssueT[], waveOfId: (id: string) => string | null): { readonly hashes: Map<string, string>; readonly derived: Map<string, Derived> } | null {
  const done = hashDraft(issues.map(draftOf), (leaf) => waveOfId(leaf.key));
  if (done === null) return null;
  return { hashes: new Map(done.map((h) => [h.key, h.hash])), derived: new Map(done.map((h) => [h.key, h.derived])) };
}

/**
 * The same fields as the record, as text a person reads and a diff compares: one line per field, then each section under its heading.
 * Every field the hash covers is in it, so an issue that hashes differently reads differently.
 */
export function readableIssue(i: RawIssueT, d: Derived): string {
  const list = (xs: readonly string[]): string => (xs.length === 0 ? "none" : xs.join(", "));
  const val = (v: string | null): string => v ?? "none";
  const head = [
    `Title: ${normalise(i.title)}`,
    `Type: ${i.type}`,
    `Parent: ${val(i.parent)}`,
    `Repository: ${i.repo}`,
    `Milestone: ${i.milestone}`,
    `Part: ${val(d.part)}`,
    `After: ${val(d.after)}`,
    `Owner gate: ${d.owner_gate ? "yes" : "no"}`,
    `Blocked by: ${list(i.blocked_by)}`,
    `Blocked by (other plans): ${list(i.cross_blocked_by)}`,
    `Agent: ${val(i.agent)}`,
    `Model: ${val(i.model)}`,
    `Effort: ${val(i.effort)}`,
    `Review agent: ${val(i.review_agent)}`,
    `Review model: ${val(i.review_model)}`,
    `Review effort: ${val(i.review_effort)}`,
  ];
  return [...head, ...i.sections.flatMap((s) => ["", `## ${normalise(s.heading)}`, ...normalise(s.body).split("\n")])].join("\n");
}
