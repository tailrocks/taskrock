// The review store in the page, against the real server handler: the races the reviews found, and failures.
import { afterEach, describe, expect, test } from "bun:test";
import { ReviewStore } from "../src/reviews";
import { hashesOf, ORIGIN, testServer, type TestServer } from "./fixture";

const A = "01-alpha/A1-1";
const B = "01-alpha/A1-2";
const DELAY = 30;
const settle = (): Promise<void> => Bun.sleep(DELAY * 4);
let s: TestServer | null = null;
afterEach(() => {
  s?.close();
  s = null;
});

interface Net {
  down: boolean;
  slow: number;
}

/** A store as the page builds it; `net.down` makes the network fail while it is true. */
async function make(): Promise<{ store: ReviewStore; net: Net; another: () => Promise<ReviewStore> }> {
  s = await testServer();
  const srv = s;
  const hashes = await hashesOf(srv);
  const net: Net = { down: false, slow: 0 };
  const build = (): ReviewStore =>
    new ReviewStore("demo", {
      base: ORIGIN,
      delay: DELAY,
      hashOf: (id) => hashes.get(id),
      fetch: async (u, init) => {
        if (net.down) throw new TypeError("Failed to fetch");
        if (net.slow) await Bun.sleep(net.slow);
        return srv.page(u, init);
      },
    });
  const store = build();
  await store.init();
  return {
    store,
    net,
    another: async () => {
      const t = build();
      await t.init();
      return t;
    },
  };
}
type Stored = { marks: Record<string, { status: string; comment: string; updatedAt: number }>; asks: Record<string, { status: string; comment: string }> };
const onServer = async (): Promise<Stored> => (s && (await Bun.file(s.store).exists()) ? Bun.file(s.store).json() : { marks: {}, asks: {} });

describe("comments and verdicts save in order, per item", () => {
  test("A: a verdict chosen while a comment waits keeps the new verdict and the text", async () => {
    const { store } = await make();
    store.setVerdict(A, "change");
    store.setComment(A, "please change X");
    store.setVerdict(A, "question");
    await settle();
    expect((await onServer()).marks[A]).toMatchObject({ status: "question", comment: "please change X" });
    expect(store.status(A)).toBe("question");
  });
  test("B: removing a review while a comment waits never brings it back", async () => {
    const { store } = await make();
    store.setVerdict(A, "change");
    await settle();
    store.setComment(A, "more text");
    store.clear(A);
    await settle();
    expect((await onServer()).marks[A]).toBeUndefined();
    expect(store.get(A)).toBeNull();
  });
  test("B': removing while an earlier save is still in flight ends removed", async () => {
    const { store, net } = await make();
    net.slow = 40;
    store.setVerdict(A, "approved");
    store.clear(A);
    await Bun.sleep(300);
    expect((await onServer()).marks[A]).toBeUndefined();
    expect(store.get(A)).toBeNull();
  });
  test("C: typing on one item, then another, saves both", async () => {
    const { store } = await make();
    store.setVerdict(A, "change");
    store.setVerdict(B, "change");
    store.setComment(A, "comment for A");
    store.setComment(B, "comment for B");
    await settle();
    const { marks } = await onServer();
    expect(marks[A]?.comment).toBe("comment for A");
    expect(marks[B]?.comment).toBe("comment for B");
  });
  test("words typed before any verdict save as a question, and the store says so", async () => {
    const { store } = await make();
    store.setComment(A, "my thought");
    expect(store.get(A)).toMatchObject({ kind: "pending", status: "question", comment: "my thought" });
    await settle();
    expect((await onServer()).marks[A]).toMatchObject({ status: "question", comment: "my thought" });
    expect(store.get(A)?.kind).toBe("saved");
    expect(store.status(A)).toBe("question");
  });
  test("every write carries the hash the page showed and the time of the mark it saw", async () => {
    const { store } = await make();
    store.setVerdict(A, "approved");
    await settle();
    const first = (await onServer()).marks[A];
    store.setComment(A, "later words");
    await settle();
    const second = (await onServer()).marks[A];
    expect(second?.comment).toBe("later words");
    expect(second?.updatedAt).toBeGreaterThan(first?.updatedAt ?? Infinity);
  });
});

describe("two tabs", () => {
  test("the second tab's write after the first's gets a 409, shows the first's verdict, and keeps its own words", async () => {
    const { store, another } = await make();
    const other = await another();
    store.setVerdict(A, "approved");
    await settle();
    other.setComment(A, "tab two thinks otherwise");
    await settle();
    expect(other.saveState(A).state).toBe("conflict");
    expect(other.get(A)).toMatchObject({ kind: "pending", comment: "tab two thinks otherwise" });
    expect(other.status(A)).toBe("approved");
    // The server still holds the first tab's verdict, not the second's words.
    expect((await onServer()).marks[A]).toMatchObject({ status: "approved", comment: "" });
    // "Keep mine" sends it again over the version now shown.
    other.retry(A);
    await settle();
    expect(other.saveState(A).state).toBe("saved");
    expect((await onServer()).marks[A]).toMatchObject({ comment: "tab two thinks otherwise" });
  });
  test("a tab that comes back sees what the other tab did", async () => {
    const { store, another } = await make();
    const other = await another();
    store.setComment(A, "split it");
    store.setVerdict(A, "change");
    await settle();
    expect(other.status(A)).toBeNull();
    await other.refresh(true);
    expect(other.status(A)).toBe("change");
  });
});

describe("failures are shown and not counted", () => {
  test("a failed save is not counted, says why, and Retry saves it", async () => {
    const { store, net } = await make();
    net.down = true;
    store.setVerdict(A, "approved");
    await settle();
    expect(store.saveState(A).state).toBe("failed");
    expect(store.markLookup(A)).toBeNull();
    expect(store.get(A)).toMatchObject({ kind: "pending", status: "approved", state: "failed" });
    net.down = false;
    store.retryAll();
    await settle();
    expect(store.saveState(A).state).toBe("saved");
    expect(store.markLookup(A)).toMatchObject({ status: "approved" });
  });
  test("Approve does not settle away a failed entry whose words the server does not have", async () => {
    const { store, net } = await make();
    store.setVerdict(A, "change");
    net.down = true;
    store.setComment(A, "my important words");
    await settle();
    expect(store.saveState(A).state).toBe("failed");
    net.down = false;
    await store.approve([A]);
    expect(store.failedCount()).toBe(1);
    expect(store.comment(A)).toBe("my important words");
    // Retry still holds the words and can save them.
    store.retry(A);
    await settle();
    expect(store.failedCount()).toBe(0);
    expect((await onServer()).marks[A]).toMatchObject({ comment: "my important words" });
  });
  test("Approve supersedes a failed save that holds no words of its own, and a save queued before it lands before it", async () => {
    const { store, net } = await make();
    net.down = true;
    store.setVerdict(A, "change");
    await settle();
    net.down = false;
    store.setVerdict(B, "question");
    store.setComment(B, "why?");
    await store.approve([A, B]);
    await settle();
    expect(store.saveState(A).state).toBe("idle");
    expect(store.failedCount()).toBe(0);
    const { marks } = await onServer();
    expect(marks[A]?.status).toBe("approved");
    // B holds a question the save queued before the approve wrote: the approve leaves it alone.
    expect(marks[B]).toMatchObject({ status: "question", comment: "why?" });
  });
  test("a load failure is never 'no marks': the store says it failed and keeps trying", async () => {
    s = await testServer({ storeText: "[1,2]" });
    const srv = s;
    const store = new ReviewStore("demo", { base: ORIGIN, fetch: (u, init) => srv.page(u, init) });
    await store.init();
    expect(store.load.kind).toBe("failed");
    expect(store.online).toBe(false);
    store.setVerdict(A, "approved");
    expect(store.busyCount()).toBe(0);
    await Bun.write(srv.store, "{}");
    await store.init();
    expect(store.load.kind).toBe("ready");
  });
});

describe("Approve and Undo", () => {
  test("Undo restores what Approve replaced and leaves a mark written after it", async () => {
    const { store } = await make();
    store.setComment(A, "why?");
    store.setVerdict(A, "question");
    await settle();
    const out = await store.approve([A], undefined, true);
    expect(store.status(A)).toBe("approved");
    store.setVerdict(A, "change");
    store.setComment(A, "later words");
    await settle();
    const skipped = await store.undo(out);
    expect(skipped).toEqual([A]);
    expect(store.status(A)).toBe("change");
  });
  test("approving the same ids with the same opId again answers with the same token", async () => {
    // Two pages that both saw no mark send the same request: the second gets the first one's answer.
    const { store, another } = await make();
    const second = await another();
    await second.init();
    const one = await store.approve([A], "op-fixed001");
    const two = await second.approve([A], "op-fixed001");
    expect(two.undo).toBe(one.undo);
  });
});
