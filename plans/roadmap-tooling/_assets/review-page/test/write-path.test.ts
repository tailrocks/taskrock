// The write path of the review API: what a retry, a stale tab and malformed words may and may not do to the store.
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { hashesOf, json, markBody, taskIds, testServer, type TestServer } from "./fixture";

let s: TestServer | null = null;
afterEach(() => {
  s?.close();
  s = null;
});
const server = async (o: Parameters<typeof testServer>[0] = {}): Promise<{ s: TestServer; hs: Map<string, string> }> => {
  s = await testServer(o);
  return { s, hs: await hashesOf(s) };
};
const url = (id: string): string => `/api/reviews/${encodeURIComponent(id)}`;
const approveBody = (opId: string, seen: Record<string, string | undefined>, base: Record<string, number | null>): RequestInit => json({ op: "approve", opId, overwrite: false, seen, base }, "POST");

describe("a write whose answer was lost can be sent again", () => {
  test("R-2: the same mark twice with the first base is 200 both times and stores one write", async () => {
    const { s, hs } = await server();
    const [id] = await taskIds(1);
    if (!id) throw new Error("no task");
    const first = await s.page(url(id), markBody("question", "why here?", hs.get(id) ?? "", null));
    expect(first.status).toBe(200);
    const mark = (await first.json()) as { updatedAt: number };
    const again = await s.page(url(id), markBody("question", "why here?", hs.get(id) ?? "", null));
    expect(again.status).toBe(200);
    expect(((await again.json()) as { updatedAt: number }).updatedAt).toBe(mark.updatedAt);
    // A different answer over the same old base is still a conflict.
    const other = await s.page(url(id), markBody("question", "something else", hs.get(id) ?? "", null));
    expect(other.status).toBe(409);
  });
  test("R-2: a bulk approve of 13 issues that are already approved at that text is 200 and says 13 were unchanged", async () => {
    const { s, hs } = await server();
    const ids = await taskIds(13);
    const seen = Object.fromEntries(ids.map((id) => [id, hs.get(id)]));
    const base = Object.fromEntries(ids.map((id) => [id, null]));
    expect((await s.page("/api/reviews", approveBody("op-first-0001", seen, base))).status).toBe(200);
    // A second tab still holds the old copy (base null) and presses the same Approve.
    const res = await s.page("/api/reviews", approveBody("op-second-001", seen, base));
    expect(res.status).toBe(200);
    const out = (await res.json()) as { unchanged: number; marks: Record<string, unknown>; undo: string };
    expect(out.unchanged).toBe(13);
    expect(Object.keys(out.marks).length).toBe(13);
  });
  test("R-2: a bulk over a mark someone changed to something else is still refused, and so is a changed text", async () => {
    const { s, hs } = await server();
    const [a, b] = await taskIds(2);
    if (!a || !b) throw new Error("no tasks");
    await s.page(url(a), markBody("change", "split it", hs.get(a) ?? "", null));
    const moved = await s.page("/api/reviews", approveBody("op-moved-0001", { [a]: hs.get(a) }, { [a]: null }));
    expect(moved.status).toBe(409);
    expect(((await moved.json()) as { reason?: string }).reason).toBe("marks");
    const text = await s.page("/api/reviews", approveBody("op-text-00001", { [b]: "sha256:" + "0".repeat(64) }, { [b]: null }));
    expect(text.status).toBe(409);
    expect(((await text.json()) as { reason?: string }).reason).toBe("text");
  });
});

describe("words the exports and the store cannot carry", () => {
  test("R-7: a NUL or an unpaired surrogate in a comment is refused with 400, on a mark and on an ask, and the store is untouched", async () => {
    const { s, hs } = await server();
    const [id] = await taskIds(1);
    if (!id) throw new Error("no task");
    const before = (await Bun.file(s.store).exists()) ? await Bun.file(s.store).text() : "";
    for (const words of ["a\u0000b", "bad \ud800 here", "tail \udc00"]) {
      const mark = await s.page(url(id), markBody("question", words, hs.get(id) ?? "", null));
      expect(mark.status).toBe(400);
      expect(((await mark.json()) as { error: string }).error).toContain("NUL");
      const ask = await s.page("/api/asks/wave%2FW1", json({ status: "change", comment: words, base: null }));
      expect(ask.status).toBe(400);
    }
    expect((await Bun.file(s.store).exists()) ? await Bun.file(s.store).text() : "").toBe(before);
    // Ordinary words, emoji (a surrogate pair) and other scripts are not touched.
    const ok = await s.page(url(id), markBody("question", "why \u{1F600} \u05e9\u05dc\u05d5\u05dd?", hs.get(id) ?? "", null));
    expect(ok.status).toBe(200);
  });
});

describe("the list of marks is revalidated, not downloaded again", () => {
  const list = (t: TestServer, etag?: string): Promise<Response> => t.fetch("/api/reviews", etag ? { headers: { "if-none-match": etag } } : undefined);
  test("R-8: GET /api/reviews carries an ETag and no-cache, answers 304 to it until something it shows changes, and 200 after", async () => {
    const { s, hs } = await server({ copyData: true });
    const [id] = await taskIds(1);
    if (!id) throw new Error("no task");
    const first = await list(s);
    const tag = first.headers.get("etag") ?? "";
    expect(tag).not.toBe("");
    expect(first.headers.get("cache-control")).toBe("no-cache");
    const again = await list(s, tag);
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe(tag);
    expect(await again.text()).toBe("");
    // A write changes what the list shows.
    expect((await s.page(url(id), markBody("approved", "", hs.get(id) ?? "", null))).status).toBe(200);
    const afterWrite = await list(s, tag);
    expect(afterWrite.status).toBe(200);
    const tag2 = afterWrite.headers.get("etag") ?? "";
    expect(tag2).not.toBe(tag);
    expect((await list(s, tag2)).status).toBe(304);
    // So does the plan: the same marks are out of date once their issue's text moves.
    const file = `${s.dir}/review.next.json`;
    const plan = JSON.parse(await Bun.file(file).text()) as { issues: { plan: string; key: string; title: string }[] };
    const issue = plan.issues.find((i) => `${i.plan}/${i.key}` === id);
    if (!issue) throw new Error("no issue");
    issue.title += " (changed)";
    await Bun.sleep(5);
    await Bun.write(file, JSON.stringify(plan));
    const afterPlan = await list(s, tag2);
    expect(afterPlan.status).toBe(200);
    expect(((await afterPlan.json()) as { marks: Record<string, { outdated: boolean }> }).marks[id]?.outdated).toBe(true);
  });
});

describe("a verdict does not wait on the optional copy of the text it was made on", () => {
  test("R-9: with the folder of kept texts unwritable, a mark is saved (200) without a kept text, and the server logs it", async () => {
    const { s, hs } = await server();
    const [id] = await taskIds(1);
    if (!id) throw new Error("no task");
    await Bun.write(`${s.store}.seen`, "a file where the folder should be");
    const res = await s.page(url(id), markBody("approved", "", hs.get(id) ?? "", null));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { hasSeen: boolean }).hasSeen).toBe(false);
    expect(s.logs.join("\n")).toContain(".seen");
    const stored = JSON.parse(await Bun.file(s.store).text()) as { marks: Record<string, { status: string; hasSeen: boolean }> };
    expect(stored.marks[id]).toMatchObject({ status: "approved", hasSeen: false });
  });
});

describe("an Undo token lasts 30 minutes (R5-22)", () => {
  const MINUTE = 60_000;
  test("it restores at 29 minutes and is refused with 410 after 30, on the server's clock", async () => {
    const { s, hs } = await server();
    const [a, b] = await taskIds(2);
    if (!a || !b) throw new Error("no tasks");
    const t0 = Date.now();
    try {
      const first = await s.page("/api/reviews", approveBody("op-ttl-00001", { [a]: hs.get(a) }, { [a]: null }));
      const token1 = ((await first.json()) as { undo: string }).undo;
      const second = await s.page("/api/reviews", approveBody("op-ttl-00002", { [b]: hs.get(b) }, { [b]: null }));
      const token2 = ((await second.json()) as { undo: string }).undo;
      setSystemTime(new Date(t0 + 29 * MINUTE + 50_000));
      expect((await s.page("/api/reviews", json({ op: "restore", undo: token1 }, "POST"))).status).toBe(200);
      setSystemTime(new Date(t0 + 30 * MINUTE + 5_000));
      const late = await s.page("/api/reviews", json({ op: "restore", undo: token2 }, "POST"));
      expect(late.status).toBe(410);
      expect(((await late.json()) as { error: string }).error).toContain("expired");
    } finally {
      setSystemTime();
    }
  });
});
