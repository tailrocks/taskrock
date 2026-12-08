// The review store in the page, against the real server handler: the races the reviews found, and failures.
import { afterEach, describe, expect, test } from "bun:test";
import { ReviewStore } from "../src/reviews";
import { ORIGIN, testServer, type TestServer } from "./fixture";

const A = "01-atlas/A1-1";
const B = "01-atlas/A1-2";
const DELAY = 30;
const settle = (): Promise<void> => Bun.sleep(DELAY * 4);
let s: TestServer | null = null;
afterEach(() => {
  s?.close();
  s = null;
});

/** A store as the page builds it; `down` makes the network fail while it is true. */
async function make(): Promise<{ store: ReviewStore; net: { down: boolean; slow: number } }> {
  s = await testServer();
  const srv = s;
  const net = { down: false, slow: 0 };
  const store = new ReviewStore("chainargos", {
    base: ORIGIN,
    delay: DELAY,
    fetch: async (u, init) => {
      if (net.down) throw new TypeError("Failed to fetch");
      if (net.slow) await Bun.sleep(net.slow);
      return srv.page(u, init);
    },
  });
  await store.init();
  return { store, net };
}
const onServer = async (): Promise<Record<string, { status: string; comment: string }>> => (s && (await Bun.file(s.store).exists()) ? Bun.file(s.store).json() : {});

describe("comments and verdicts save in order, per item", () => {
  test("A: a verdict chosen while a comment waits keeps the new verdict and the text", async () => {
    const { store } = await make();
    store.setVerdict(A, "change");
    store.setComment(A, "please change X");
    store.setVerdict(A, "question");
    await settle();
    expect((await onServer())[A]).toMatchObject({ status: "question", comment: "please change X" });
    expect(store.status(A)).toBe("question");
  });
  test("B: removing a review while a comment waits never brings it back", async () => {
    const { store } = await make();
    store.setVerdict(A, "change");
    await settle();
    store.setComment(A, "more text");
    store.clear(A);
    await settle();
    expect((await onServer())[A]).toBeUndefined();
    expect(store.get(A)).toBeNull();
  });
  test("B': removing while an earlier save is still in flight ends removed", async () => {
    const { store, net } = await make();
    net.slow = 40;
    store.setVerdict(A, "approved");
    store.clear(A);
    await Bun.sleep(200);
    expect((await onServer())[A]).toBeUndefined();
  });
  test("C: typing on one item, then another, saves both", async () => {
    const { store } = await make();
    store.setVerdict(A, "change");
    store.setVerdict(B, "change");
    store.setComment(A, "comment for A");
    store.setComment(B, "comment for B");
    await settle();
    const all = await onServer();
    expect(all[A]?.comment).toBe("comment for A");
    expect(all[B]?.comment).toBe("comment for B");
  });
  test("a comment typed before any verdict stays a draft, then saves with the verdict", async () => {
    const { store } = await make();
    store.setComment(A, "draft first");
    await settle();
    expect((await onServer())[A]).toBeUndefined();
    expect(store.unsavedDraft(A)).toBe(true);
    store.setVerdict(A, "question");
    await settle();
    expect((await onServer())[A]).toMatchObject({ status: "question", comment: "draft first" });
    expect(store.unsavedDraft(A)).toBe(false);
  });
});

describe("failures are shown and not counted", () => {
  test("a failed save is not counted, says why, and Retry saves it", async () => {
    const { store, net } = await make();
    net.down = true;
    store.setVerdict(A, "approved");
    await settle();
    expect(store.saveState(A).state).toBe("failed");
    expect(store.tally([A]).approved).toBe(0);
    expect(store.get(A)?.status).toBe("approved");
    net.down = false;
    store.retryAll();
    await settle();
    expect(store.saveState(A).state).toBe("saved");
    expect(store.tally([A]).approved).toBe(1);
  });
  test("Approve all supersedes a failed save, and a save queued before it lands before it", async () => {
    const { store, net } = await make();
    net.down = true;
    store.setVerdict(A, "change");
    await settle();
    net.down = false;
    store.setVerdict(B, "question");
    store.setComment(B, "why?");
    await store.approveAll([A, B]);
    await settle();
    expect(store.saveState(A).state).toBe("idle");
    expect(store.failedCount()).toBe(0);
    const all = await onServer();
    expect(all[A]?.status).toBe("approved");
    // B's question and its words reached the server first; approving kept the words.
    expect(all[B]).toMatchObject({ status: "approved", comment: "why?" });
  });
  test("a load failure is never 'no marks': the store says it failed and keeps trying", async () => {
    s = await testServer({ storeText: "[1,2]" });
    const srv = s;
    const store = new ReviewStore("chainargos", { base: ORIGIN, fetch: (u, init) => srv.page(u, init) });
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
