import { BulkResult, RestoreResult, Review, ReviewMap, type ReviewStatus, type ReviewT } from "./schema";

export type SaveState = "idle" | "queued" | "saving" | "saved" | "failed";
interface Pending {
  mark: ReviewT | null;
  state: Exclude<SaveState, "idle">;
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
  readonly previous: Readonly<Record<string, Omit<ReviewT, "outdated"> | null>>;
  readonly created: number;
  readonly already: number;
  readonly replacedChange: number;
  readonly replacedQuestion: number;
  readonly replacedStale: number;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// Review marks live on the server (reviews.json). Edits go through an outbox so the
// UI answers at once and still reports Saving, Saved or Not saved (with Retry) honestly.
export class ReviewStore {
  constructor(private readonly ds: string) {}
  private url(path: string): string {
    return `${path}${path.includes("?") ? "&" : "?"}ds=${encodeURIComponent(this.ds)}`;
  }
  private markUrl(id: string): string {
    return this.url(`/api/reviews/${encodeURIComponent(id)}`);
  }
  online = false;
  loadError = "";
  private readonly server = new Map<string, ReviewT>();
  private readonly outbox = new Map<string, Pending>();
  private readonly drafts = new Map<string, string>();
  private readonly listeners = new Set<(id: string | null) => void>();
  private pumping = false;

  async init(): Promise<void> {
    try {
      const res = await fetch(this.url("/api/reviews"), { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const parsed = ReviewMap.parse(await res.json());
      this.server.clear();
      for (const [id, r] of Object.entries(parsed)) this.server.set(id, r);
      this.online = true;
      this.loadError = "";
    } catch (e) {
      this.online = false;
      this.loadError = errText(e);
    }
    this.emit(null);
  }

  subscribe(fn: (id: string | null) => void): void {
    this.listeners.add(fn);
  }
  private emit(id: string | null): void {
    for (const fn of this.listeners) fn(id);
  }

  get(id: string): ReviewT | null {
    const o = this.outbox.get(id);
    return o ? o.mark : (this.server.get(id) ?? null);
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
      const r = this.get(id);
      if (!r) continue;
      if (r.outdated) stale++;
      else if (r.status === "approved") approved++;
      else if (r.status === "change") change++;
      else question++;
    }
    return { total, approved, change, question, stale, left: total - approved - change - question };
  }
  saveState(id: string): { state: SaveState; error: string } {
    const o = this.outbox.get(id);
    return o ? { state: o.state, error: o.error } : { state: "idle", error: "" };
  }
  /** Ids with a mark, for summaries. */
  marked(): [string, ReviewT][] {
    const ids = new Set([...this.server.keys(), ...this.outbox.keys()]);
    const out: [string, ReviewT][] = [];
    for (const id of ids) {
      const r = this.get(id);
      if (r) out.push([id, r]);
    }
    return out;
  }
  failedCount(): number {
    return [...this.outbox.values()].filter((o) => o.state === "failed").length;
  }
  busyCount(): number {
    return [...this.outbox.values()].filter((o) => o.state === "queued" || o.state === "saving").length;
  }

  draft(id: string): string | undefined {
    return this.drafts.get(id);
  }
  setDraft(id: string, text: string): void {
    this.drafts.set(id, text);
  }

  save(id: string, status: ReviewStatus, comment: string): void {
    if (!this.online) return;
    this.enqueue(id, { status, comment, updatedAt: Date.now(), contentHash: "", outdated: false });
  }
  clear(id: string): void {
    if (!this.online) return;
    this.drafts.delete(id);
    this.enqueue(id, null);
  }
  retry(id: string): void {
    const o = this.outbox.get(id);
    if (!o || o.state !== "failed") return;
    o.state = "queued";
    o.error = "";
    this.emit(id);
    void this.pump();
  }
  retryAll(): void {
    for (const id of [...this.outbox.keys()]) this.retry(id);
  }

  private enqueue(id: string, mark: ReviewT | null): void {
    this.outbox.set(id, { mark, state: "queued", error: "" });
    this.emit(id);
    void this.pump();
  }

  private async send(id: string, mark: ReviewT | null): Promise<void> {
    let res: Response;
    try {
      res = await fetch(this.markUrl(id), mark ? { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: mark.status, comment: mark.comment, updatedAt: mark.updatedAt }) } : { method: "DELETE" });
    } catch {
      throw new Error("the review server is unreachable");
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
    if (mark) this.server.set(id, Review.parse(await res.json()));
    else this.server.delete(id);
  }

  private async post(body: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(this.url("/api/reviews"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      throw new Error("the review server is unreachable");
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
    return res.json();
  }

  /** Forget local edits the server has already taken, so the server's answer shows. */
  private settle(ids: Iterable<string>): void {
    for (const id of ids) if (this.outbox.get(id)?.state === "saved") this.outbox.delete(id);
  }

  /** Approve every id at once. The server answers with what each held before, which is what Undo needs. */
  async approveAll(ids: readonly string[]): Promise<BulkOutcome> {
    if (!this.online) throw new Error("the review server is unreachable");
    const wasStale = new Set(ids.filter((id) => this.isStale(id)));
    const r = BulkResult.parse(await this.post({ op: "set", ids, status: "approved", comment: "" }));
    for (const [id, m] of Object.entries(r.marks)) this.server.set(id, m);
    this.settle(ids);
    let created = 0;
    let already = 0;
    let replacedChange = 0;
    let replacedQuestion = 0;
    let replacedStale = 0;
    for (const id of ids) {
      const prev = r.previous[id] ?? null;
      if (!prev) created++;
      else if (wasStale.has(id)) replacedStale++;
      else if (prev.status === "approved") already++;
      else if (prev.status === "change") replacedChange++;
      else replacedQuestion++;
    }
    this.emit(null);
    return { ids, previous: r.previous, created, already, replacedChange, replacedQuestion, replacedStale };
  }

  /** Put back exactly the marks `approveAll` replaced. */
  async undo(outcome: BulkOutcome): Promise<void> {
    const r = RestoreResult.parse(await this.post({ op: "restore", previous: outcome.previous }));
    for (const [id, m] of Object.entries(r.marks)) {
      if (m) this.server.set(id, m);
      else this.server.delete(id);
    }
    this.settle(outcome.ids);
    this.emit(null);
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      for (;;) {
        const next = [...this.outbox].find(([, o]) => o.state === "queued");
        if (!next) break;
        const [id, o] = next;
        o.state = "saving";
        this.emit(id);
        try {
          await this.send(id, o.mark);
          if (this.outbox.get(id) === o) o.state = "saved";
        } catch (e) {
          if (this.outbox.get(id) === o) {
            o.state = "failed";
            o.error = errText(e);
          }
        }
        this.emit(id);
      }
    } finally {
      this.pumping = false;
    }
  }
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
