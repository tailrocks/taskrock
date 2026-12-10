// What the API handlers share: the stores, the undo tokens and answered bulk requests, and how a stored mark is shown to the page.
import type { Dataset } from "../config";
import type { Loaded } from "../data";
import type { ReplyEntry } from "../replies";
import type { FileStore } from "../store";
import { json } from "../http";
import type { ReviewT, StoredAskT, StoredMarkT } from "../../src/schema";

/** The request in hand: the Request, its URL, the plan it is about and that plan's data. */
export interface Call {
  readonly req: Request;
  readonly url: URL;
  readonly ds: Dataset;
  readonly data: Loaded;
}

export interface Api {
  readonly log: (msg: string) => void;
  readonly storeOf: (ds: Dataset) => FileStore;
  readonly undos: Map<string, Undo>;
  readonly done: Map<string, Done>;
}

export const UNDO_TTL = 30 * 60 * 1000;
/** Undo tokens kept, each with the marks it replaced: few, because the owner undoes the last one or two. */
export const UNDO_KEEP = 20;

// ---- undo: "Approve" hands back a one-time token. It remembers what each id held before and what the bulk wrote, so Undo puts
// back only the marks the bulk still owns: a mark written after it stays.
export interface Undo {
  readonly ds: string;
  readonly at: number;
  readonly previous: Readonly<Record<string, StoredMarkT | null>>;
  readonly wrote: Readonly<Record<string, { readonly updatedAt: number; readonly contentHash: string }>>;
}
/** A bulk request that was answered, kept for a while so a repeat of the same `opId` gets the same answer and token. */
export interface Done {
  readonly ds: string;
  readonly at: number;
  /** A hash of the request body: the same `opId` with another body is a mistake, not a repeat. */
  readonly body: string;
  readonly answer: Promise<Response>;
}

export type Put = { readonly kind: "stored"; readonly stored: StoredMarkT } | { readonly kind: "conflict"; readonly cur: StoredMarkT | undefined };
export type Del = { readonly kind: "gone" } | { readonly kind: "unknown" } | { readonly kind: "conflict"; readonly cur: StoredMarkT | undefined };

/** An agent's answer under a question, as the page sees it: only a question has one, and it is marked stale when it answers an earlier wording (another `updatedAt`). */
export const replyOf = (m: { readonly status: string; readonly updatedAt: number }, r: ReplyEntry | undefined): ReviewT["reply"] =>
  r && m.status === "question" ? { text: r.text, by: r.by, at: r.at, stale: r.to !== m.updatedAt } : null;

/** The next change time for a mark: now, and always later than the one it replaces. */
export const stampAfter = (prev: number | undefined): number => Math.max(Date.now(), (prev ?? 0) + 1);

/** A stored mark as the page sees it: out of date when its issue hashes differently now; an orphan when the issue left the plan. */
export const flag = (m: StoredMarkT, hashes: ReadonlyMap<string, string>, id: string, replies?: ReadonlyMap<string, ReplyEntry>): ReviewT => {
  const now = hashes.get(id);
  // The text the owner read stays on the server (it is read through /api/changes); the page only learns that there is one.
  const { seenText, hasSeen: _kept, ...rest } = m;
  return { ...rest, outdated: now !== undefined && now !== m.contentHash, orphan: now === undefined, reply: replyOf(m, replies?.get(id)), hasSeen: m.hasSeen || seenText !== "" };
};

/** The page worked from an old copy: say what the server holds now and write nothing. */
export const conflict = (message: string, id: string, hashes: ReadonlyMap<string, string>, current: StoredMarkT | undefined): Response => json({ error: message, current: { hash: hashes.get(id) ?? "", mark: current ? flag(current, hashes, id) : null } }, 409);
/** The same for a part or task group: the ask the server holds now. */
export const askConflict = (current: StoredAskT | undefined): Response => json({ error: SOMEONE_ASK, current: { hash: "", mark: null, ask: current ? { ...current, reply: null } : null } }, 409);
const SOMEONE_ASK = "Someone else saved a different request for this part since you opened it.";
export const CHANGED = "This changed since you opened it. What you see now is the current version.";
export const SOMEONE = "Someone else saved a different review for this item since you opened it.";
