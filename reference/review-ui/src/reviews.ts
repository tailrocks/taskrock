import type { AskLookup, MarkLookup } from "./groups";
import { transition, type SaveState } from "./save-state";
import { ApiError, BulkResult, Changes, Ask, Conflict, isAskStatus, isBlank, MAX_COMMENT, RestoreResult, Review, ReviewsReply, Unsaved, type AskStatus, type AskT, type ChangesT, type ReviewStatus, type ReviewT, type SKIPPED } from "./schema";

// Review state lives on the server. This store holds exactly two things about it, and nothing else:
//  - `server`: the marks (one per issue) and asks (one per part or task group) as the server last said, with their change
//    time and the issue hash the mark was made on;
//  - `outbox`: what the owner has said that the server does not hold yet (typing, queued, saving, or failed), words included.
// Every write runs through one ordered queue and carries the hash the page showed (`seen`) and the time of the mark the page
// last saw (`base`); the server refuses a write over a newer one (409) and the owner's words stay in the outbox. A failed
// entry whose words the server does not have is never dropped by a later bulk write. Typing with no verdict saves as a
// question (the safe side: it blocks the gate), and says so. A change or a question with no words is never saved: choosing one
// only keeps the choice (a "draft") until the first word is typed, and emptying the words takes the request back.

export type { SaveState };
export type LoadState = { readonly kind: "loading" } | { readonly kind: "ready" } | { readonly kind: "failed"; readonly error: string };

/** What the owner said about one issue, as the page should show it. */
export type Mine =
  | { readonly kind: "saved"; readonly mark: ReviewT }
  | { readonly kind: "pending"; readonly status: ReviewStatus; readonly comment: string; readonly state: Exclude<SaveState, "idle" | "saved">; readonly error: string };

/** What the owner said about one part or task group. */
export type MineAsk =
  | { readonly kind: "saved"; readonly ask: AskT }
  | { readonly kind: "pending"; readonly status: AskStatus; readonly comment: string; readonly state: Exclude<SaveState, "idle" | "saved">; readonly error: string };

type Target = { readonly kind: "mark"; readonly id: string } | { readonly kind: "ask"; readonly id: string };
/** An ask only ever holds "change" or "question", which are verdicts too, so one shape serves both. */
type Want = { readonly status: ReviewStatus; readonly comment: string } | null;

interface Entry {
  readonly target: Target;
  /** What the owner wants the server to hold; null removes it. */
  readonly want: Want;
  /** The hash of the issue as the page rendered it (marks only); after a plan change, the hash the server said the text has now. */
  seen: string;
  /** Order of intent: a bulk write supersedes entries older than itself. */
  readonly seq: number;
  state: "typing" | "queued" | "saving" | "saved" | "failed" | "rejected" | "conflict";
  error: string;
}

export interface StoreOptions {
  /** Where the API lives; "" for this page's origin. */
  readonly base?: string;
  /** How long typing waits before it saves, in ms. */
  readonly delay?: number;
  readonly fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** The hash of an issue as this page rendered it. Set once the plan has loaded. */
  readonly hashOf?: (id: string) => string | undefined;
  /** Where words the server does not hold are kept so a reload gives them back; this tab's session storage by default. May be absent or throw. */
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

/** What "Approve" did, from the marks the server held just before. */
export interface BulkOutcome {
  readonly ids: readonly string[];
  readonly opId: string;
  readonly undo: string;
  readonly created: number;
  readonly already: number;
  readonly replacedChange: number;
  readonly replacedQuestion: number;
  readonly replacedStale: number;
  /** Issues a part's Approve left alone: an open change request, an open question, or an approval whose text changed since. */
  readonly skipped: Readonly<Record<string, (typeof SKIPPED)[number]>>;
}

/** A bulk request that failed. `unknown` means the answer was lost: the server may have applied it. `changed`: the text of some issue moved, so a new page is needed. `moved`: another write changed some mark; the page shows the marks as they are now, and asking again is fine. */
export class BulkError extends Error {
  override readonly name = "BulkError";
  constructor(message: string, readonly kind: "changed" | "moved" | "refused" | "unknown", readonly opId: string) {
    super(message);
  }
}

/** Undo was asked for after the server forgot its token (it restarted, or the token is old): asking again cannot help. */
export class UndoExpired extends Error {
  override readonly name = "UndoExpired";
}

/** Said by the part's Approve button when it is off, and by a bulk approve that is refused for the same reason. */
export const RESOLVE_FIRST = "Resolve your request first.";

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const SAVE_TIMEOUT = 15_000;
const LOAD_TIMEOUT = 10_000;
const RETRY_STEPS = [2_000, 4_000, 8_000, 16_000, 30_000];
const REFRESH_EVERY = 5_000;
const TOO_LONG = `This comment is too long (limit ${MAX_COMMENT.toLocaleString("en-US")}).`;
const NOT_RENEWED = "The text of this item changed while you were reading it, so this approval was not saved. Read the new text, then approve it again. Your words are kept here.";
const RESTORED = "These words were not saved before this page closed. Retry saves them now.";
const key = (t: Target): string => `${t.kind === "mark" ? "m" : "a"}:${t.id}`;

export class ReviewStore {
  load: LoadState = { kind: "loading" };
  /** Set once the plan has loaded; every write carries the hash it returns. */
  hashOf: (id: string) => string | undefined;
  private readonly server = new Map<string, ReviewT>();
  private readonly asks = new Map<string, AskT>();
  /** Entries of the agents' replies file that are not answers (the server drops and counts them). */
  ignoredReplies = 0;
  private readonly outbox = new Map<string, Entry>();
  /** The hash the server said an issue's text has now, learned from a refused write: the next write for it carries it. */
  private readonly fresh = new Map<string, string>();
  /** The validator of the last list the server sent: asking again with it costs a 304 when nothing changed. */
  private etag: string | null = null;
  private kept = "";
  private restored = false;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Issues whose question was saved because the owner typed words with no verdict: the page says so. */
  private readonly auto = new Set<string>();
  /** A change or a question the owner chose and has not written a word for: it is not saved, and it counts for nothing, until it has words. */
  private readonly drafts = new Map<string, ReviewStatus>();
  private readonly listeners = new Set<(id: string | null, verdict: boolean) => void>();
  private queue: Promise<void> = Promise.resolve();
  private seq = 0;
  private bulkBusy = 0;
  private loadTries = 0;
  private loadTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshedAt = 0;
  private readonly base: string;
  private readonly delay: number;
  private readonly http: (url: string, init?: RequestInit) => Promise<Response>;
  private readonly storage: StoreOptions["storage"];

  constructor(private readonly ds: string, o: StoreOptions = {}) {
    this.base = o.base ?? "";
    this.delay = o.delay ?? 700;
    this.http = o.fetch ?? ((url, init) => fetch(url, init));
    this.hashOf = o.hashOf ?? (() => undefined);
    this.storage = o.storage ?? (() => {
      try {
        return globalThis.sessionStorage;
      } catch {
        return undefined;
      }
    })();
  }

  get online(): boolean {
    return this.load.kind === "ready";
  }
  private url(path: string, extra = ""): string {
    return `${this.base}${path}?ds=${encodeURIComponent(this.ds)}${extra}`;
  }

  // ---- loading
  /** Load the marks and asks. On failure it tries again by itself, with growing pauses; `init()` again tries at once. */
  async init(): Promise<void> {
    clearTimeout(this.loadTimer);
    try {
      const all = await this.fetchAll();
      if (all) this.apply(all);
      this.restore();
      this.load = { kind: "ready" };
      this.loadTries = 0;
      this.refreshedAt = Date.now();
    } catch (e) {
      this.load = { kind: "failed", error: errText(e) };
      const wait = RETRY_STEPS[Math.min(this.loadTries, RETRY_STEPS.length - 1)] ?? 30_000;
      this.loadTries++;
      this.loadTimer = setTimeout(() => void this.init(), wait);
    }
    this.emit(null);
  }

  /** Look again, quietly: the tab came back, or the page was restored. A failure keeps what is shown. At most once in a few seconds. */
  async refresh(force = false): Promise<void> {
    if (!this.online) return void (await this.init());
    const now = Date.now();
    if (!force && now - this.refreshedAt < REFRESH_EVERY) return;
    this.refreshedAt = now;
    try {
      const all = await this.fetchAll();
      if (all) this.apply(all);
      this.emit(null);
    } catch {
      /* the marks on screen are still the last the server said */
    }
  }

  /** The marks and asks as the server holds them now; null when it says nothing changed since the last answer (304). */
  private async fetchAll(): Promise<ReturnType<typeof ReviewsReply.parse> | null> {
    const res = await this.http(this.url("/api/reviews"), { cache: "no-store", headers: this.etag === null ? {} : { "if-none-match": this.etag }, signal: AbortSignal.timeout(LOAD_TIMEOUT) });
    if (res.status === 304 && this.etag !== null) return null;
    if (!res.ok) throw new Error(await reason(res));
    const all = await understood(res, ReviewsReply.parse);
    this.etag = res.headers.get("etag");
    return all;
  }
  /** The issue as the owner read it when the mark was made, and as it is now (null for "seen" when the mark did not keep it). */
  async changes(id: string): Promise<ChangesT> {
    const res = await this.http(this.url(`/api/changes/${encodeURIComponent(id)}`), { cache: "no-store", signal: AbortSignal.timeout(LOAD_TIMEOUT) });
    if (!res.ok) throw new Error(await reason(res));
    return understood(res, Changes.parse);
  }
  private apply(r: ReturnType<typeof ReviewsReply.parse>): void {
    this.server.clear();
    for (const [id, m] of Object.entries(r.marks)) this.server.set(id, m);
    this.asks.clear();
    for (const [id, a] of Object.entries(r.asks)) this.asks.set(id, a);
    this.ignoredReplies = r.ignoredReplies;
  }

  /** `verdict` is true when what counts for `id` (all ids, for null) may have changed; false for typing and save progress. */
  subscribe(fn: (id: string | null, verdict: boolean) => void): void {
    this.listeners.add(fn);
  }
  private emit(id: string | null, verdict = false): void {
    this.keep();
    for (const fn of this.listeners) fn(id, verdict || id === null);
  }

  // ---- words the server does not hold, kept for a reload
  private get unsavedKey(): string {
    return `taskrock-review-unsaved:${this.ds}`;
  }
  /** Keep the words of every entry that failed, was refused or conflicts, so closing the tab or reloading the page does not lose them. */
  private keep(): void {
    if (!this.restored) return;
    const rows = [...this.outbox.values()].flatMap((o) => (o.want && (o.state === "failed" || o.state === "rejected" || o.state === "conflict") ? [{ kind: o.target.kind, id: o.target.id, status: o.want.status, comment: o.want.comment, seen: o.seen }] : []));
    const text = rows.length > 0 ? JSON.stringify(rows) : "";
    if (text === this.kept) return;
    this.kept = text;
    try {
      if (text === "") this.storage?.removeItem(this.unsavedKey);
      else this.storage?.setItem(this.unsavedKey, text);
    } catch {
      /* storage is blocked or full: the words are still held in this page */
    }
  }
  /** Once, when the marks have loaded: put back words an earlier page of this tab could not save, unless the server holds them now. */
  private restore(): void {
    if (this.restored) return;
    this.restored = true;
    let raw: string | null = null;
    try {
      raw = this.storage?.getItem(this.unsavedKey) ?? null;
    } catch {
      return;
    }
    if (raw === null) return;
    let rows: ReturnType<typeof Unsaved.parse> = [];
    try {
      rows = Unsaved.parse(JSON.parse(raw));
    } catch {
      return;
    }
    this.kept = raw;
    for (const r of rows) {
      if (r.kind === "ask" && !isAskStatus(r.status)) continue;
      const target: Target = { kind: r.kind, id: r.id };
      const held = r.kind === "mark" ? this.server.get(r.id) : this.asks.get(r.id);
      if (held && held.status === r.status && held.comment === r.comment) continue;
      if (!this.outbox.has(key(target))) this.outbox.set(key(target), { target, want: { status: r.status, comment: r.comment }, seen: r.seen, seq: ++this.seq, state: "failed", error: RESTORED });
    }
  }

  // ---- reading
  /** What the owner said about issue `id`: a pending word, else what the server holds, else nothing. */
  get(id: string): Mine | null {
    const o = this.outbox.get(`m:${id}`);
    if (o && o.state !== "saved" && o.want) return { kind: "pending", status: o.want.status, comment: o.want.comment, state: o.state, error: o.error };
    const m = this.server.get(id);
    return m ? { kind: "saved", mark: m } : null;
  }
  /** The words on `id`, wherever they are held. */
  comment(id: string): string {
    const m = this.get(id);
    return m === null ? "" : m.kind === "saved" ? m.mark.comment : m.comment;
  }
  /** What the owner said about part or task group `group`. */
  getAsk(group: string): MineAsk | null {
    const o = this.outbox.get(`a:${group}`);
    if (o && o.state !== "saved" && o.want && isAskStatus(o.want.status)) return { kind: "pending", status: o.want.status, comment: o.want.comment, state: o.state, error: o.error };
    const a = this.asks.get(group);
    return a ? { kind: "saved", ask: a } : null;
  }

  /** The mark of `id` as it counts: a write on its way counts; a failed or refused one counts as what the server holds. */
  markLookup: MarkLookup = (id) => {
    const o = this.outbox.get(`m:${id}`);
    if (o && (o.state === "typing" || o.state === "queued" || o.state === "saving")) return o.want ? { status: o.want.status, outdated: false } : null;
    const m = this.server.get(id);
    return m ? { status: m.status, outdated: m.outdated } : null;
  };
  askLookup: AskLookup = (group) => {
    const o = this.outbox.get(`a:${group}`);
    if (o && (o.state === "typing" || o.state === "queued" || o.state === "saving")) return o.want && isAskStatus(o.want.status) ? o.want.status : null;
    return this.asks.get(group)?.status ?? null;
  };
  /** The change or question chosen for an issue (`kind` "mark") or a part or task group ("ask") that has no words yet; null when none. */
  draftOf(id: string, kind: Target["kind"] = "mark"): ReviewStatus | null {
    return this.drafts.get(`${kind === "mark" ? "m" : "a"}:${id}`) ?? null;
  }
  /** The verdict to show as chosen: the draft, else the one that counts. */
  shownStatus(id: string): ReviewStatus | null {
    return this.draftOf(id) ?? this.status(id);
  }
  shownAsk(group: string): AskStatus | null {
    const d = this.draftOf(group, "ask");
    return d !== null && isAskStatus(d) ? d : (this.askLookup(group) ?? null);
  }
  /** The verdict that counts for `id`: null when there is none or the mark is out of date. */
  status(id: string): ReviewStatus | null {
    const m = this.markLookup(id);
    return m && !m.outdated ? m.status : null;
  }
  /** The content changed since this mark was made. */
  isStale(id: string): boolean {
    return this.markLookup(id)?.outdated === true;
  }
  /** Every issue with a mark (server or pending), for summaries. */
  marked(): [string, ReviewT][] {
    const out: [string, ReviewT][] = [];
    for (const [id, m] of this.server) out.push([id, m]);
    return out;
  }
  /** Every part or task group with an ask. */
  askedGroups(): [string, AskT][] {
    return [...this.asks];
  }
  saveState(id: string): { readonly state: SaveState; readonly error: string } {
    return this.stateOf(`m:${id}`);
  }
  askSaveState(group: string): { readonly state: SaveState; readonly error: string } {
    return this.stateOf(`a:${group}`);
  }
  private stateOf(k: string): { readonly state: SaveState; readonly error: string } {
    const o = this.outbox.get(k);
    return o ? { state: o.state, error: o.error } : { state: "idle", error: "" };
  }
  failedCount(): number {
    return [...this.outbox.values()].filter((o) => o.state === "failed" || o.state === "rejected" || o.state === "conflict").length;
  }
  /** Saves that a new try can send: the ones that failed on the network. A refused or changed-elsewhere save needs the owner's choice instead. */
  retryableCount(): number {
    return [...this.outbox.values()].filter((o) => o.state === "failed").length;
  }
  /** The first save that did not go through, for a way in to it. */
  firstProblem(): { readonly kind: "mark" | "ask"; readonly id: string } | null {
    for (const o of this.outbox.values()) if (o.state === "failed" || o.state === "rejected" || o.state === "conflict") return o.target;
    return null;
  }
  busyCount(): number {
    return [...this.outbox.values()].filter((o) => o.state === "typing" || o.state === "queued" || o.state === "saving").length + this.bulkBusy;
  }
  isBulkBusy(): boolean {
    return this.bulkBusy > 0;
  }

  // ---- writing a mark
  /** Typing: saves after a pause. With no verdict yet it saves as a question: the safe side, since it holds the gate. */
  setComment(id: string, text: string): void {
    const cur = this.get(id);
    // Words typed on an approval that is out of date do not renew it: they save as a question, which the owner can settle.
    const drafted = this.draftOf(id);
    const status = drafted ?? (cur === null ? null : cur.kind === "pending" ? cur.status : cur.mark.outdated && cur.mark.status === "approved" ? null : cur.mark.status);
    if (status === null) this.auto.add(id);
    this.type({ kind: "mark", id }, (s) => ({ status: s ?? "question", comment: text }), status);
  }
  /** True when `id` holds a question that the store made from typed words, not one the owner chose. */
  savedAsQuestion(id: string): boolean {
    return this.auto.has(id) && this.status(id) === "question";
  }
  /** Put a mark back exactly: a verdict and its words. (Undo of a removed review.) */
  put(id: string, status: ReviewStatus, comment: string): void {
    if (!this.online) return;
    this.cancelTimer(`m:${id}`);
    this.auto.delete(id);
    this.enqueue({ kind: "mark", id }, { status, comment });
  }
  /** Save a verdict with the words typed so far, or the words the mark already has. */
  setVerdict(id: string, status: ReviewStatus): void {
    if (!this.online) return;
    this.cancelTimer(`m:${id}`);
    this.auto.delete(id);
    const comment = this.comment(id);
    if (status !== "approved" && isBlank(comment)) return this.draft({ kind: "mark", id }, status);
    this.drafts.delete(`m:${id}`);
    this.enqueue({ kind: "mark", id }, { status, comment });
  }
  /** "Still true": give an out-of-date mark again, as it is, on today's content. */
  confirm(id: string): void {
    const m = this.server.get(id);
    if (m) this.setVerdict(id, m.status);
  }
  clear(id: string): void {
    if (!this.online) return;
    this.cancelTimer(`m:${id}`);
    this.drafts.delete(`m:${id}`);
    this.auto.delete(id);
    this.enqueue({ kind: "mark", id }, null);
  }

  // ---- writing an ask
  setAsk(group: string, status: AskStatus): void {
    if (!this.online) return;
    this.cancelTimer(`a:${group}`);
    const comment = this.askComment(group);
    if (isBlank(comment)) return this.draft({ kind: "ask", id: group }, status);
    this.drafts.delete(`a:${group}`);
    this.enqueue({ kind: "ask", id: group }, { status, comment });
  }
  /** The words of an ask, wherever they are held. */
  askComment(group: string): string {
    const a = this.getAsk(group);
    return a === null ? "" : a.kind === "saved" ? a.ask.comment : a.comment;
  }
  setAskComment(group: string, text: string): void {
    const cur = this.getAsk(group);
    const drafted = this.draftOf(group, "ask");
    this.type({ kind: "ask", id: group }, (status) => ({ status: status ?? "question", comment: text }), drafted ?? (cur === null ? null : cur.kind === "saved" ? cur.ask.status : cur.status));
  }
  clearAsk(group: string): void {
    if (!this.online) return;
    this.cancelTimer(`a:${group}`);
    this.drafts.delete(`a:${group}`);
    this.enqueue({ kind: "ask", id: group }, null);
  }

  // ---- the outbox
  private type(target: Target, make: (status: ReviewStatus | null) => NonNullable<Want>, status: ReviewStatus | null): void {
    if (!this.online) return;
    const k = key(target);
    this.cancelTimer(k);
    const want = make(status);
    // No words, no change request and no question: the choice is kept as a draft, and a request that had words is taken back.
    if (want.status !== "approved" && isBlank(want.comment)) return this.draft(target, want.status, true);
    this.drafts.delete(k);
    const prev = this.outbox.get(k);
    // After a conflict the owner decides (Keep mine, or Use theirs): more typing updates the words but sends nothing.
    if (prev?.state === "conflict") {
      this.outbox.set(k, { target, want, seen: prev.seen, seq: ++this.seq, state: "conflict", error: prev.error });
      return this.emit(target.id);
    }
    this.outbox.set(k, { target, want, seen: this.seenOf(target), seq: ++this.seq, state: "typing", error: "" });
    this.timers.set(k, setTimeout(() => this.flushTyping(k), this.delay));
    this.emit(target.id);
  }
  /** Keep a change or a question that has no words yet: nothing is sent. With `emptied`, the words were deleted, so what the server held is removed. */
  private draft(target: Target, status: ReviewStatus, emptied = false): void {
    const k = key(target);
    this.cancelTimer(k);
    const o = this.outbox.get(k);
    if (o && (o.state === "typing" || o.state === "queued")) this.outbox.delete(k);
    this.drafts.set(k, status);
    const held = target.kind === "mark" ? this.server.get(target.id)?.status : this.asks.get(target.id)?.status;
    if (emptied && held !== undefined && held !== "approved") this.enqueue(target, null);
    else this.emit(target.id, true);
  }
  private cancelTimer(k: string): void {
    clearTimeout(this.timers.get(k));
    this.timers.delete(k);
  }
  private flushTyping(k: string): void {
    this.timers.delete(k);
    const o = this.outbox.get(k);
    if (!o || o.state !== "typing") return;
    o.state = transition(o.state, "flush");
    this.emit(o.target.id, true);
    this.run(() => this.send(k));
  }
  private seenOf(t: Target): string {
    return t.kind === "mark" ? (this.fresh.get(t.id) ?? this.hashOf(t.id) ?? "") : "";
  }
  private enqueue(target: Target, want: Want): void {
    const k = key(target);
    this.outbox.set(k, { target, want, seen: this.seenOf(target), seq: ++this.seq, state: "queued", error: "" });
    this.emit(target.id, true);
    this.run(() => this.send(k));
  }

  /** Send again what failed (a network failure only: a refused write cannot succeed by repeating it). */
  retry(id: string, kind: Target["kind"] = "mark"): void {
    const k = `${kind === "mark" ? "m" : "a"}:${id}`;
    const o = this.outbox.get(k);
    if (!o || (o.state !== "failed" && o.state !== "conflict")) return;
    o.state = transition(o.state, "retry");
    o.error = "";
    // `o.seen` is already the text as it is now: a conflict on changed text sets it together with `fresh` (see `conflict`), and an approval refused for it is not retryable.
    this.emit(id, true);
    this.run(() => this.send(k));
  }
  retryAll(): void {
    for (const o of [...this.outbox.values()]) if (o.state === "failed") this.retry(o.target.id, o.target.kind);
  }
  /** Give up what the owner wrote and show what the server holds. */
  discard(id: string, kind: Target["kind"] = "mark"): void {
    this.drafts.delete(`${kind === "mark" ? "m" : "a"}:${id}`);
    this.outbox.delete(`${kind === "mark" ? "m" : "a"}:${id}`);
    this.emit(id, true);
  }

  /** The one queue: jobs run one at a time, in the order they were asked for. */
  private run<T>(job: () => Promise<T>): Promise<T> {
    const p = this.queue.then(job);
    this.queue = p.then(
      () => undefined,
      () => undefined,
    );
    return p;
  }

  private request(o: Entry, keepalive = false): Promise<Response> {
    const signal = keepalive ? null : AbortSignal.timeout(SAVE_TIMEOUT);
    const json = { "content-type": "application/json" };
    if (o.target.kind === "ask") {
      const url = this.url(`/api/asks/${encodeURIComponent(o.target.id)}`);
      const had = this.asks.get(o.target.id)?.updatedAt ?? null;
      return o.want ? this.http(url, { method: "PUT", headers: json, body: JSON.stringify({ status: o.want.status, comment: o.want.comment, base: had }), keepalive, signal }) : this.http(this.url(`/api/asks/${encodeURIComponent(o.target.id)}`, `&base=${had === null ? "null" : String(had)}`), { method: "DELETE", keepalive, signal });
    }
    const base = this.server.get(o.target.id)?.updatedAt ?? null;
    if (!o.want) return this.http(this.url(`/api/reviews/${encodeURIComponent(o.target.id)}`, `&base=${base === null ? "null" : String(base)}`), { method: "DELETE", keepalive, signal });
    return this.http(this.url(`/api/reviews/${encodeURIComponent(o.target.id)}`), { method: "PUT", headers: json, body: JSON.stringify({ status: o.want.status, comment: o.want.comment, seen: o.seen, base }), keepalive, signal });
  }

  /** Send the newest intent for `k`, if it still waits. Older jobs for the same key find nothing to do. */
  private async send(k: string): Promise<void> {
    const o = this.outbox.get(k);
    if (!o || o.state !== "queued") return;
    o.state = transition(o.state, "send");
    this.emit(o.target.id);
    try {
      const res = await this.request(o).catch(() => {
        throw new Retryable("The review server did not answer.");
      });
      if (res.status === 409) return await this.conflict(o, k, res);
      if (!res.ok) throw await refusal(res, o);
      if (o.target.kind === "ask") {
        if (o.want) this.asks.set(o.target.id, await understood(res, Ask.parse, (m) => new Retryable(m)));
        else this.asks.delete(o.target.id);
      } else if (o.want) this.server.set(o.target.id, await understood(res, Review.parse, (m) => new Retryable(m)));
      else this.server.delete(o.target.id);
      if (this.outbox.get(k) === o) o.state = transition(o.state, "landed");
    } catch (e) {
      if (this.outbox.get(k) === o) {
        o.state = transition(o.state, e instanceof Retryable ? "network-failed" : "refused");
        o.error = errText(e);
        return this.emit(o.target.id, true);
      }
    }
    this.emit(o.target.id);
  }

  /** The server holds a different version than the page believed. Show it; keep the owner's words in the outbox. */
  private async conflict(o: Entry, k: string, res: Response): Promise<void> {
    const c = Conflict.safeParse(await res.json().catch(() => null));
    const current = c.success ? c.data.current : undefined;
    if (current && o.target.kind === "mark") {
      if (current.mark) this.server.set(o.target.id, current.mark);
      else this.server.delete(o.target.id);
    }
    if (current && o.target.kind === "ask" && current.ask !== undefined) {
      if (current.ask) this.asks.set(o.target.id, current.ask);
      else this.asks.delete(o.target.id);
    }
    if (this.outbox.get(k) !== o) return;
    // The words are about an issue whose text moved under them (an agent revised the plan while the owner typed).
    const now = current?.hash ?? "";
    const textChanged = o.want !== null && o.target.kind === "mark" && now !== "" && o.seen !== "" && now !== o.seen;
    if (textChanged && o.want?.status === "approved") {
      this.fresh.set(o.target.id, now);
      o.state = transition(o.state, "refused");
      o.error = NOT_RENEWED;
    } else if (textChanged) {
      // A change request or a question is the owner's own words: they are saved again against the text as it is now, with no reload and no second click.
      this.fresh.set(o.target.id, now);
      o.seen = now;
      o.state = transition(transition(o.state, "conflicted"), "retry");
      this.emit(o.target.id, true);
      return void this.run(() => this.send(k));
    } else {
      o.state = transition(o.state, "conflicted");
      o.error = "This was changed somewhere else since you opened it. What you see is the other version; your words are kept.";
    }
    this.emit(o.target.id, true);
  }

  /** The page is going away: send what is typed and queued now, with requests that outlive the page, and count them as sent. */
  flushOnExit(): void {
    for (const [k, t] of this.timers) {
      clearTimeout(t);
      this.timers.delete(k);
      const o = this.outbox.get(k);
      if (o?.state === "typing") o.state = transition(o.state, "flush");
    }
    for (const o of this.outbox.values()) {
      if (o.state !== "queued") continue;
      void this.request(o, true).catch(() => undefined);
      o.state = transition(o.state, "sent-on-exit");
    }
  }

  // ---- Approve and Undo
  /** After a bulk write: entries it supersedes go, unless the server does not hold their words. */
  private settle(ids: Iterable<string>, seq: number): void {
    for (const id of ids) {
      const k = `m:${id}`;
      const o = this.outbox.get(k);
      if (!o || o.seq >= seq) continue;
      const theirs = this.server.get(id);
      if (o.state === "saved" || (o.want !== null && theirs !== undefined && theirs.comment === o.want.comment && o.state !== "typing")) this.outbox.delete(k);
    }
  }

  /**
   * Approve every issue in `ids`, at the hash this page showed, after every earlier write. Comments stay.
   * `group` is the part or task group the ids are the issues of. While it holds a change request or a question nothing is approved through it:
   * approvals stored under an open request would come back, unclicked, the moment the request is taken back.
   */
  async approve(ids: readonly string[], opId: string = crypto.randomUUID(), overwrite = false, group: string | null = null): Promise<BulkOutcome> {
    if (!this.online) throw new BulkError("your reviews could not be loaded", "refused", opId);
    if (group !== null && this.askLookup(group) !== null) throw new BulkError(RESOLVE_FIRST, "refused", opId);
    for (const id of ids) {
      const k = `m:${id}`;
      if (this.timers.has(k)) this.flushTyping(k);
    }
    const unique = [...new Set(ids)];
    const seen = Object.fromEntries(unique.map((id) => [id, this.hashOf(id) ?? ""]));
    const seq = ++this.seq;
    this.bulkBusy++;
    this.emit(null);
    try {
      return await this.run(async () => {
        // The mark each issue has as the page last heard of it, after the saves queued before this one landed: the server refuses the request if someone else wrote since.
        const base = Object.fromEntries(unique.map((id) => [id, this.server.get(id)?.updatedAt ?? null]));
        const res = await this.http(this.url("/api/reviews"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "approve", opId, overwrite, seen, base, ...(group === null ? {} : { group }) }), signal: AbortSignal.timeout(SAVE_TIMEOUT) }).catch(() => {
          throw new BulkError("The review server did not answer, so this may not have been saved.", "unknown", opId);
        });
        if (res.status === 409) {
          const c = Conflict.safeParse(await res.json().catch(() => null));
          const said = c.success ? c.data.error : "Some of these changed since you opened them. Nothing was approved.";
          // The marks are shown as they are now (the refresh below), so a second press approves what is on screen; only changed text needs a new page.
          const text = !c.success || c.data.reason !== "marks";
          throw new BulkError(text ? `${said} Reload the page to see the new text.` : `${said} The page shows them as they are now.`, text ? "changed" : "moved", opId);
        }
        if (!res.ok) throw new BulkError(await reason(res), res.status >= 500 ? "unknown" : "refused", opId);
        const r = await understood(res, BulkResult.parse, (m) => new BulkError(m, "unknown", opId));
        for (const [id, m] of Object.entries(r.marks)) this.server.set(id, m);
        this.settle(unique, seq);
        let created = 0;
        let already = 0;
        let replacedChange = 0;
        let replacedQuestion = 0;
        let replacedStale = 0;
        for (const id of unique) {
          if (id in r.skipped) continue;
          const prev = r.previous[id] ?? null;
          if (!prev) created++;
          else if (prev.outdated) replacedStale++;
          else if (prev.status === "approved") already++;
          else if (prev.status === "change") replacedChange++;
          else replacedQuestion++;
        }
        return { ids: unique, opId, undo: r.undo, created, already, replacedChange, replacedQuestion, replacedStale, skipped: r.skipped };
      });
    } catch (e) {
      // Whatever happened to the request, look again: the server may hold what the page does not.
      await this.refresh(true);
      throw e;
    } finally {
      this.bulkBusy--;
      this.emit(null);
    }
  }

  /** Send the words of `id` that wait for the pause now. A write already on its way is left alone. */
  sendNow(id: string, kind: Target["kind"] = "mark"): void {
    const k = key({ kind, id });
    if (!this.timers.has(k)) return;
    this.cancelTimer(k);
    this.flushTyping(k);
  }

  /** Put back what one `approve` replaced, except marks written after it. Returns the ids it left alone. */
  async undo(outcome: BulkOutcome): Promise<readonly string[]> {
    const seq = ++this.seq;
    this.bulkBusy++;
    this.emit(null);
    try {
      return await this.run(async () => {
        const res = await this.http(this.url("/api/reviews"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "restore", undo: outcome.undo }), signal: AbortSignal.timeout(SAVE_TIMEOUT) }).catch(() => {
          throw new Error("The review server did not answer.");
        });
        if (!res.ok) throw res.status === 410 ? new UndoExpired(await reason(res)) : new Error(await reason(res));
        const r = await understood(res, RestoreResult.parse);
        for (const [id, m] of Object.entries(r.marks)) {
          if (m) this.server.set(id, m);
          else this.server.delete(id);
        }
        this.settle(outcome.ids, seq);
        return r.skipped;
      });
    } finally {
      this.bulkBusy--;
      this.emit(null);
    }
  }
}

/** A failure that repeating the request can cure: the network, or the server having a problem. */
class Retryable extends Error {}

const NOT_UNDERSTOOD = "The server's answer was not understood (this page may be out of date).";
const sentence = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);

/** The body of an answer read as `parse` says. A body that is not that shape (a web page from a proxy, an answer in another version's format) is one plain sentence, never the parser's own text. */
async function understood<T>(res: Response, parse: (v: unknown) => T, wrap: (message: string) => Error = (m) => new Error(m)): Promise<T> {
  try {
    return parse(await res.json());
  } catch {
    throw wrap(NOT_UNDERSTOOD);
  }
}

/** The server's own sentence of an answer, when the body is `{error}`; null for any other body (a proxy's page). */
async function said(res: Response): Promise<string | null> {
  try {
    const e = ApiError.safeParse(JSON.parse(await res.text()));
    return e.success ? e.data.error : null;
  } catch {
    return null;
  }
}
const reason = async (res: Response): Promise<string> => (await said(res)) ?? `the server answered ${res.status}`;

/** The sentence for a refused write. A 5xx can be repeated; a 503 that names its cause (an unreadable store) cannot, so it says what to do; a 4xx says what is wrong. */
async function refusal(res: Response, o: Entry): Promise<Error> {
  const why = await said(res);
  if (res.status === 503 && why !== null) return new Error(`${sentence(why)} Fix the file, then reload the page; your words are kept here.`);
  if (res.status >= 500) return new Retryable(`The review server had a problem (${res.status})${why === null ? "." : `: ${sentence(why)}`} Try again.`);
  if (res.status === 413 || (res.status === 400 && o.want !== null && [...o.want.comment].length > MAX_COMMENT)) return new Error(TOO_LONG);
  if (res.status === 403 || res.status === 421) return new Error("This page is not allowed to save. Reload the page.");
  if (res.status === 404) return new Error("This is no longer in the plan.");
  return new Error(`The server refused this: ${why ?? `the server answered ${res.status}`}`);
}

/** The word for a verdict that is set. One vocabulary on every page. */
export const STATUS_LABEL: Readonly<Record<ReviewStatus, string>> = {
  approved: "Approved",
  change: "Change asked",
  question: "Question asked",
};
/** The button that sets it. */
export const STATUS_VERB: Readonly<Record<ReviewStatus, string>> = {
  approved: "Approve",
  change: "Ask for change",
  question: "Ask a question",
};
export const OUTDATED_LABEL = "Out of date";
export const OUTDATED_TEXT = "Out of date: changed since you reviewed";
