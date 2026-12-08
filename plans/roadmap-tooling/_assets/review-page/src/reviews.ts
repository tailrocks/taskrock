import { ApiError, BulkResult, RestoreResult, Review, ReviewMap, type ReviewStatus, type ReviewT } from "./schema";

// Review marks live on the server. This store is the one place that writes them:
//  - every write (a verdict, a comment, a removal, "Approve all", Undo) runs through one ordered queue, so a later
//    action always lands after an earlier one, and the newest intent for an id is what the server keeps;
//  - typing is debounced per id inside the store, and the verdict is read when the text is sent, never when typed;
//  - a comment typed before any verdict stays a draft: it is shown as "Not saved yet" until a verdict saves it;
//  - a save that failed is shown as failed and is not counted, until Retry or a later write supersedes it.

export type SaveState = "idle" | "typing" | "queued" | "saving" | "saved" | "failed";
export type LoadState = { readonly kind: "loading" } | { readonly kind: "ready" } | { readonly kind: "failed"; readonly error: string };

interface Pending {
  /** What the owner wants this id to hold; null removes the mark. */
  readonly mark: { readonly status: ReviewStatus; readonly comment: string } | null;
  /** Order of intent: a bulk write supersedes entries older than itself. */
  readonly seq: number;
  state: "queued" | "saving" | "saved" | "failed";
  error: string;
}

/** What one verdict count holds. `stale` marks are out of date: they are not counted in any verdict. */
export interface Tally {
  readonly total: number;
  readonly approved: number;
  readonly change: number;
  readonly question: number;
  readonly stale: number;
  /** Not reviewed, or out of date. */
  readonly left: number;
}

/** What "Approve all" did, from the marks the server held just before. */
export interface BulkOutcome {
  readonly ids: readonly string[];
  readonly undo: string;
  readonly created: number;
  readonly already: number;
  readonly replacedChange: number;
  readonly replacedQuestion: number;
  readonly replacedStale: number;
}

export interface StoreOptions {
  /** Where the API lives; "" for this page's origin. */
  readonly base?: string;
  /** How long typing waits before it saves, in ms. */
  readonly delay?: number;
  readonly fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const SAVE_TIMEOUT = 15_000;
const LOAD_TIMEOUT = 10_000;
const RETRY_STEPS = [2_000, 4_000, 8_000, 16_000, 30_000];

export class ReviewStore {
  load: LoadState = { kind: "loading" };
  private readonly server = new Map<string, ReviewT>();
  private readonly outbox = new Map<string, Pending>();
  private readonly drafts = new Map<string, string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<(id: string | null, verdict: boolean) => void>();
  private queue: Promise<void> = Promise.resolve();
  private seq = 0;
  private bulkBusy = 0;
  private loadTries = 0;
  private loadTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly base: string;
  private readonly delay: number;
  private readonly http: (url: string, init?: RequestInit) => Promise<Response>;

  constructor(private readonly ds: string, o: StoreOptions = {}) {
    this.base = o.base ?? "";
    this.delay = o.delay ?? 700;
    this.http = o.fetch ?? ((url, init) => fetch(url, init));
  }

  get online(): boolean {
    return this.load.kind === "ready";
  }
  private url(path: string): string {
    return `${this.base}${path}?ds=${encodeURIComponent(this.ds)}`;
  }

  /** Load the marks. On failure it tries again by itself, with growing pauses; `init()` again tries at once. */
  async init(): Promise<void> {
    clearTimeout(this.loadTimer);
    try {
      const res = await this.http(this.url("/api/reviews"), { cache: "no-store", signal: AbortSignal.timeout(LOAD_TIMEOUT) });
      if (!res.ok) throw new Error(await reason(res));
      const parsed = ReviewMap.parse(await res.json());
      this.server.clear();
      for (const [id, r] of Object.entries(parsed)) this.server.set(id, r);
      this.load = { kind: "ready" };
      this.loadTries = 0;
    } catch (e) {
      this.load = { kind: "failed", error: errText(e) };
      const wait = RETRY_STEPS[Math.min(this.loadTries, RETRY_STEPS.length - 1)] ?? 30_000;
      this.loadTries++;
      this.loadTimer = setTimeout(() => void this.init(), wait);
    }
    this.emit(null);
  }

  /** `verdict` is true when what counts for `id` (all ids, for null) may have changed; false for typing and save progress. */
  subscribe(fn: (id: string | null, verdict: boolean) => void): void {
    this.listeners.add(fn);
  }
  private emit(id: string | null, verdict = false): void {
    for (const fn of this.listeners) fn(id, verdict || id === null);
  }

  /** The owner's latest intent for `id`: a pending or failed write, else what the server holds. */
  get(id: string): ReviewT | null {
    const o = this.outbox.get(id);
    if (o && o.state !== "saved") return o.mark ? { ...o.mark, updatedAt: Date.now(), contentHash: "", outdated: false } : null;
    return this.server.get(id) ?? null;
  }
  /** What counts: like `get`, except a failed write counts as what the server still holds. */
  private counted(id: string): ReviewT | null {
    return this.outbox.get(id)?.state === "failed" ? (this.server.get(id) ?? null) : this.get(id);
  }
  /** The verdict that counts: null when there is no mark or the mark is out of date. */
  status(id: string): ReviewStatus | null {
    const r = this.get(id);
    return r && !r.outdated ? r.status : null;
  }
  /** The content changed since this mark was made. */
  isStale(id: string): boolean {
    return this.get(id)?.outdated === true;
  }
  /** Counts over `ids`; the one place that decides what counts as approved, asked, or left. */
  tally(ids: Iterable<string>): Tally {
    let total = 0;
    let approved = 0;
    let change = 0;
    let question = 0;
    let stale = 0;
    for (const id of ids) {
      total++;
      const r = this.counted(id);
      if (!r) continue;
      if (r.outdated) stale++;
      else if (r.status === "approved") approved++;
      else if (r.status === "change") change++;
      else question++;
    }
    return { total, approved, change, question, stale, left: total - approved - change - question };
  }
  saveState(id: string): { readonly state: SaveState; readonly error: string } {
    const o = this.outbox.get(id);
    if (this.timers.has(id)) return { state: "typing", error: "" };
    return o ? { state: o.state, error: o.error } : { state: "idle", error: "" };
  }
  /** Ids with a mark, for summaries. */
  marked(): [string, ReviewT][] {
    const out: [string, ReviewT][] = [];
    for (const id of new Set([...this.server.keys(), ...this.outbox.keys()])) {
      const r = this.get(id);
      if (r) out.push([id, r]);
    }
    return out;
  }
  failedCount(): number {
    return [...this.outbox.values()].filter((o) => o.state === "failed").length;
  }
  busyCount(): number {
    return [...this.outbox.values()].filter((o) => o.state === "queued" || o.state === "saving").length + this.timers.size + this.bulkBusy;
  }

  /** The comment as typed so far; undefined when nothing was typed since the page loaded. */
  draft(id: string): string | undefined {
    return this.drafts.get(id);
  }
  /** Text the owner typed that no write holds yet: typed without a verdict, or typed on an out-of-date mark. */
  unsavedDraft(id: string): boolean {
    const d = this.drafts.get(id);
    return d !== undefined && d.trim() !== "" && this.status(id) === null && !this.timers.has(id);
  }

  /** Typing: saves after a pause, with the verdict the mark has when the text is sent. Without a verdict it stays a draft. */
  setComment(id: string, text: string): void {
    this.drafts.set(id, text);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    if (this.online && this.status(id) !== null) this.timers.set(id, setTimeout(() => this.flush(id), this.delay));
    this.emit(id);
  }
  private flush(id: string): void {
    this.timers.delete(id);
    const status = this.status(id);
    const text = this.drafts.get(id);
    if (status === null || text === undefined) return this.emit(id);
    this.enqueue(id, { status, comment: text });
  }
  /** Save a verdict with the comment typed so far, or the comment the mark already has. */
  setVerdict(id: string, status: ReviewStatus): void {
    if (!this.online) return;
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.enqueue(id, { status, comment: this.drafts.get(id) ?? this.get(id)?.comment ?? "" });
  }
  /** "Still true": give an out-of-date mark again, as it is, on today's content. */
  confirm(id: string): void {
    const m = this.get(id);
    if (m) this.setVerdict(id, m.status);
  }
  clear(id: string): void {
    if (!this.online) return;
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.drafts.delete(id);
    this.enqueue(id, null);
  }
  retry(id: string): void {
    const o = this.outbox.get(id);
    if (!o || o.state !== "failed") return;
    o.state = "queued";
    o.error = "";
    this.emit(id, true);
    this.run(() => this.send(id));
  }
  retryAll(): void {
    for (const id of [...this.outbox.keys()]) this.retry(id);
  }

  /** The page is going away: send what is typed and queued now, with requests that outlive the page. */
  flushOnExit(): void {
    for (const [id, t] of this.timers) {
      clearTimeout(t);
      this.timers.delete(id);
      const status = this.status(id);
      const text = this.drafts.get(id);
      if (status !== null && text !== undefined) this.outbox.set(id, { mark: { status, comment: text }, seq: ++this.seq, state: "queued", error: "" });
    }
    for (const [id, o] of this.outbox) if (o.state === "queued") void this.request(id, o.mark, true).catch(() => undefined);
  }

  private enqueue(id: string, mark: Pending["mark"]): void {
    this.outbox.set(id, { mark, seq: ++this.seq, state: "queued", error: "" });
    this.emit(id, true);
    this.run(() => this.send(id));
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

  private request(id: string, mark: Pending["mark"], keepalive = false): Promise<Response> {
    const url = this.url(`/api/reviews/${encodeURIComponent(id)}`);
    const signal = keepalive ? null : AbortSignal.timeout(SAVE_TIMEOUT);
    return mark ? this.http(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(mark), keepalive, signal }) : this.http(url, { method: "DELETE", keepalive, signal });
  }

  /** Send the newest intent for `id`, if it still waits. Older jobs for the same id find nothing to do. */
  private async send(id: string): Promise<void> {
    const o = this.outbox.get(id);
    if (!o || o.state !== "queued") return;
    o.state = "saving";
    this.emit(id);
    try {
      const res = await this.request(id, o.mark).catch(() => {
        throw new Error("the review server did not answer");
      });
      if (!res.ok) throw new Error(await reason(res));
      if (o.mark) this.server.set(id, Review.parse(await res.json()));
      else this.server.delete(id);
      if (this.outbox.get(id) === o) o.state = "saved";
    } catch (e) {
      if (this.outbox.get(id) === o) {
        o.state = "failed";
        o.error = errText(e);
        return this.emit(id, true);
      }
    }
    this.emit(id);
  }

  private async post(body: unknown): Promise<unknown> {
    const res = await this.http(this.url("/api/reviews"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(SAVE_TIMEOUT) }).catch(() => {
      throw new Error("the review server did not answer");
    });
    if (!res.ok) throw new Error(await reason(res));
    return res.json();
  }

  /** After a bulk write: entries older than it are superseded, whatever their state. */
  private settle(ids: Iterable<string>, seq: number): void {
    for (const id of ids) {
      const o = this.outbox.get(id);
      if (o && o.seq < seq) this.outbox.delete(id);
    }
  }

  isBulkBusy(): boolean {
    return this.bulkBusy > 0;
  }

  /** Approve every id at once, after every earlier write. Comments stay. The answer says what each id held before. */
  async approveAll(ids: readonly string[]): Promise<BulkOutcome> {
    if (!this.online) throw new Error("your reviews could not be loaded");
    for (const id of ids) if (this.timers.has(id)) this.flush(id);
    const seq = ++this.seq;
    this.bulkBusy++;
    this.emit(null);
    try {
      return await this.run(async () => {
        const r = BulkResult.parse(await this.post({ op: "set", ids, status: "approved" }));
        for (const [id, m] of Object.entries(r.marks)) this.server.set(id, m);
        this.settle(ids, seq);
        const unique = [...new Set(ids)];
        let created = 0;
        let already = 0;
        let replacedChange = 0;
        let replacedQuestion = 0;
        let replacedStale = 0;
        for (const id of unique) {
          const prev = r.previous[id] ?? null;
          if (!prev) created++;
          else if (prev.outdated) replacedStale++;
          else if (prev.status === "approved") already++;
          else if (prev.status === "change") replacedChange++;
          else replacedQuestion++;
        }
        return { ids: unique, undo: r.undo, created, already, replacedChange, replacedQuestion, replacedStale };
      });
    } finally {
      this.bulkBusy--;
      this.emit(null);
    }
  }

  /** Put back exactly the marks one `approveAll` replaced. */
  async undo(outcome: BulkOutcome): Promise<void> {
    const seq = ++this.seq;
    this.bulkBusy++;
    this.emit(null);
    try {
      await this.run(async () => {
        const r = RestoreResult.parse(await this.post({ op: "restore", undo: outcome.undo }));
        for (const [id, m] of Object.entries(r.marks)) {
          if (m) this.server.set(id, m);
          else this.server.delete(id);
        }
        this.settle(outcome.ids, seq);
      });
    } finally {
      this.bulkBusy--;
      this.emit(null);
    }
  }
}

async function reason(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const e = ApiError.safeParse(JSON.parse(text));
    if (e.success) return e.data.error;
  } catch {
    /* not JSON */
  }
  return `the server answered ${res.status}`;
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
