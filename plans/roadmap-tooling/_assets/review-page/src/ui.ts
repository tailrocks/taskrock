import { esc, html, join, plural, raw, Raw, num } from "./html";
import { icon, type IconName } from "./icons";
import type { Issue, Label } from "./model";
import type { Kind, ReviewStatus } from "./schema";
import { withParams } from "./router";
import { OUTDATED_LABEL, OUTDATED_TEXT, STATUS_LABEL, type ReviewStore, type Tally } from "./reviews";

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

const KIND_ICON: Readonly<Record<Kind, IconName>> = { Initiative: "initiative", Epic: "epic", Task: "task" };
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
export function reviewBar(a: number, c: number, q: number, total: number, label: string): Raw {
  const w = (n: number): number => (total === 0 ? 0 : (n / total) * 100);
  return html`<span class="progress review-bar" role="img" aria-label="${label}"><span class="seg-approved" style="width:${w(a)}%"></span><span class="seg-change" style="width:${w(c)}%"></span><span class="seg-question" style="width:${w(q)}%"></span></span>`;
}

export function subPill(i: Issue): Raw {
  if (i.children.length === 0) return raw("");
  return html`<span class="sub-pill" title="${plural(0, "sub-issue")} closed of ${i.children.length}">${icon("sub", 12)}<span class="ring" style="--p:0"></span>0/${i.children.length}</span>`;
}

const PILL_ICON: Record<ReviewStatus, IconName> = { approved: "check", change: "comment-edit", question: "question" };

/** The word for the mark on `id`: its verdict, "Out of date" when the content changed since, or "Not saved" when the
 * save failed. Empty when unreviewed. */
export function markPill(store: ReviewStore, id: string): Raw {
  const m = store.get(id);
  if (!m) return raw("");
  if (store.saveState(id).state === "failed") return html`<span class="rv-pill rv-unsaved" title="This verdict did not reach the server">${icon("alert", 12)}Not saved: ${STATUS_LABEL[m.status]}</span>`;
  if (m.outdated) return html`<span class="rv-pill rv-stale" title="${OUTDATED_TEXT}">${icon("clock", 12)}${OUTDATED_LABEL}</span>`;
  return html`<span class="rv-pill rv-${m.status}">${icon(PILL_ICON[m.status], 12)}${STATUS_LABEL[m.status]}</span>`;
}

/** Progress ring: approved, change, question and out-of-date shares of `t.total`, clockwise from the top. */
export function ring(t: Tally, size: number, label: string, inner: Raw | string = ""): Raw {
  const arc = (cls: string, n: number, before: number): Raw => {
    if (n === 0 || t.total === 0) return raw("");
    const len = (n / t.total) * 100;
    return html`<circle class="ring-seg ${cls}" cx="18" cy="18" r="15.9155" pathLength="100" stroke-dasharray="${len.toFixed(2)} ${(100 - len).toFixed(2)}" stroke-dashoffset="${(-before).toFixed(2)}"/>`;
  };
  const a = (t.approved / Math.max(1, t.total)) * 100;
  const c = (t.change / Math.max(1, t.total)) * 100;
  const q = (t.question / Math.max(1, t.total)) * 100;
  // Before the first verdict an empty circle reads as a radio button; an inbox says "nothing in yet".
  if (t.approved + t.change + t.question + t.stale === 0 && !inner) return html`<span class="ring ring-empty" style="--s:${size}px" role="img" aria-label="${label}">${icon("inbox", Math.round(size * 0.9))}</span>`;
  return html`<span class="ring" style="--s:${size}px" role="img" aria-label="${label}"><svg viewBox="0 0 36 36" aria-hidden="true"><circle class="ring-bg" cx="18" cy="18" r="15.9155"/>${arc("ring-approved", t.approved, 0)}${arc("ring-change", t.change, a)}${arc("ring-question", t.question, a + c)}${arc("ring-stale", t.stale, a + c + q)}</svg>${inner ? html`<span class="ring-in" aria-hidden="true">${inner}</span>` : ""}</span>`;
}

/** "3 of 13 task groups reviewed" in words, for a ring's label. */
export function tallyWords(t: Tally, what: string): string {
  const done = t.approved + t.change + t.question;
  const extra = [t.change > 0 ? `${t.change} to change` : "", t.question > 0 ? `${t.question} with a question` : "", t.stale > 0 ? `${t.stale} out of date` : ""].filter(Boolean);
  return `${done} of ${t.total} ${what} reviewed${extra.length > 0 ? `: ${extra.join(", ")}` : ""}`;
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

/** Native <details> menu. Items are links so the hash route stays the source of truth. */
export function dropdown(label: string, items: readonly { href: string; text: Raw | string; selected: boolean; count?: number }[], extraCls = ""): Raw {
  return html`<details class="dd ${extraCls}"><summary class="btn-link">${label}${icon("chevron-down", 12)}</summary>
    <div class="dd-menu">
      <div class="dd-title">${label}</div>
      ${items.length === 0 ? html`<div class="dd-empty">Nothing to filter by</div>` : join(items.map((it) => html`<a ${it.selected ? raw('aria-current="true"') : raw("")} class="dd-item ${it.selected ? "sel" : ""}" href="${it.href}"><span class="dd-check">${it.selected ? icon("check", 14) : raw("")}</span><span class="dd-text">${it.text}</span>${it.count !== undefined ? html`<span class="counter">${it.count}</span>` : raw("")}</a>`))}
    </div></details>`;
}

export function blankslate(title: string, body: Raw | string, ic: IconName = "search"): Raw {
  return html`<div class="blankslate">${icon(ic, 32)}<h3>${title}</h3><p>${body}</p></div>`;
}

export const counter = (n: number): Raw => html`<span class="counter">${num(n)}</span>`;

export const queryHref = (base: string, q: string, extra: Readonly<Record<string, string | null>> = {}, keep?: URLSearchParams): string => withParams(base, { q: q.trim() || null, page: null, ...extra }, keep);
