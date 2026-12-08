import type { Issue } from "./model";
import { STATUS } from "./model";

// GitHub-style search syntax: is:open label:x milestone:"Plan 01 Atlas" -assignee:Owner sort:depth free text
export interface Term {
  readonly neg: boolean;
  readonly key: string;
  readonly value: string;
}
interface Tok {
  readonly raw: string;
  readonly term: Term | null;
  readonly word: string | null;
}
export interface Parsed {
  readonly terms: readonly Term[];
  readonly words: readonly string[];
}

const KEYS = new Set(["is", "label", "milestone", "assignee", "agent", "type", "repo", "plan", "status", "model", "effort", "review", "parent", "no", "has", "sort", "depth"]);
const EXACT = new Set(["is", "type", "status", "review", "no", "has", "depth"]);
const MULTI = new Set(["label"]);

function tokenize(q: string): Tok[] {
  const out: Tok[] = [];
  const re = /(-?[a-z]+):"([^"]*)"|(-?[a-z]+):(\S+)|"([^"]*)"|(\S+)/gi;
  for (const m of q.matchAll(re)) {
    const key = (m[1] ?? m[3] ?? "").toLowerCase();
    const value = m[2] ?? m[4];
    const bare = key.startsWith("-") ? key.slice(1) : key;
    if (value !== undefined && KEYS.has(bare)) {
      out.push({ raw: m[0], term: { neg: key.startsWith("-"), key: bare, value }, word: null });
    } else {
      const w = m[5] ?? m[0];
      out.push({ raw: m[0], term: null, word: w.toLowerCase() });
    }
  }
  return out;
}

export function parseQuery(q: string): Parsed {
  const toks = tokenize(q);
  return {
    terms: toks.flatMap((t) => (t.term ? [t.term] : [])),
    words: toks.flatMap((t) => (t.word ? [t.word] : [])),
  };
}

const quote = (v: string): string => (/[\s"]/.test(v) ? `"${v.replace(/"/g, "")}"` : v);

function termValue(q: string, key: string): string | null {
  return parseQuery(q).terms.find((t) => t.key === key && !t.neg)?.value ?? null;
}
export function hasTerm(q: string, key: string, value: string): boolean {
  return parseQuery(q).terms.some((t) => t.key === key && !t.neg && t.value.toLowerCase() === value.toLowerCase());
}
/** Toggle `key:value` the way GitHub's dropdowns do: multi-valued keys add or remove, others replace or clear. */
export function toggleTerm(q: string, key: string, value: string): string {
  const toks = tokenize(q);
  const same = (t: Tok) => t.term !== null && !t.term.neg && t.term.key === key;
  const present = toks.some((t) => same(t) && t.term?.value.toLowerCase() === value.toLowerCase());
  const kept = toks.filter((t) => !(same(t) && (present ? t.term?.value.toLowerCase() === value.toLowerCase() : !MULTI.has(key))));
  if (!present) kept.push({ raw: `${key}:${quote(value)}`, term: null, word: null });
  return kept.map((t) => t.raw).join(" ");
}
export function withoutState(q: string): string {
  return tokenize(q)
    .filter((t) => !(t.term && t.term.key === "is" && (t.term.value === "open" || t.term.value === "closed")))
    .map((t) => t.raw)
    .join(" ");
}
export function clearTerm(q: string, key: string): string {
  return tokenize(q)
    .filter((t) => !(t.term && t.term.key === key))
    .map((t) => t.raw)
    .join(" ");
}

export type ReviewKey = "approved" | "change" | "question" | "stale" | "none";
export interface MatchCtx {
  readonly review: (id: string) => ReviewKey;
  /** The first plan-chart step of an issue (mapdata.ts); 0 for an issue with no planned task. */
  readonly step: (i: Issue) => number;
}

function valuesOf(i: Issue, key: string, ctx: MatchCtx): string[] {
  const lc = (s: string | null): string[] => (s === null ? [] : [s.toLowerCase()]);
  switch (key) {
    case "is": {
      const v = ["open", i.kind.toLowerCase()];
      if (i.blockedBy.length > 0) v.push("blocked");
      if (i.kind === "Task" && i.blockedBy.length === 0) v.push("ready");
      if (i.agent === "Owner") v.push("owner");
      v.push(ctx.review(i.id) === "none" || ctx.review(i.id) === "stale" ? "unreviewed" : "reviewed");
      return v;
    }
    case "label":
      return i.labels.map((l) => l.name.toLowerCase());
    case "milestone":
      return lc(i.milestone);
    case "assignee":
    case "agent":
      return lc(i.agent);
    case "type":
      return lc(i.kind);
    case "repo":
      return [i.repoFull.toLowerCase(), i.repoName.toLowerCase()];
    case "plan":
      return lc(i.plan);
    case "status":
      return lc(STATUS);
    case "model":
      return lc(i.model);
    case "effort":
      return lc(i.effort);
    case "review":
      return [ctx.review(i.id)];
    case "parent":
      return i.parent ? [i.parent.key.toLowerCase(), i.parent.title.toLowerCase()] : [];
    case "depth":
      return [String(ctx.step(i))];
    case "no":
    case "has": {
      const have: string[] = [];
      if (i.agent) have.push("assignee");
      if (i.blockedBy.length > 0) have.push("blocker");
      if (i.parent) have.push("parent");
      if (i.children.length > 0) have.push("sub-issue");
      have.push("label", "milestone");
      return key === "has" ? have : ["assignee", "blocker", "parent", "sub-issue"].filter((f) => !have.includes(f));
    }
    default:
      return [];
  }
}

export function matcher(q: string, ctx: MatchCtx): (i: Issue) => boolean {
  const p = parseQuery(q);
  const terms = p.terms.filter((t) => t.key !== "sort");
  return (i) => {
    for (const w of p.words) if (!i.searchText.includes(w)) return false;
    for (const t of terms) {
      const want = t.value.toLowerCase();
      const have = valuesOf(i, t.key, ctx);
      const hit = EXACT.has(t.key) ? have.includes(want) : have.some((v) => v.includes(want));
      if (hit === t.neg) return false;
    }
    return true;
  };
}

export const SORTS = [
  { id: "plan", label: "Plan order" },
  { id: "newest", label: "Newest number" },
  { id: "title", label: "Alphabetical" },
  { id: "subissues", label: "Most sub-issues" },
  { id: "depth", label: "Plan step" },
] as const;
export type SortId = (typeof SORTS)[number]["id"];
const isSort = (v: string | null): v is SortId => SORTS.some((s) => s.id === v);

export function sortOf(q: string): SortId {
  const v = termValue(q, "sort");
  return isSort(v) ? v : "plan";
}

export function sortIssues(list: Issue[], sort: SortId, step: (i: Issue) => number): Issue[] {
  const by = (cmp: (a: Issue, b: Issue) => number) => list.sort((a, b) => cmp(a, b) || a.order - b.order);
  switch (sort) {
    case "plan":
      return list.sort((a, b) => a.order - b.order);
    case "newest":
      return list.sort((a, b) => b.order - a.order);
    case "title":
      return by((a, b) => a.title.localeCompare(b.title));
    case "subissues":
      return by((a, b) => b.children.length - a.children.length);
    case "depth":
      return by((a, b) => step(a) - step(b));
  }
}
