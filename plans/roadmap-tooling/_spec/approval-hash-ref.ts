// Reference implementation of the approval hash contract (_spec/approval-hash.md) and the generator of its test vectors.
//   bun approval-hash-ref.ts            writes approval-hash-vectors.json next to this file
//   bun approval-hash-ref.ts --check    exits 1 when the file on disk differs from what this code produces
// The task "Publish the approval hash contract" copies this file's logic into the repository as the TypeScript side of the contract; the Rust side
// and the review app read the vectors file, never this code.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export type Json = null | boolean | string | readonly Json[] | { readonly [k: string]: Json };

export const ALGORITHM = "taskrock-approval-1";
export const PLAN_ALGORITHM = "taskrock-plan-1";
export const DIGEST_ALGORITHM = "taskrock-digest-1";

/** Free text: BOM out, one line ending, no trailing spaces or tabs, no blank lines at either end, no final newline. */
export function normalise(text: string): string {
  const lines = (text.startsWith("﻿") ? text.slice(1) : text).replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t]+$/, ""));
  let a = 0;
  let b = lines.length;
  while (a < b && lines[a] === "") a++;
  while (b > a && lines[b - 1] === "") b--;
  return lines.slice(a, b).join("\n");
}

const ESCAPES: Record<string, string> = { '"': '\\"', "\\": "\\\\", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r" };
function quote(s: string): string {
  let out = '"';
  for (const ch of s) {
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
}
export interface Derived { part: string | null; after: string | null; owner_gate: boolean }

const isLeaf = (i: DraftIssue): boolean => i.type !== "Initiative" && i.type !== "Epic";

/** `issues` in document order: ascending byte order of `file`. */
export function derive(issues: readonly DraftIssue[]): Map<string, Derived> {
  const kids = new Map<string, DraftIssue[]>();
  for (const i of issues) if (i.parent !== null) kids.set(i.parent, [...(kids.get(i.parent) ?? []), i]);
  const descendants = (key: string): DraftIssue[] => (kids.get(key) ?? []).flatMap((c) => [c, ...descendants(c.key)]);
  const part = (i: DraftIssue): string | null => {
    if (isLeaf(i)) return i.milestone;
    const first = issues.find((x) => isLeaf(x) && x.milestone !== null && descendants(i.key).includes(x));
    return first?.milestone ?? i.milestone;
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
  };
}
export const RECORD_FIELDS = ["after", "blocked_by", "key", "milestone", "owner_gate", "parent", "part", "project", "repo", "routing", "sections", "title", "type"];

export interface PlanIdentity { id: string; repo: string; project: string; portfolio: string | null; milestone: string | null; milestones: { title: string; description: string | null }[] }
export const planHash = (p: PlanIdentity): string => sha256(PLAN_ALGORITHM, canonical({ ...p, milestones: p.milestones.map((m) => ({ ...m })) }));
export const digest = (plan: string, hashes: ReadonlyMap<string, string>): string =>
  sha256(DIGEST_ALGORITHM, `${plan}\n${[...hashes.keys()].sort(byBytes).map((k) => `${k} ${hashes.get(k)!}\n`).join("")}`);

export function hashes(issues: readonly DraftIssue[]): { key: string; derived: Derived; json: string; hash: string }[] {
  const d = derive(issues);
  return issues.map((i) => { const json = canonical(record(i, d.get(i.key)!)); return { key: i.key, derived: d.get(i.key)!, json, hash: sha256(ALGORITHM, json) }; });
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
// Epic E1 sits in W1 First, so it gets the part of its first task (T1). I0 has no task below it and keeps its own milestone.
const PLAN: PlanIdentity = { id: "demo", repo: "acme/app", project: "https://github.com/orgs/acme/projects/1", portfolio: null, milestone: null, milestones: [{ title: M1, description: null }, { title: M2, description: "Second wave" }] };

interface Case { name: string; note: string; issues: DraftIssue[] }
function cases(): Case[] {
  const b = base;
  const edit = (f: (x: DraftIssue[]) => void): DraftIssue[] => { const x = b(); f(x); return x; };
  const T = (x: DraftIssue[], k: string): DraftIssue => x.find((i) => i.key === k)!;
  return [
    { name: "base", note: "Six issues in two parts; T3 is an owner gate.", issues: b() },
    { name: "title-edit", note: "A one-character edit of the title of T2 changes only T2.", issues: edit((x) => { T(x, "T2").title = "Build the second thing."; }) },
    { name: "body-edit", note: "A one-character edit of a section of T2 changes only T2.", issues: edit((x) => { T(x, "T2").sections[0]!.body = "It works!"; }) },
    { name: "whitespace-only", note: "CRLF, trailing spaces, a BOM and blank lines at the ends change nothing: every hash equals the base case.", issues: edit((x) => { const t = T(x, "T1"); t.title = "﻿Build the first thing  "; t.sections = [sec("Outcome ", "\r\n\r\nIt works.  \r\n\r\n"), sec("Done when", "- [ ] `true` exits 0\t\r\n")]; }) },
    { name: "inner-blank-line", note: "A blank line inside a section is text: T1 changes.", issues: edit((x) => { T(x, "T1").sections[0]!.body = "It works.\n\nReally."; }) },
    { name: "unicode-nfd", note: "No Unicode normalisation: e with an acute accent as one code point (this case) and as two code points (the next case) give two different hashes of T1.", issues: edit((x) => { T(x, "T1").title = "Café task"; }) },
    { name: "unicode-nfd-decomposed", note: "The decomposed spelling of the title of unicode-nfd.", issues: edit((x) => { T(x, "T1").title = "Café task"; }) },
    { name: "escapes", note: "Quotes, a backslash, a tab, a control character, DEL, U+2028 and an astral character in free text.", issues: edit((x) => { T(x, "T1").sections[0]!.body = "say \"hi\" \\ \u0001 \u007F   \u{1F600}\tend"; }) },
    { name: "move-to-another-part", note: "T2 moves from W1 First to W2 Second: T2 changes (milestone, part, after) and T3 changes (its after is now T2); E1 keeps its part.", issues: edit((x) => { T(x, "T2").milestone = M2; }) },
    { name: "reorder-in-part", note: "T1 and T2 swap files, so document order changes: T1 and T2 change (after) and nothing else.", issues: edit((x) => { const t1 = T(x, "T1"); const t2 = T(x, "T2"); t1.file = "T2.md"; t2.file = "T1.md"; x.sort((p, q) => (p.file < q.file ? -1 : 1)); }) },
    { name: "owner-gate-off", note: "T3 turns into an agent task: T3 changes (routing and owner_gate).", issues: edit((x) => { T(x, "T3").routing = R("builder"); }) },
    { name: "owner-gate-spelling", note: "The agent `owner` is not the gate `Owner`: owner_gate is false and the routing differs.", issues: edit((x) => { T(x, "T3").routing = R("owner"); }) },
    { name: "blocker-order", note: "blocked_by keeps file order: ['T1','T2'] and ['T2','T1'] are two values.", issues: edit((x) => { T(x, "T4").blocked_by = ["T3", "T2"]; }) },
    { name: "file-rename", note: "A rename of the file is not a change of the issue: every hash equals the base case.", issues: edit((x) => { T(x, "T1").file = "T1-renamed.md"; x.sort((p, q) => (p.file < q.file ? -1 : 1)); T(x, "T1"); }) },
  ];
}

export interface Vectors {
  schema: 1; algorithm: string; plan_algorithm: string; digest_algorithm: string; fields: string[];
  normalise: { name: string; input: string; output: string }[];
  canonical: { name: string; value: Json; json: string }[];
  plan: { identity: PlanIdentity; json: string; hash: string };
  cases: { name: string; note: string; issues: DraftIssue[]; expected: { key: string; part: string | null; after: string | null; owner_gate: boolean; json?: string; hash: string }[]; digest: string }[];
}
export function build(): Vectors {
  const norm: [string, string][] = [
    ["crlf", "a\r\nb\r\n"], ["lone-cr", "a\rb"], ["trailing-space-and-tab", "a \t\nb\t "], ["leading-and-trailing-blank-lines", "\n\n a\n\nb\n\n\n"], ["bom", "﻿a"], ["only-whitespace", " \n\t\n"], ["inner-blank-lines-kept", "a\n\n\nb"], ["leading-spaces-kept", "  a"], ["empty", ""], ["nbsp-is-not-whitespace", "a "],
  ];
  const canon: [string, Json][] = [
    ["sorted-keys", { b: 1 === 1, a: null, c: ["x", { z: "1", y: "2" }] }], ["empty-containers", { a: [], b: {} }], ["escapes", "\"\\\b\t\n\f\r\u0001\u001F\u007F \u{1F600}é"], ["unsorted-unicode-keys", { é: "1", e: "2", Z: "3", a: "4" }],
  ];
  const planJson = canonical({ ...PLAN, milestones: PLAN.milestones.map((m) => ({ ...m })) });
  return {
    schema: 1, algorithm: ALGORITHM, plan_algorithm: PLAN_ALGORITHM, digest_algorithm: DIGEST_ALGORITHM, fields: RECORD_FIELDS,
    normalise: norm.map(([name, input]) => ({ name, input, output: normalise(input) })),
    canonical: canon.map(([name, value]) => ({ name, value, json: canonical(value) })),
    plan: { identity: PLAN, json: planJson, hash: planHash(PLAN) },
    cases: cases().map((c, n) => {
      const h = hashes(c.issues);
      const ph = planHash(PLAN);
      return { name: c.name, note: c.note, issues: c.issues, expected: h.map((x) => ({ key: x.key, part: x.derived.part, after: x.derived.after, owner_gate: x.derived.owner_gate, ...(n === 0 ? { json: x.json } : {}), hash: x.hash })), digest: digest(ph, new Map(h.map((x) => [x.key, x.hash]))) };
    }),
  };
}

if (import.meta.main) {
  const path = resolve(import.meta.dir, "approval-hash-vectors.json");
  const text = `${JSON.stringify(build(), null, 2)}\n`;
  if (process.argv.includes("--check")) {
    if (readFileSync(path, "utf8") !== text) { console.error("approval-hash-vectors.json differs from the reference implementation"); process.exit(1); }
  } else writeFileSync(path, text);
}
