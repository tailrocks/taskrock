// A line diff for "What changed since you approved": the text the owner read, against the text now. Pure.
import { revealHidden } from "./hidden";

export type DiffKind = "same" | "add" | "del";
/** A stretch of a changed line: `changed` words are the ones that are not in the other version of the line. */
export interface Word {
  readonly text: string;
  readonly changed: boolean;
}
export interface DiffLine {
  readonly kind: DiffKind;
  readonly text: string;
  /** For a removed line and the added line that replaced it: the line in stretches, so the page can mark the words that changed. Absent for a line with no partner, and for a rewrite that keeps nothing. */
  readonly words?: readonly Word[];
}

/** Past this many words on a side the word diff is skipped: the line is marked as a whole. */
const MAX_WORDS = 500;

/** Past this many lines on each side the exact diff is not worth its time: the page then shows both texts' changed lines without alignment. */
const MAX_EXACT = 3000;

/** Words and the spaces between them, in order, as separate tokens. */
const tokens = (line: string): string[] => line.split(/(\s+)/).filter((t) => t !== "");

/**
 * The words of two versions of one line, each as stretches that are kept or changed. A space between two changed words is changed
 * with them, and a space at the edge of a changed stretch is not. A side that keeps no word at all gets none: marking all of it says nothing.
 */
function wordDiff(before: string, after: string): readonly [readonly Word[], readonly Word[]] | null {
  const x = tokens(before);
  const y = tokens(after);
  if (x.length > MAX_WORDS || y.length > MAX_WORDS) return null;
  const lcs: Uint16Array[] = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) lcs[i]![j] = x[i] === y[j] ? (lcs[i + 1]![j + 1] ?? 0) + 1 : Math.max(lcs[i + 1]![j] ?? 0, lcs[i]![j + 1] ?? 0);
  }
  const kx = new Array<boolean>(x.length).fill(true);
  const ky = new Array<boolean>(y.length).fill(true);
  for (let i = 0, j = 0; i < x.length && j < y.length; ) {
    if (x[i] === y[j]) {
      kx[i++] = false;
      ky[j++] = false;
    } else if ((lcs[i + 1]![j] ?? 0) >= (lcs[i]![j + 1] ?? 0)) i++;
    else j++;
  }
  const side = (toks: readonly string[], changed: boolean[]): readonly Word[] | null => {
    const isSpace = (k: number): boolean => /^\s+$/.test(toks[k] ?? "");
    const c = [...changed];
    // A kept space between two changed words belongs to the change; a changed space at the edge of a change does not.
    for (let k = 1; k < c.length - 1; k++) if (!c[k] && isSpace(k) && c[k - 1] && c[k + 1]) c[k] = true;
    for (let k = 0; k < c.length; k++) if (c[k] && isSpace(k) && (k === 0 || !c[k - 1] || k === c.length - 1 || !c[k + 1]) && toks.some((_, n) => c[n] && !isSpace(n))) c[k] = false;
    if (!toks.some((_, k) => !c[k] && !isSpace(k))) return null;
    const out: Word[] = [];
    toks.forEach((t, k) => {
      const last = out[out.length - 1];
      if (last && last.changed === Boolean(c[k])) out[out.length - 1] = { text: last.text + t, changed: last.changed };
      else out.push({ text: t, changed: Boolean(c[k]) });
    });
    return out;
  };
  const a = side(x, kx);
  const b = side(y, ky);
  return a && b ? [a, b] : null;
}

/** Give each removed line the words that differ from the line that replaced it, and the other way round: the first removed line is paired with the first added line of the same stretch of changes. */
function withWords(d: readonly DiffLine[]): DiffLine[] {
  const out = [...d];
  for (let start = 0; start < out.length; ) {
    if (out[start]?.kind === "same") {
      start++;
      continue;
    }
    let end = start;
    while (end < out.length && out[end]?.kind !== "same") end++;
    const dels: number[] = [];
    const adds: number[] = [];
    for (let k = start; k < end; k++) (out[k]?.kind === "del" ? dels : adds).push(k);
    for (let n = 0; n < Math.min(dels.length, adds.length); n++) {
      const di = dels[n] ?? 0;
      const ai = adds[n] ?? 0;
      const w = wordDiff(out[di]?.text ?? "", out[ai]?.text ?? "");
      if (w) {
        out[di] = { kind: "del", text: out[di]?.text ?? "", words: w[0] };
        out[ai] = { kind: "add", text: out[ai]?.text ?? "", words: w[1] };
      }
    }
    start = end;
  }
  return out;
}

/** The first change: the first removed line and the first added line of the first stretch of changes. Nothing for a text that did not change. */
export function firstChange(d: readonly DiffLine[]): readonly DiffLine[] {
  const at = d.findIndex((l) => l.kind !== "same");
  if (at < 0) return [];
  let end = at;
  while (end < d.length && d[end]?.kind !== "same") end++;
  const run = d.slice(at, end);
  return [run.find((l) => l.kind === "del"), run.find((l) => l.kind === "add")].filter((l): l is DiffLine => l !== undefined);
}

/**
 * The longest-common-subsequence diff of two texts, line by line. Unchanged runs are kept so the reader sees where a change sits.
 * Invisible characters are written out as code points first, on both sides, so a line that differs only by one is shown with it
 * (`‹U+200B›`) and never as two lines that read the same.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = revealHidden(before).split("\n");
  const b = revealHidden(after).split("\n");
  // Equal lines at both ends are matched first: most edits touch the middle of a long text.
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let ea = a.length;
  let eb = b.length;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const head = a.slice(0, lo).map((text): DiffLine => ({ kind: "same", text }));
  const tail = a.slice(ea).map((text): DiffLine => ({ kind: "same", text }));
  const x = a.slice(lo, ea);
  const y = b.slice(lo, eb);
  if (x.length > MAX_EXACT || y.length > MAX_EXACT) return [...head, ...x.map((text): DiffLine => ({ kind: "del", text })), ...y.map((text): DiffLine => ({ kind: "add", text })), ...tail];
  // lcs[i][j]: the length of the longest common subsequence of x[i..] and y[j..].
  const lcs: Uint32Array[] = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) {
    const row = lcs[i];
    const below = lcs[i + 1];
    if (!row || !below) continue;
    for (let j = y.length - 1; j >= 0; j--) row[j] = x[i] === y[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0);
  }
  const mid: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      mid.push({ kind: "same", text: x[i] ?? "" });
      i++;
      j++;
    } else if (j < y.length && (i === x.length || (lcs[i]?.[j + 1] ?? 0) > (lcs[i + 1]?.[j] ?? 0))) {
      mid.push({ kind: "add", text: y[j] ?? "" });
      j++;
    } else {
      mid.push({ kind: "del", text: x[i] ?? "" });
      i++;
    }
  }
  return [...head, ...withWords(mid), ...tail];
}

/** How many lines were added and removed. */
export function diffCounts(d: readonly DiffLine[]): { readonly added: number; readonly removed: number } {
  return { added: d.filter((l) => l.kind === "add").length, removed: d.filter((l) => l.kind === "del").length };
}

/**
 * The lines to show: every changed line with `context` unchanged lines around it, and a gap marker for what is left out.
 * An unchanged text gives no lines at all.
 */
export function withContext(d: readonly DiffLine[], context = 2): readonly (DiffLine | { readonly kind: "gap"; readonly hidden: number })[] {
  const keep = new Array<boolean>(d.length).fill(false);
  d.forEach((l, n) => {
    if (l.kind === "same") return;
    for (let k = Math.max(0, n - context); k <= Math.min(d.length - 1, n + context); k++) keep[k] = true;
  });
  const out: (DiffLine | { readonly kind: "gap"; readonly hidden: number })[] = [];
  let hidden = 0;
  d.forEach((l, n) => {
    if (keep[n]) {
      if (hidden > 0) out.push({ kind: "gap", hidden });
      hidden = 0;
      out.push(l);
    } else hidden++;
  });
  if (hidden > 0 && out.length > 0) out.push({ kind: "gap", hidden });
  return out;
}
