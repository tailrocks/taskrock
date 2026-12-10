// What happens to one verdict or comment on its way to the server, as a table: every state, every event, and where it goes. A pair that is not
// in the table is a mistake and throws, so a save can never end up somewhere nobody meant. The page's wording for each state is in ui.ts.

/** idle: nothing to save. typing: words are still being written. queued: waiting its turn. saving: on the wire. saved. failed: the network let it down (retry). rejected: the server refused it. conflict: the server holds a newer one. */
export type SaveState = "idle" | "typing" | "queued" | "saving" | "saved" | "failed" | "rejected" | "conflict";
export type SaveEvent =
  /** The owner stopped typing, or the delay ran out. */
  | "flush"
  /** The queue reached it and the request went out. */
  | "send"
  /** The server took it. */
  | "landed"
  /** No answer: the network. */
  | "network-failed"
  /** The server answered no, and trying again cannot change that. */
  | "refused"
  /** The server holds a newer one. */
  | "conflicted"
  /** The owner (or the page) tries a failed or conflicting one again. */
  | "retry"
  /** The page is going away: what is queued is sent with a request that outlives it. */
  | "sent-on-exit";

export const SAVE_STATES: readonly SaveState[] = ["idle", "typing", "queued", "saving", "saved", "failed", "rejected", "conflict"];
export const SAVE_EVENTS: readonly SaveEvent[] = ["flush", "send", "landed", "network-failed", "refused", "conflicted", "retry", "sent-on-exit"];

/** state -> event -> next state. */
export const SAVE_TABLE: Readonly<Record<SaveState, Readonly<Partial<Record<SaveEvent, Exclude<SaveState, "idle">>>>>> = {
  idle: {},
  typing: { flush: "queued" },
  queued: { send: "saving", "sent-on-exit": "saved" },
  saving: { landed: "saved", "network-failed": "failed", refused: "rejected", conflicted: "conflict" },
  saved: {},
  failed: { retry: "queued" },
  rejected: {},
  conflict: { retry: "queued" },
};

/** The state after `event`. No event leads back to idle: that is the absence of an entry. */
export function transition(state: SaveState, event: SaveEvent): Exclude<SaveState, "idle"> {
  const next = SAVE_TABLE[state][event];
  if (next === undefined) throw new Error(`a save cannot go from "${state}" on "${event}"`);
  return next;
}
