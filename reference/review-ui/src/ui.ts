import { esc, html, plural, raw, Raw, num } from "./html";
import { icon, type IconName } from "./icons";
import type { Issue, Label } from "./model";
import type { Kind, ReviewStatus } from "./schema";
import type { Counts, GroupState, Verdict } from "./groups";
import { OUTDATED_LABEL, OUTDATED_TEXT, STATUS_LABEL, type ReviewStore } from "./reviews";

export const PAGE_SIZE = 25;

/** Title with `code` spans, escaped; matched words highlighted. */
export function titleHtml(title: string, words: readonly string[] = []): Raw {
  const mark = (s: string): string => {
    if (words.length === 0) return esc(s);
    const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
    return s
      .split(re)
      .map((seg, n) => (n % 2 === 1 ? `<mark>${esc(seg)}</mark>` : esc(seg)))
      .join("");
  };
  return raw(
    title
      .split("`")
      .map((seg, n) => (n % 2 === 1 ? `<code>${mark(seg)}</code>` : mark(seg)))
      .join(""),
  );
}

const KIND_ICON: Readonly<Record<Kind, IconName>> = { Initiative: "initiative", Epic: "epic", Task: "task", Bug: "alert" };
export const kindIcon = (k: Kind, size = 16): Raw => html`<span class="kind kind-${k.toLowerCase()}" title="${k}">${icon(KIND_ICON[k], size)}</span>`;
export const typeBadge = (k: Kind): Raw => html`<span class="type-badge kind-${k.toLowerCase()}">${icon(KIND_ICON[k], 14)}${k}</span>`;

export function labelPill(l: Label, href?: string): Raw {
  const inner = html`<span class="label" style="--h:${l.hue}">${l.name}</span>`;
  return href ? html`<a class="label-link" href="${href}">${inner}</a>` : inner;
}

function shortAgent(name: string): string {
  return name.replace(/^tailrocks-/, "");
}
function initials(name: string): string {
  const words = shortAgent(name).split(/[-\s]+/).filter(Boolean);
  const [w1 = "?", w2] = words;
  return (w2 ? w1.charAt(0) + w2.charAt(0) : w1.slice(0, 2)).toUpperCase();
}
function hueOf(name: string): number {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
/** Simple initials avatar for "Owner", "Agent" and the subagents. */
export function avatar(name: string | null, size = 20): Raw {
  if (name === null) return html`<span class="avatar avatar-empty" style="--s:${size}px" title="Unassigned">${icon("person", Math.round(size * 0.65))}</span>`;
  const cls = name === "Owner" ? "avatar avatar-owner" : "avatar";
  return html`<span class="${cls}" style="--s:${size}px;--h:${hueOf(name)}" title="${name}" aria-hidden="true">${name === "Owner" ? "O" : initials(name)}</span>`;
}
export const person = (name: string | null, size = 20): Raw => html`<span class="person">${avatar(name, size)}<span>${name === null ? "Unassigned" : shortAgent(name)}</span></span>`;

export function progressBar(done: number, total: number, label: string, cls = ""): Raw {
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return html`<span class="progress ${cls}" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span class="progress-fill" style="width:${pct}%"></span></span>`;
}

/** Segmented review bar: approved / changes / question out of total. */
export function reviewBar(a: number, c: number, q: number, total: number, label: string, stale = 0): Raw {
  const w = (n: number): number => (total === 0 ? 0 : (n / total) * 100);
  return html`<span class="progress review-bar" role="img" aria-label="${label}"><span class="seg-approved" style="width:${w(a)}%"></span><span class="seg-change" style="width:${w(c)}%"></span><span class="seg-question" style="width:${w(q)}%"></span>${stale > 0 ? html`<span class="seg-stale" style="width:${w(stale)}%"></span>` : ""}</span>`;
}

export function subPill(i: Issue): Raw {
  if (i.children.length === 0) return raw("");
  return html`<span class="sub-pill" title="${plural(0, "sub-issue")} closed of ${i.children.length}">${icon("sub", 12)}<span class="ring" style="--p:0"></span>0/${i.children.length}</span>`;
}

const PILL_ICON: Record<ReviewStatus, IconName> = { approved: "check", change: "comment-edit", question: "question" };

/** The word for the mark on issue `id`: its verdict, "Out of date" when the content changed since, or "Not saved" when the
 * save did not go through. Empty when unreviewed. */
export function markPill(store: ReviewStore, id: string): Raw {
  const m = store.get(id);
  if (!m) return raw("");
  const bad = m.kind === "pending" && (m.state === "failed" || m.state === "rejected" || m.state === "conflict");
  const status = m.kind === "pending" ? m.status : m.mark.status;
  if (bad) return html`<span class="rv-pill rv-unsaved" title="This verdict did not reach the server">${icon("alert", 12)}Not saved: ${STATUS_LABEL[status]}</span>`;
  if (m.kind === "saved" && m.mark.outdated) return html`<span class="rv-pill rv-stale" title="${OUTDATED_TEXT}">${icon("clock", 12)}${OUTDATED_LABEL}</span>`;
  return html`<span class="rv-pill rv-${status}">${icon(PILL_ICON[status], 12)}${STATUS_LABEL[status]}</span>`;
}

/** The one word for a part or a task group, the same on every page. Empty when the owner has said nothing about it. */
const VERDICT_WORD: Readonly<Record<Verdict, string>> = { question: "Question asked", change: "Change asked", stale: "Out of date", partial: "In progress", none: "", approved: "Approved" };
export function groupPill(state: GroupState): Raw {
  const v = state.verdict;
  if (v === "none") return raw("");
  const ic: IconName = v === "approved" ? "check" : v === "question" ? "question" : v === "change" ? "comment-edit" : v === "stale" ? "clock" : "clock";
  const detail = v === "partial" ? ` (${state.counts.approved} of ${state.counts.total})` : v === "stale" ? ` (${state.counts.stale})` : "";
  const cls = v === "stale" ? "rv-stale" : v === "partial" ? "rv-partial" : `rv-${v}`;
  return html`<span class="rv-pill ${cls}">${icon(ic, 12)}${VERDICT_WORD[v]}${detail}</span>`;
}

/** Progress ring: approved, change, question and out-of-date shares of `c.total`, clockwise from the top. */
export function ring(c: Counts, size: number, label: string, inner: Raw | string = ""): Raw {
  const arc = (cls: string, n: number, before: number): Raw => {
    if (n === 0 || c.total === 0) return raw("");
    const len = (n / c.total) * 100;
    return html`<circle class="ring-seg ${cls}" cx="18" cy="18" r="15.9155" pathLength="100" stroke-dasharray="${len.toFixed(2)} ${(100 - len).toFixed(2)}" stroke-dashoffset="${(-before).toFixed(2)}"/>`;
  };
  const a = (c.approved / Math.max(1, c.total)) * 100;
  const ch = (c.change / Math.max(1, c.total)) * 100;
  const q = (c.question / Math.max(1, c.total)) * 100;
  // Before the first verdict an empty circle reads as a radio button; an inbox says "nothing in yet". It carries no label, so it is decoration.
  if (c.approved + c.change + c.question + c.stale === 0 && !inner) return html`<span class="ring ring-empty" style="--s:${size}px" aria-hidden="true">${icon("inbox", Math.round(size * 0.9))}</span>`;
  return html`<span class="ring" style="--s:${size}px" ${label ? html`role="img" aria-label="${label}"` : raw('aria-hidden="true"')}><svg viewBox="0 0 36 36" aria-hidden="true"><circle class="ring-bg" cx="18" cy="18" r="15.9155"/>${arc("ring-approved", c.approved, 0)}${arc("ring-change", c.change, a)}${arc("ring-question", c.question, a + ch)}${arc("ring-stale", c.stale, a + ch + q)}</svg>${inner ? html`<span class="ring-in" aria-hidden="true">${inner}</span>` : ""}</span>`;
}

/** "3 of 13 issues approved" in words, plus what needs a second look: the one sentence for counts everywhere. */
export function issueWords(c: Counts): string {
  const extra = [c.change > 0 ? `${c.change} to change` : "", c.question > 0 ? `${c.question} with a question` : "", c.stale > 0 ? `${c.stale} out of date` : ""].filter(Boolean);
  return `${num(c.approved)} of ${plural(c.total, "issue")} approved${extra.length > 0 ? `: ${extra.join(", ")}` : ""}`;
}

export const blockedPill = (i: Issue): Raw => (i.blockedBy.length > 0 ? html`<span class="blocked-pill" title="Blocked by ${plural(i.blockedBy.length, "issue")}">${icon("blocked", 12)}Blocked</span>` : raw(""));


export function pager(page: number, pages: number, href: (p: number) => string): Raw {
  if (pages <= 1) return raw("");
  const nums: (number | "gap")[] = [];
  for (let p = 1; p <= pages; p++) if (p === 1 || p === pages || Math.abs(p - page) <= 2) nums.push(p);
  else if (nums[nums.length - 1] !== "gap") nums.push("gap");
  const link = (p: number, label: Raw | string, cur = false): Raw => html`<a class="pg" href="${href(p)}" ${cur ? raw('aria-current="page"') : raw("")}>${label}</a>`;
  return html`<nav class="pager" aria-label="Pagination">
    ${page > 1 ? link(page - 1, "Previous") : html`<span class="pg disabled" aria-disabled="true">Previous</span>`}
    ${nums.map((n) => (n === "gap" ? html`<span class="pg gap">…</span>` : link(n, String(n), n === page)))}
    ${page < pages ? link(page + 1, "Next") : html`<span class="pg disabled" aria-disabled="true">Next</span>`}
  </nav>`;
}

export function blankslate(title: string, body: Raw | string, ic: IconName = "search"): Raw {
  return html`<div class="blankslate">${icon(ic, 32)}<h3>${title}</h3><p>${body}</p></div>`;
}

export const counter = (n: number): Raw => html`<span class="counter">${num(n)}</span>`;
