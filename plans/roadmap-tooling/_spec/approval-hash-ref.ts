// Reference implementation of the approval hash contract (_spec/approval-hash.md) and the generator of its test vectors.
//   bun approval-hash-ref.ts            writes approval-hash-vectors.json next to this file
//   bun approval-hash-ref.ts --check    exits 1 when the file on disk differs from what this code produces
//   bun approval-hash-ref.ts --fields   prints the number of base keys of the record (the vectors file lists them in `fields`)
// The task "Publish the approval hash contract" copies this file's logic into the repository as the TypeScript side of the contract; the Rust side
// and the review app read the vectors file, never this code.
// Round 5: an issue may carry its own `wave` key, which beats the wave of its milestone (R5-D21); the record is unchanged.
// Round 3: the hash is defined only for a structurally valid draft (hashes() returns null otherwise); a lone surrogate is an error; trailing double
// spaces (a Markdown hard break) are kept; the document order is sorted here, by the bytes of `file`; `part` is the wave; a key added later is omitted
// from the record while its value is absent.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export type Json = null | boolean | string | readonly Json[] | { readonly [k: string]: Json };

export const ALGORITHM = "taskrock-approval-1";
export const PLAN_ALGORITHM = "taskrock-plan-1";
export const DIGEST_ALGORITHM = "taskrock-digest-1";

function wellFormed(s: string): string {
  if (!s.isWellFormed()) throw new RangeError("a lone surrogate cannot be hashed");
  return s;
}

/**
 * Free text: BOM out, one line ending, no blank lines at either end, a line of only spaces and tabs is empty, trailing spaces and tabs removed from every
 * line, except that a line that is not the last and ends with two or more U+0020 is kept as it is (a Markdown hard break), no final newline.
 * A lone surrogate is an error in every implementation.
 */
export function normalise(text: string): string {
  const raw = wellFormed(text);
  const lines = (raw.startsWith("﻿") ? raw.slice(1) : raw).replace(/\r\n?/g, "\n").split("\n");
  const blank = (l: string): boolean => /^[ \t]*$/.test(l);
  let a = 0;
  let b = lines.length;
  while (a < b && blank(lines[a]!)) a++;
  while (b > a && blank(lines[b - 1]!)) b--;
  const kept = lines.slice(a, b);
  return kept.map((l, n) => (blank(l) ? "" : n < kept.length - 1 && / {2}$/.test(l) ? l : l.replace(/[ \t]+$/, ""))).join("\n");
}

const ESCAPES: Record<string, string> = { '"': '\\"', "\\": "\\\\", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r" };
function quote(s: string): string {
  let out = '"';
  for (const ch of wellFormed(s)) {
    const c = ch.codePointAt(0)!;
    out += ESCAPES[ch] ?? (c < 0x20 ? `\\u${c.toString(16).padStart(4, "0")}` : ch);
  }
  return `${out}"`;
}
/** Ascending order of the UTF-8 bytes (the order of Unicode code points), not of UTF-16 code units. */
export const byBytes = (a: string, b: string): number => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
/** Sorted keys, no whitespace between tokens, strings escaped as above, UTF-8 for everything else. Strings, booleans, null, arrays and objects only: no number is ever hashed. */
export function canonical(v: Json): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "string") return quote(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as { readonly [k: string]: Json };
  return `{${Object.keys(o).sort(byBytes).map((k) => `${quote(k)}:${canonical(o[k]!)}`).join(",")}}`;
}
export const sha256 = (algorithm: string, payload: string): string => `sha256:${createHash("sha256").update(`${algorithm}\n${payload}`, "utf8").digest("hex")}`;

export interface Routing { agent: string | null; runtime: string | null; model: string | null; effort: string | null; review_agent: string | null; review_runtime: string | null; review_model: string | null; review_effort: string | null }
export interface DraftIssue {
  file: string; key: string; type: "Initiative" | "Epic" | "Task" | "Bug" | "Feature"; title: string; repo: string; project: string; parent: string | null;
  blocked_by: string[]; milestone: string | null; routing: Routing; sections: { heading: string; body: string }[];
  /** Keys added after the first release of the record: omitted from the record, and from the case file, while absent (`size` null, `builds` empty). */
  size?: string; builds?: string[];
  /** The issue's own `wave` front matter key (a non-negative integer). It is not a record key: it reaches the hash through `part`. */
  wave?: number;
}
export interface Milestone { title: string; description: string | null; wave?: number }
/** `part` is the wave of the issue (its own `wave` key, else its milestone's) as a decimal string (the canonical JSON has no number); `null` when it has neither. */
export interface Derived { part: string | null; after: string | null; owner_gate: boolean }

/** The 13 keys that every record has. */
export const RECORD_FIELDS = ["after", "blocked_by", "key", "milestone", "owner_gate", "parent", "part", "project", "repo", "routing", "sections", "title", "type"];
/**
 * The keys that can be absent, for algorithm `taskrock-approval-1`. The set is closed: a fifth key is a new algorithm id (`taskrock-approval-2`) and renews
 * every approval and the receipt. `size` and `builds` belong to the issue record, `story` and `wave` to the plan identity.
 */
export const OPTIONAL_ISSUE_KEYS = ["builds", "size"];
export const OPTIONAL_PLAN_KEYS = ["story", "wave"];

const isLeaf = (i: DraftIssue): boolean => i.type !== "Initiative" && i.type !== "Epic";
/** The consumer's duty, written once: the document order is the ascending byte order of `file`, whatever order the issues arrive in. */
export const documentOrder = (issues: readonly DraftIssue[]): DraftIssue[] => [...issues].sort((a, b) => byBytes(a.file, b.file));

/** A parent or blocker that is an issue link, as `draft::links::parse` reads it. */
export const isIssueLink = (v: string): boolean => /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/[0-9]+$/.test(v);

export interface Fault { rule: "duplicate-key" | "parent" | "parent-cycle"; key: string; message: string }
/**
 * The structural rules. While any fault exists no hash is defined: hashes() returns null, and a consumer prints null for every `hash`, `plan.hash` and
 * `plan.digest` and sets `ok` to false. The three rules are the check rules `duplicate-key`, `parent` (not a key and not an issue link) and `parent-cycle`.
 */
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
        if (!reported.has(at)) { for (const s of seen) reported.add(s); faults.push({ rule: "parent-cycle", key: k, message: `parents form a cycle through ${at}` }); }
        break;
      }
      seen.add(at);
    }
  }
  return faults;
}

/** `issues` in document order. Only called after structure() found nothing; every walk keeps a visited set, so it ends on any input. */
export function derive(issues: readonly DraftIssue[], milestones: readonly Milestone[]): Map<string, Derived> {
  const kids = new Map<string, DraftIssue[]>();
  for (const i of issues) if (i.parent !== null) kids.set(i.parent, [...(kids.get(i.parent) ?? []), i]);
  const descendants = (key: string): Set<DraftIssue> => {
    const seen = new Set<string>([key]);
    const out = new Set<DraftIssue>();
    const stack = [key];
    while (stack.length > 0) for (const c of kids.get(stack.pop()!) ?? []) if (!seen.has(c.key)) { seen.add(c.key); out.add(c); stack.push(c.key); }
    return out;
  };
  /** The wave of an issue: its own `wave` key, else the wave of its milestone, as a decimal string; null when it has neither. Wave 0 is a wave. */
  const wave = (i: DraftIssue): string | null => {
    if (i.wave !== undefined) return String(i.wave);
    const w = i.milestone === null ? undefined : milestones.find((m) => m.title === i.milestone)?.wave;
    return w === undefined ? null : String(w);
  };
  const part = (i: DraftIssue): string | null => {
    if (isLeaf(i)) return wave(i);
    const below = descendants(i.key);
    const first = issues.find((x) => isLeaf(x) && below.has(x) && wave(x) !== null);
    return first ? wave(first) : wave(i);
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

export function record(i: DraftIssue, d: Derived): { [k: string]: Json } {
  return {
    key: i.key, type: i.type, title: normalise(i.title), repo: i.repo, project: i.project, parent: i.parent, blocked_by: i.blocked_by, milestone: i.milestone,
    routing: { ...i.routing }, sections: i.sections.map((s) => ({ heading: normalise(s.heading), body: normalise(s.body) })),
    part: d.part, after: d.after, owner_gate: d.owner_gate,
    ...(i.size === undefined ? {} : { size: i.size }), ...(i.builds === undefined || i.builds.length === 0 ? {} : { builds: i.builds }),
  };
}

export interface PlanIdentity { id: string; repo: string; project: string; portfolio: string | null; milestone: string | null; story?: string; milestones: Milestone[] }
/** `story` (the hash of the story file) and the `wave` of a milestone (a decimal string) are in the plan record only while present. */
const planRecord = (p: PlanIdentity): Json => ({
  id: p.id, repo: p.repo, project: p.project, portfolio: p.portfolio, milestone: p.milestone, ...(p.story === undefined ? {} : { story: p.story }),
  milestones: p.milestones.map((m) => ({ title: m.title, description: m.description, ...(m.wave === undefined ? {} : { wave: String(m.wave) }) })),
});
export const planHash = (p: PlanIdentity): string => sha256(PLAN_ALGORITHM, canonical(planRecord(p)));
export const digest = (plan: string, hashes: ReadonlyMap<string, string>): string =>
  sha256(DIGEST_ALGORITHM, `${plan}\n${[...hashes.keys()].sort(byBytes).map((k) => `${k} ${hashes.get(k)!}\n`).join("")}`);

export interface Hashed { key: string; derived: Derived; json: string; hash: string }
/** The hashes in document order, or null when the draft is structurally invalid. `issues` may arrive in any order: this sorts them by the bytes of `file`. */
export function hashes(issues: readonly DraftIssue[], plan: PlanIdentity): Hashed[] | null {
  if (structure(issues).length > 0) return null;
  const ordered = documentOrder(issues);
  const d = derive(ordered, plan.milestones);
  return ordered.map((i) => { const json = canonical(record(i, d.get(i.key)!)); return { key: i.key, derived: d.get(i.key)!, json, hash: sha256(ALGORITHM, json) }; });
}

// ------------------------------------------------------------------ vectors
const R = (agent: string | null): Routing => ({ agent, runtime: agent && agent !== "Owner" ? "claude" : null, model: agent && agent !== "Owner" ? "claude-sonnet-5-5" : null, effort: agent && agent !== "Owner" ? "high" : null, review_agent: agent && agent !== "Owner" ? "code-reviewer" : null, review_runtime: agent && agent !== "Owner" ? "codex" : null, review_model: agent && agent !== "Owner" ? "gpt-6.2-sol" : null, review_effort: agent && agent !== "Owner" ? "high" : null });
const sec = (heading: string, body: string): { heading: string; body: string } => ({ heading, body });
const mk = (file: string, key: string, type: DraftIssue["type"], title: string, over: Partial<DraftIssue> = {}): DraftIssue => ({
  file, key, type, title, repo: "acme/app", project: "https://github.com/orgs/acme/projects/1", parent: null, blocked_by: [], milestone: null, routing: R(type === "Task" ? "builder" : null),
  sections: [sec("Outcome", "It works."), sec("Done when", "- [ ] `true` exits 0")], ...over,
});
const M1 = "W1 First";
const M2 = "W2 Second";
const base = (): DraftIssue[] => [
  mk("E1.md", "E1", "Epic", "First epic", { milestone: M1 }),
  mk("I0.md", "I0", "Initiative", "The initiative", { milestone: M2 }),
  mk("T1.md", "T1", "Task", "Build the first thing", { parent: "E1", milestone: M1 }),
  mk("T2.md", "T2", "Task", "Build the second thing", { parent: "E1", milestone: M1, blocked_by: ["T1"] }),
  mk("T3.md", "T3", "Task", "Answer the owner question", { parent: "E1", milestone: M2, routing: R("Owner"), blocked_by: ["T2"] }),
  mk("T4.md", "T4", "Task", "Build the later thing", { parent: "E1", milestone: M2, blocked_by: ["T3"] }),
];
// M1 is wave 1 and M2 is wave 2, so the part of an issue is "1" or "2". Epic E1 sits in W1 First and gets the part of its first task (T1). I0 has no task below it and keeps its own milestone's wave.
const PLAN: PlanIdentity = { id: "demo", repo: "acme/app", project: "https://github.com/orgs/acme/projects/1", portfolio: null, milestone: null, milestones: [{ title: M1, description: null, wave: 1 }, { title: M2, description: "Second wave", wave: 2 }] };
const noWaves = (p: PlanIdentity): PlanIdentity => ({ ...p, milestones: p.milestones.map(({ title, description }) => ({ title, description })) });

type Feature = "size" | "story" | "builds";
interface Case { name: string; note: string; uses: Feature[]; issues: DraftIssue[]; plan?: PlanIdentity }
function cases(): Case[] {
  const b = base;
  const edit = (f: (x: DraftIssue[]) => void): DraftIssue[] => { const x = b(); f(x); return x; };
  const T = (x: DraftIssue[], k: string): DraftIssue => x.find((i) => i.key === k)!;
  const L = (file: string, key: string, type: DraftIssue["type"], parent: string | null): DraftIssue => mk(file, key, type, `Issue ${key}`, { parent, milestone: M1 });
  return [
    { name: "base", uses: [], note: "Six issues in two parts (wave 1 and wave 2); T3 is an owner gate.", issues: b() },
    { name: "title-edit", uses: [], note: "A one-character edit of the title of T2 changes only T2.", issues: edit((x) => { T(x, "T2").title = "Build the second thing."; }) },
    { name: "body-edit", uses: [], note: "A one-character edit of a section of T2 changes only T2.", issues: edit((x) => { T(x, "T2").sections[0]!.body = "It works!"; }) },
    { name: "whitespace-only", uses: [], note: "CRLF, trailing spaces, a BOM and blank lines at the ends change nothing: every hash equals the base case.", issues: edit((x) => { const t = T(x, "T1"); t.title = "﻿Build the first thing  "; t.sections = [sec("Outcome ", "\r\n\r\nIt works.  \r\n\r\n"), sec("Done when", "- [ ] `true` exits 0\t\r\n")]; }) },
    { name: "inner-blank-line", uses: [], note: "A blank line inside a section is text: T1 changes.", issues: edit((x) => { T(x, "T1").sections[0]!.body = "It works.\n\nReally."; }) },
    { name: "hard-break-kept", uses: [], note: "Two trailing spaces before a line break are a Markdown hard break and are text: T1 changes. The same two spaces on the last line of the text are removed (see the whitespace-only case).", issues: edit((x) => { T(x, "T1").sections[0]!.body = "It works.  \nReally."; }) },
    { name: "unicode-nfd", uses: [], note: "No Unicode normalisation: e with an acute accent as one code point (this case) and as two code points (the next case) give two different hashes of T1.", issues: edit((x) => { T(x, "T1").title = "Caf\u00e9 task"; }) },
    { name: "unicode-nfd-decomposed", uses: [], note: "The decomposed spelling of the title of unicode-nfd.", issues: edit((x) => { T(x, "T1").title = "Cafe\u0301 task"; }) },
    { name: "escapes", uses: [], note: "Quotes, a backslash, a tab, a control character, DEL, U+2028 and an astral character in free text.", issues: edit((x) => { T(x, "T1").sections[0]!.body = "say \"hi\" \\ \u0001 \u007F   \u{1F600}\tend"; }) },
    { name: "move-to-another-part", uses: [], note: "T2 moves from W1 First to W2 Second: T2 changes (milestone, part, after) and T3 changes (its after is now T2); E1 keeps its part.", issues: edit((x) => { T(x, "T2").milestone = M2; }) },
    { name: "reorder-in-part", uses: [], note: "T1 and T2 swap files, so document order changes: T1 and T2 change (after) and nothing else.", issues: edit((x) => { const t1 = T(x, "T1"); const t2 = T(x, "T2"); t1.file = "T2.md"; t2.file = "T1.md"; }) },
    { name: "owner-gate-off", uses: [], note: "T3 turns into an agent task: T3 changes (routing and owner_gate).", issues: edit((x) => { T(x, "T3").routing = R("builder"); }) },
    { name: "owner-gate-spelling", uses: [], note: "The agent `owner` is not the gate `Owner`: owner_gate is false and the routing differs.", issues: edit((x) => { T(x, "T3").routing = R("owner"); }) },
    { name: "blocker-order", uses: [], note: "blocked_by keeps file order: ['T1','T2'] and ['T2','T1'] are two values.", issues: edit((x) => { T(x, "T4").blocked_by = ["T3", "T2"]; }) },
    { name: "file-rename", uses: [], note: "A rename of the file is not a change of the issue: every hash equals the base case.", issues: edit((x) => { T(x, "T1").file = "T1-renamed.md"; }) },
    { name: "parent-is-a-link", uses: [], note: "A parent that is an issue link is not a fault: every hash is defined. T1's parent is the link of an issue outside the draft.", issues: edit((x) => { T(x, "T1").parent = "https://github.com/acme/app/issues/5"; }) },
    { name: "arrival-order-is-not-document-order", uses: [], note: "The same six issues as the base case, handed over in a different order (the review app's logical order: parents first, tasks by number). Document order is the byte order of file, so every hash equals the base case and `expected` is in the order of the files: E1.md, I0.md, T1.md, T2.md, T3.md, T4.md.", issues: ["T4", "T2", "I0", "T3", "E1", "T1"].map((k) => T(b(), k)) },
    { name: "files-in-folders-sort-by-bytes", uses: [], note: "plan-03-x/b.md sorts before plan-03/a.md because '-' (0x2D) is below '/' (0x2F), and plan-03/a.md before plan-03/a1.md because '.' (0x2E) is below '1' (0x31): the order of expected is the byte order of the whole path (B1, A, A1), handed over in another order. All three are in wave 1, so each follows the one before.", issues: [L("plan-03/a1.md", "A1", "Task", "A"), L("plan-03/a.md", "A", "Initiative", null), L("plan-03-x/b.md", "B1", "Task", "A")] },
    { name: "two-plans-share-a-wave", uses: [], note: "Two plan folders whose milestones share the title W1 First (wave 1): the part is the wave, so the first issue of plan-b follows the last issue of plan-a in document order (after crosses the plan), and a milestone title that two plans share does not split the part.", issues: [L("plan-a/a.md", "AI", "Initiative", null), L("plan-a/t.md", "AT", "Task", "AI"), L("plan-b/a.md", "BI", "Initiative", null), L("plan-b/t.md", "BT", "Task", "BI")] },
    { name: "two-milestones-one-wave", uses: [], note: "W2 Second joins wave 1: T3 and T4 are in the same part as T1 and T2, so T3 follows T2 and the plan hash changes (the milestone has a wave of its own).", issues: b(), plan: { ...PLAN, milestones: [{ title: M1, description: null, wave: 1 }, { title: M2, description: "Second wave", wave: 1 }] } },
    { name: "no-waves", uses: [], note: "A plan whose milestones have no wave: part and after are null for every issue; the milestone title is still hashed, so each issue has its own hash.", issues: b(), plan: noWaves(PLAN) },
    { name: "issue-wave-equals-milestone-wave", uses: [], note: "The plan's milestones have no wave, and every task, I0 included, carries the wave its milestone has in the base case (T1 and T2 wave 1, T3, T4 and I0 wave 2): each of the six hashes equals the base case, because the record holds the part and not the key that gave it. Only plan.hash and the digest differ, because the milestones have no wave in the plan identity. This is what lets a converted roadmap keep its milestone titles and its approvals.", issues: edit((x) => { for (const [k, w] of [["T1", 1], ["T2", 1], ["T3", 2], ["T4", 2], ["I0", 2]] as const) T(x, k).wave = w; }), plan: noWaves(PLAN) },
    { name: "issue-wave-beats-milestone-wave", uses: [], note: "T2 sits in W1 First (wave 1) and has wave = 2: its part is 2, so T2 changes (part, after I0) and T3 changes (it now follows T2); T1 and E1 keep their hashes. The key itself is not hashed.", issues: edit((x) => { T(x, "T2").wave = 2; }) },
    { name: "container-wave-is-the-fallback", uses: [], note: "No milestone has a wave, no task has one, and the Epic E1 has wave = 2: E1 has no task below it with a wave, so its part is its own wave 2; every other part is null.", issues: edit((x) => { T(x, "E1").wave = 2; }), plan: noWaves(PLAN) },
    { name: "container-wave-yields-to-its-tasks", uses: [], note: "E1 has wave = 2 while its first task T1 is in wave 1: the part of a container is the wave of the first task below it that has one, so E1 stays in part 1 and every hash equals the base case.", issues: edit((x) => { T(x, "E1").wave = 2; }) },
    { name: "wave-zero-is-a-part", uses: [], note: "T1 has wave = 0 and nothing else has a wave: the part of T1 is the string \"0\" (wave 0 is a wave, not an absent one) and E1 takes it from T1; every other part is null.", issues: edit((x) => { T(x, "T1").wave = 0; }), plan: noWaves(PLAN) },
    { name: "size-present", uses: ["size"], note: "T2 has size M: only T2 changes (it gains the key `size`); every other hash equals the base case.", issues: edit((x) => { T(x, "T2").size = "M"; }) },
    { name: "builds-present", uses: ["builds"], note: "T2 has builds: only T2 changes; an empty list is the same as no key.", issues: edit((x) => { T(x, "T2").builds = ["sql/V001__tenant.sql", "proto/session.proto#SessionService.Create"]; }) },
    { name: "story-present", uses: ["story"], note: "The plan has a story file: plan.hash and the digest change, no issue hash changes.", issues: b(), plan: { ...PLAN, story: `sha256:${"0".repeat(63)}1` } },
    // Structurally invalid drafts: no hash is defined, plan.hash and plan.digest are null as well, and the faults name the rules.
    { name: "invalid-parent-cycle", uses: [], note: "E1.parent is T1 and T1.parent is E1: the parents form a cycle. No hash is defined; the reference does not overflow the stack.", issues: edit((x) => { T(x, "E1").parent = "T1"; }) },
    { name: "invalid-duplicate-key", uses: [], note: "T4 uses the key T3: two issues have one key. No hash is defined (a map of key to hash cannot hold both).", issues: edit((x) => { T(x, "T4").key = "T3"; }) },
    { name: "invalid-dangling-parent", uses: [], note: "T4's parent is X9, which is neither a key of the draft nor an issue link. No hash is defined.", issues: edit((x) => { T(x, "T4").parent = "X9"; }) },
  ];
}

export interface Vectors {
  schema: 1; algorithm: string; plan_algorithm: string; digest_algorithm: string; fields: string[]; optional_issue_keys: string[]; optional_plan_keys: string[];
  normalise: ({ name: string; input: string; output: string } | { name: string; input_units: number[]; reject: true })[];
  canonical: { name: string; value: Json; json: string }[];
  plan: { identity: PlanIdentity; json: string; hash: string };
  cases: { name: string; note: string; uses: string[]; plan?: { identity: PlanIdentity; hash: string }; issues: DraftIssue[]; faults: { rule: string; key: string }[]; expected: { key: string; part: string | null; after: string | null; owner_gate: boolean; json?: string; hash: string }[] | null; plan_hash: string | null; digest: string | null }[];
}
export function build(): Vectors {
  const norm: [string, string][] = [
    ["crlf", "a\r\nb\r\n"], ["lone-cr", "a\rb"], ["trailing-space-and-tab", "a \t\nb\t "], ["leading-and-trailing-blank-lines", "\n\n a\n\nb\n\n\n"], ["bom", "﻿a"], ["only-whitespace", " \n\t\n"], ["inner-blank-lines-kept", "a\n\n\nb"], ["leading-spaces-kept", "  a"], ["empty", ""], ["nbsp-is-not-whitespace", "a "],
    ["hard-break-kept", "a  \nb"], ["three-spaces-before-a-break-kept", "a   \nb"], ["hard-break-on-the-last-line-removed", "a  \nb  "], ["one-space-before-a-break-removed", "a \nb"], ["tab-after-two-spaces-removed", "a  \t\nb"], ["whitespace-only-line-in-the-middle-is-empty", "a\n   \nb"],
  ];
  const rejected: [string, number[]][] = [["lone-high-surrogate", [97, 0xd800, 98]], ["lone-low-surrogate", [97, 0xdc00, 98]], ["reversed-pair", [0xdc00, 0xd800]]];
  const canon: [string, Json][] = [
    ["sorted-keys", { b: 1 === 1, a: null, c: ["x", { z: "1", y: "2" }] }], ["empty-containers", { a: [], b: {} }], ["escapes", "\"\\\b\t\n\f\r\u0001\u001F\u007F \u{1F600}é"], ["unsorted-unicode-keys", { é: "1", e: "2", Z: "3", a: "4" }],
  ];
  const planJson = canonical(planRecord(PLAN));
  return {
    schema: 1, algorithm: ALGORITHM, plan_algorithm: PLAN_ALGORITHM, digest_algorithm: DIGEST_ALGORITHM, fields: RECORD_FIELDS, optional_issue_keys: OPTIONAL_ISSUE_KEYS, optional_plan_keys: OPTIONAL_PLAN_KEYS,
    normalise: [
      ...norm.map(([name, input]) => ({ name, input, output: normalise(input) })),
      ...rejected.map(([name, units]) => { let threw = false; try { normalise(String.fromCharCode(...units)); } catch { threw = true; } if (!threw) throw new Error(`${name} was not rejected`); return { name, input_units: units, reject: true as const }; }),
    ],
    canonical: canon.map(([name, value]) => ({ name, value, json: canonical(value) })),
    plan: { identity: PLAN, json: planJson, hash: planHash(PLAN) },
    cases: cases().map((c, n) => {
      const plan = c.plan ?? PLAN;
      const faults = structure(c.issues).map(({ rule, key }) => ({ rule, key }));
      const h = hashes(c.issues, plan);
      return {
        name: c.name, note: c.note, uses: c.uses, ...(c.plan ? { plan: { identity: c.plan, hash: planHash(c.plan) } } : {}), issues: c.issues, faults,
        expected: h === null ? null : h.map((x) => ({ key: x.key, part: x.derived.part, after: x.derived.after, owner_gate: x.derived.owner_gate, ...(n === 0 ? { json: x.json } : {}), hash: x.hash })),
        plan_hash: h === null ? null : planHash(plan), digest: h === null ? null : digest(planHash(plan), new Map(h.map((x) => [x.key, x.hash]))),
      };
    }),
  };
}

if (import.meta.main) {
  const path = resolve(import.meta.dir, "approval-hash-vectors.json");
  if (process.argv.includes("--fields")) console.log(String(RECORD_FIELDS.length));
  else {
    const text = `${JSON.stringify(build(), null, 2)}\n`;
    if (process.argv.includes("--check")) {
      if (readFileSync(path, "utf8") !== text) { console.error("approval-hash-vectors.json differs from the reference implementation"); process.exit(1); }
    } else writeFileSync(path, text);
  }
}
