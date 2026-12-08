// The review store against a scripted network: failures the real server will not produce on demand.
import { describe, expect, test } from "bun:test";
import { ReviewStore, type StoreOptions } from "../src/reviews";

const A = "p/T-1";
const HASH = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const mark = (o: { status?: string; comment?: string; updatedAt?: number; outdated?: boolean; contentHash?: string } = {}): Record<string, unknown> => ({ status: "approved", comment: "", updatedAt: 1, contentHash: HASH, outdated: false, orphan: false, ...o });
const reply = (marks: Record<string, unknown> = {}, asks: Record<string, unknown> = {}): { status: number; body: unknown } => ({ status: 200, body: { marks, asks } });
type Step = { status: number; body?: unknown; text?: string; headers?: Record<string, string> } | "down";

/** A network that answers each request from a script, in order, and remembers what was asked. */
function net(script: Step[]): { fetch: (u: string, init?: RequestInit) => Promise<Response>; seen: { method: string; url: string; body: unknown; ifNoneMatch: string | null }[] } {
  const seen: { method: string; url: string; body: unknown; ifNoneMatch: string | null }[] = [];
  return {
    seen,
    fetch: async (u, init) => {
      seen.push({ method: init?.method ?? "GET", url: u, body: typeof init?.body === "string" ? JSON.parse(init.body) : null, ifNoneMatch: new Headers(init?.headers).get("if-none-match") });
      const step = script.shift();
      if (!step || step === "down") throw new TypeError("Failed to fetch");
      if (step.text !== undefined) return new Response(step.text, { status: step.status, headers: { "content-type": "text/html" } });
      if (step.status === 304) return new Response(null, { status: 304, ...(step.headers ? { headers: step.headers } : {}) });
      return step.status === 204 ? new Response(null, { status: 204 }) : Response.json(step.body ?? {}, { status: step.status, ...(step.headers ? { headers: step.headers } : {}) });
    },
  };
}
async function ready(script: Step[], marks: Record<string, unknown> = {}, storage?: StoreOptions["storage"]): Promise<{ store: ReviewStore; n: ReturnType<typeof net> }> {
  const n = net([reply(marks), ...script]);
  const store = new ReviewStore("ds", { base: "http://x", delay: 5, fetch: n.fetch, hashOf: () => HASH, ...(storage ? { storage } : {}) });
  await store.init();
  return { store, n };
}
/** A session storage in memory; `blocked` makes every use throw, as a browser with storage turned off does. */
function memory(blocked = false): NonNullable<StoreOptions["storage"]> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  const no = (): never => {
    throw new Error("storage is blocked");
  };
  return { data, getItem: blocked ? no : (k) => data.get(k) ?? null, setItem: blocked ? no : (k, v) => void data.set(k, v), removeItem: blocked ? no : (k) => void data.delete(k) };
}
const NEW = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const settle = (): Promise<void> => Bun.sleep(40);

describe("a write the server refuses", () => {
  test("a 400 on a long comment says so in one sentence, is not retried, and keeps the words", async () => {
    const { store, n } = await ready([{ status: 400, body: { error: "the body must be ..." } }]);
    store.setComment(A, "x".repeat(10_001));
    await settle();
    const s = store.saveState(A);
    expect(s.state).toBe("rejected");
    expect(s.error).toBe("This comment is too long (limit 10,000).");
    // Nothing a new try can send, but the toast still needs a way in to it.
    expect(store.retryableCount()).toBe(0);
    expect(store.firstProblem()).toEqual({ kind: "mark", id: A });
    store.retryAll();
    await settle();
    expect(n.seen.filter((r) => r.method === "PUT").length).toBe(1);
    expect(store.get(A)).toMatchObject({ kind: "pending", comment: "x".repeat(10_001) });
  });
  test("a 5xx can be repeated: it is failed, with the server's own sentence and Retry, and Retry sends it again", async () => {
    const { store, n } = await ready([{ status: 502, body: { error: "the disk is full" } }, { status: 200, body: mark({ status: "question", comment: "hi" }) }]);
    store.setComment(A, "hi");
    await settle();
    expect(store.saveState(A)).toMatchObject({ state: "failed", error: "The review server had a problem (502): the disk is full. Try again." });
    expect(store.retryableCount()).toBe(1);
    expect(store.firstProblem()).toEqual({ kind: "mark", id: A });
    store.retryAll();
    await settle();
    expect(store.saveState(A).state).toBe("saved");
    expect(store.retryableCount()).toBe(0);
    expect(store.firstProblem()).toBeNull();
    expect(n.seen.filter((r) => r.method === "PUT").length).toBe(2);
  });
  test("403, 404 and other 4xx each get their own sentence and no Retry", async () => {
    for (const [status, text] of [[403, /not allowed to save/], [404, /no longer in the plan/], [418, /The server refused this/]] as const) {
      const { store } = await ready([{ status, body: { error: "nope" } }]);
      store.setVerdict(A, "approved");
      await settle();
      expect(store.saveState(A).state).toBe("rejected");
      expect(store.saveState(A).error).toMatch(text);
    }
  });
});

describe("a write the server cannot take or the page cannot read", () => {
  test("R-3: a 503 with the server's sentence (a store that cannot be read) is not retryable, says what to do, and keeps the words", async () => {
    const said = "Reviews cannot be read or saved: the review store is not valid JSON (Unexpected end). The file was left as it is.";
    const { store, n } = await ready([{ status: 503, body: { error: said } }]);
    store.setComment(A, "my long words");
    await settle();
    const s = store.saveState(A);
    expect(s.state).toBe("rejected");
    expect(s.error).toContain(said);
    expect(s.error).toContain("your words are kept here");
    store.retryAll();
    await settle();
    expect(n.seen.filter((r) => r.method === "PUT").length).toBe(1);
    expect(store.get(A)).toMatchObject({ kind: "pending", comment: "my long words" });
  });
  test("R-3: a 200 that is a web page says the answer was not understood, keeps the words with Retry, and shows no parser text", async () => {
    const { store } = await ready([{ status: 200, text: "<html><body>Sign in to the network</body></html>" }]);
    store.setComment(A, "words");
    await settle();
    const s = store.saveState(A);
    expect(s.state).toBe("failed");
    expect(s.error).toContain("not understood");
    expect(s.error).toContain("may be out of date");
    expect(s.error).not.toContain("Unexpected token");
    expect(store.get(A)).toMatchObject({ kind: "pending", comment: "words" });
  });
  test("R-3: a 200 whose JSON has the wrong shape shows no schema error array", async () => {
    const { store } = await ready([{ status: 200, body: { status: 7 } }]);
    store.setComment(A, "words");
    await settle();
    expect(store.saveState(A).state).toBe("failed");
    expect(store.saveState(A).error).not.toContain("[");
    expect(store.saveState(A).error).toContain("not understood");
  });
  test("R-3: an Approve answered with a page that is not the expected JSON says so and asks to look again", async () => {
    const { store } = await ready([{ status: 200, text: "<html></html>" }, reply()]);
    const err = await store.approve([A]).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: "BulkError", kind: "unknown" });
    expect(err instanceof Error ? err.message : "").toContain("not understood");
  });
});

describe("a 409", () => {
  test("someone else saved: their version shows, the owner's words stay in the outbox, and the page does not claim a save", async () => {
    const theirs = mark({ status: "question", comment: "theirs", updatedAt: 9 });
    const { store } = await ready([{ status: 409, body: { error: "x", current: { hash: HASH, mark: theirs } } }]);
    store.setComment(A, "mine");
    await settle();
    expect(store.saveState(A).state).toBe("conflict");
    expect(store.saveState(A).error).toContain("changed somewhere else");
    expect(store.status(A)).toBe("question");
    expect(store.get(A)).toMatchObject({ kind: "pending", comment: "mine" });
    expect(store.failedCount()).toBe(1);
    expect(store.retryableCount()).toBe(0);
  });
  test("a refused bulk says nothing was approved, and asks for a reload only when the text changed", async () => {
    const { store } = await ready([{ status: 409, body: { error: "2 items changed since you opened them. Nothing was approved.", changed: ["a", "b"], reason: "text" } }, reply()]);
    await expect(store.approve([A])).rejects.toThrow(/Nothing was approved. Reload the page to see the new text/);
    const other = await ready([{ status: 409, body: { error: "1 item was reviewed by someone else since you opened it. Nothing was approved.", changed: [A], reason: "marks" } }, reply()]);
    const err = await other.store.approve([A]).catch((e: unknown) => e);
    expect(err instanceof Error ? err.message : "").toContain("The page shows them as they are now.");
    expect(err instanceof Error ? err.message : "").not.toContain("Reload");
    expect(err).toMatchObject({ kind: "moved" });
  });
});

describe("a part's Approve while the part has an open request (R5-23)", () => {
  const ASK = { status: "change", comment: "Move this after Alpha.", updatedAt: 4, reply: null };
  async function withAsk(asks: Record<string, unknown>, script: Step[] = []): Promise<{ store: ReviewStore; n: ReturnType<typeof net> }> {
    const n = net([reply({}, asks), ...script]);
    const store = new ReviewStore("ds", { base: "http://x", delay: 5, fetch: n.fetch, hashOf: () => HASH });
    await store.init();
    return { store, n };
  }
  test("the bulk approve of that part is refused with one sentence, kind refused, and nothing is sent", async () => {
    const { store, n } = await withAsk({ "wave/W1": ASK });
    const err = await store.approve([A], "op-held0001", false, "wave/W1").catch((e: unknown) => e);
    expect(err).toMatchObject({ name: "BulkError", kind: "refused", message: "Resolve your request first." });
    expect(n.seen.filter((r) => r.method === "POST")).toEqual([]);
    expect(store.isBulkBusy()).toBe(false);
  });
  test("a question holds the part the same way, and a request on another part holds nothing", async () => {
    const q = await withAsk({ "wave/W1": { ...ASK, status: "question" } });
    await expect(q.store.approve([A], "op-held0002", false, "wave/W1")).rejects.toThrow("Resolve your request first.");
    const other = await withAsk({ "wave/W2": ASK }, [{ status: 200, body: { marks: { [A]: mark() }, skipped: {}, previous: { [A]: null }, unchanged: 0, undo: "tok" } }, reply()]);
    const out = await other.store.approve([A], "op-held0003", false, "wave/W1");
    expect(out.created).toBe(1);
  });
  test("once the request is taken back, the part can be approved, and taking it back wrote no approval", async () => {
    const { store, n } = await withAsk({ "wave/W1": ASK }, [{ status: 204 }, { status: 200, body: { marks: { [A]: mark() }, skipped: {}, previous: { [A]: null }, unchanged: 0, undo: "tok" } }, reply()]);
    store.clearAsk("wave/W1");
    await settle();
    expect(store.askLookup("wave/W1")).toBeNull();
    expect(n.seen.filter((r) => r.method === "POST")).toEqual([]);
    expect(store.marked()).toEqual([]);
    expect((await store.approve([A], "op-held0004", false, "wave/W1")).created).toBe(1);
  });
});

describe("a bulk whose answer is lost", () => {
  test("it says the save may not have happened, reloads the marks, and a repeat with the same opId is allowed", async () => {
    const { store, n } = await ready(["down", reply({ [A]: mark({ updatedAt: 5 }) })]);
    const err = await store.approve([A], "op-lost0001").catch((e: unknown) => e);
    expect(err).toMatchObject({ name: "BulkError", kind: "unknown", opId: "op-lost0001" });
    expect(err instanceof Error ? err.message : "").toContain("may not have been saved");
    // The reload found the mark the server did write.
    expect(store.status(A)).toBe("approved");
    expect(n.seen.at(-1)?.method).toBe("GET");
    expect(n.seen.find((r) => r.method === "POST")?.body).toMatchObject({ op: "approve", opId: "op-lost0001", seen: { [A]: HASH } });
  });
});

describe("leaving and coming back", () => {
  test("pagehide sends what waits and counts it as sent; pageshow looks again", async () => {
    const { store, n } = await ready([{ status: 200, body: mark({ status: "question", comment: "last words" }) }, reply({ [A]: mark({ status: "question", comment: "last words", updatedAt: 3 }) })]);
    store.setComment(A, "last words");
    expect(store.busyCount()).toBe(1);
    store.flushOnExit();
    expect(store.busyCount()).toBe(0);
    expect(n.seen.filter((r) => r.method === "PUT").length).toBe(1);
    await store.refresh(true);
    expect(store.get(A)).toMatchObject({ kind: "saved" });
  });
  test("a tab that becomes visible looks again, at most once every five seconds, and a failed look keeps what is shown", async () => {
    const { store, n } = await ready([reply({ [A]: mark({ status: "change" }) }), "down"]);
    await store.refresh();
    expect(store.status(A)).toBeNull();
    const before = n.seen.length;
    await store.refresh(true);
    expect(store.status(A)).toBe("change");
    await store.refresh(true);
    expect(store.load.kind).toBe("ready");
    expect(store.status(A)).toBe("change");
    expect(n.seen.length).toBe(before + 2);
  });
});

describe("what a count sees", () => {
  test("a pending verdict counts while it is on its way and stops counting when it fails", async () => {
    const { store } = await ready(["down"]);
    store.setVerdict(A, "approved");
    expect(store.markLookup(A)).toMatchObject({ status: "approved", outdated: false });
    await settle();
    expect(store.saveState(A).state).toBe("failed");
    expect(store.markLookup(A)).toBeNull();
  });
  test("words typed on an out-of-date approval save as a question and do not renew it", async () => {
    const { store, n } = await ready([{ status: 200, body: mark({ status: "question", comment: "still?", updatedAt: 2 }) }], { [A]: mark({ outdated: true }) });
    store.setComment(A, "still?");
    await settle();
    expect(n.seen.find((r) => r.method === "PUT")?.body).toMatchObject({ status: "question", comment: "still?", seen: HASH, base: 1 });
  });
  test("an ask is its own thing: its state counts for its group and not for an issue of the same id", async () => {
    const { store } = await ready([{ status: 200, body: { status: "question", comment: "why", updatedAt: 4, reply: null } }]);
    store.setAskComment(A, "why");
    store.setAsk(A, "question");
    await settle();
    expect(store.askLookup(A)).toBe("question");
    expect(store.markLookup(A)).toBeNull();
    expect(store.getAsk(A)?.kind).toBe("saved");
  });
});

describe("the plan changes while the owner is writing", () => {
  test("R-4: the words are saved again against the new text, with no reload and no second click", async () => {
    const { store, n } = await ready([{ status: 409, body: { error: "x", current: { hash: NEW, mark: null } } }, { status: 200, body: mark({ status: "change", comment: "split it", contentHash: NEW, updatedAt: 5 }) }]);
    store.setVerdict(A, "change");
    store.setComment(A, "split it");
    await settle();
    const puts = n.seen.filter((r) => r.method === "PUT");
    expect(puts.map((p) => (p.body as { seen: string }).seen)).toEqual([HASH, NEW]);
    expect(puts[1]?.body).toMatchObject({ status: "change", comment: "split it" });
    expect(store.saveState(A).state).toBe("saved");
    expect(store.status(A)).toBe("change");
  });
  test("R-4: an approval is never renewed on text nobody read: it is refused with one sentence, and the note stays", async () => {
    const { store, n } = await ready([{ status: 409, body: { error: "x", current: { hash: NEW, mark: null } } }]);
    store.put(A, "approved", "looks fine");
    await settle();
    expect(store.saveState(A).state).toBe("rejected");
    expect(store.saveState(A).error).toContain("approve it again");
    expect(store.saveState(A).error).not.toContain("Reload");
    expect(n.seen.filter((r) => r.method === "PUT").length).toBe(1);
    expect(store.get(A)).toMatchObject({ kind: "pending", comment: "looks fine" });
  });
  test("R-4: Keep mine after the new text and then another writer sends the new hash and the other version's time, so it cannot loop", async () => {
    const theirs = mark({ status: "question", comment: "theirs", updatedAt: 9, contentHash: NEW });
    const { store, n } = await ready([
      { status: 409, body: { error: "x", current: { hash: NEW, mark: null } } },
      { status: 409, body: { error: "x", current: { hash: NEW, mark: theirs } } },
      { status: 200, body: mark({ status: "change", comment: "mine", contentHash: NEW, updatedAt: 10 }) },
    ]);
    store.setVerdict(A, "change");
    store.setComment(A, "mine");
    await settle();
    expect(store.saveState(A).state).toBe("conflict");
    store.retry(A);
    await settle();
    const puts = n.seen.filter((r) => r.method === "PUT").map((p) => p.body as { seen: string; base: number | null });
    expect(puts.map((p) => p.seen)).toEqual([HASH, NEW, NEW]);
    expect(puts[2]?.base).toBe(9);
    expect(store.saveState(A).state).toBe("saved");
  });
});

describe("Retry only repeats what failed on the network or clashed (R5-22)", () => {
  test("on a save that is typing, saved or refused, Retry does nothing: no request, no error, the state stays", async () => {
    const { store, n } = await ready([{ status: 400, body: { error: "the body must be ..." } }, { status: 200, body: mark({ status: "question", comment: "hi", updatedAt: 2 }) }]);
    store.setComment(A, "x".repeat(10_001));
    store.retry(A);
    expect(store.saveState(A).state).toBe("typing");
    await settle();
    expect(store.saveState(A).state).toBe("rejected");
    expect(() => store.retry(A)).not.toThrow();
    expect(store.saveState(A).state).toBe("rejected");
    store.discard(A);
    store.setVerdict(A, "question");
    store.setComment(A, "hi");
    await settle();
    expect(store.saveState(A).state).toBe("saved");
    expect(() => store.retry(A)).not.toThrow();
    expect(() => store.retryAll()).not.toThrow();
    expect(store.saveState(A).state).toBe("saved");
    expect(n.seen.filter((r) => r.method === "PUT").length).toBe(2);
  });
  test("a retry by hand after the text changed and the network then failed sends the new text's hash, not the one the words were first written against", async () => {
    const { store, n } = await ready([{ status: 409, body: { error: "x", current: { hash: NEW, mark: null } } }, "down", { status: 200, body: mark({ status: "change", comment: "split it", contentHash: NEW, updatedAt: 5 }) }]);
    store.setVerdict(A, "change");
    store.setComment(A, "split it");
    await settle();
    expect(store.saveState(A).state).toBe("failed");
    store.retry(A);
    await settle();
    expect(n.seen.filter((r) => r.method === "PUT").map((p) => (p.body as { seen: string }).seen)).toEqual([HASH, NEW, NEW]);
    expect(store.saveState(A).state).toBe("saved");
  });
});

describe("words that could not be saved survive a reload of the page", () => {
  test("R-4: a failed save is kept in session storage, and a new store restores it as an unsaved entry with Retry", async () => {
    const storage = memory();
    const first = await ready(["down"], {}, storage);
    first.store.setVerdict(A, "change");
    first.store.setComment(A, "words I cannot lose");
    await settle();
    expect(first.store.saveState(A).state).toBe("failed");
    expect(storage.data.size).toBe(1);
    const second = await ready([{ status: 200, body: mark({ status: "change", comment: "words I cannot lose", updatedAt: 3 }) }], {}, storage);
    expect(second.store.get(A)).toMatchObject({ kind: "pending", status: "change", comment: "words I cannot lose", state: "failed" });
    expect(second.store.failedCount()).toBe(1);
    second.store.retryAll();
    await settle();
    expect(second.store.saveState(A).state).toBe("saved");
    expect(storage.data.size).toBe(0);
  });
  test("R-4: Discard clears what was kept, and words the server already holds are not restored", async () => {
    const storage = memory();
    const first = await ready(["down"], {}, storage);
    first.store.setVerdict(A, "change");
    first.store.setComment(A, "gone soon");
    await settle();
    first.store.discard(A);
    expect(storage.data.size).toBe(0);
    storage.data.set("taskrock-review-unsaved:ds", JSON.stringify([{ kind: "mark", id: A, status: "change", comment: "already there", seen: HASH }]));
    const held = await ready([], { [A]: mark({ status: "change", comment: "already there" }) }, storage);
    expect(held.store.failedCount()).toBe(0);
  });
  test("R-4: storage that throws never breaks a save", async () => {
    const { store } = await ready(["down"], {}, memory(true));
    store.setVerdict(A, "change");
    store.setComment(A, "words");
    await settle();
    expect(store.saveState(A).state).toBe("failed");
    expect(store.get(A)).toMatchObject({ kind: "pending", comment: "words" });
  });
});

describe("looking again costs a 304 when nothing changed", () => {
  test("R-8: a look sends the validator the last answer carried, and a 304 keeps the marks that are shown", async () => {
    const n = net([{ ...reply({ [A]: mark({ status: "change" }) }), headers: { etag: 'W/"one"' } } as Step, { status: 304, headers: { etag: 'W/"one"' } }, { ...reply({ [A]: mark({ status: "approved" }) }), headers: { etag: 'W/"two"' } } as Step]);
    const store = new ReviewStore("ds", { base: "http://x", delay: 5, fetch: n.fetch, hashOf: () => HASH });
    await store.init();
    expect(n.seen[0]?.ifNoneMatch).toBeNull();
    await store.refresh(true);
    expect(n.seen[1]?.ifNoneMatch).toBe('W/"one"');
    expect(store.load.kind).toBe("ready");
    expect(store.status(A)).toBe("change");
    await store.refresh(true);
    expect(n.seen[2]?.ifNoneMatch).toBe('W/"one"');
    expect(store.status(A)).toBe("approved");
  });
});
