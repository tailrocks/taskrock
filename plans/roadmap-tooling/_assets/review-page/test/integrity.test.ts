// What a review may never do: overwrite an open request, approve changed text unseen, send an empty request, or show a plan that has moved.
import { afterEach, describe, expect, test } from "bun:test";
import { ReviewStore } from "../src/reviews";
import { isBlank } from "../src/schema";
import { hashesOf, json, markBody, ORIGIN, testServer, type TestServer } from "./fixture";

const A = "01-alpha/A1-1";
const B = "01-alpha/A1-2";
const C = "01-alpha/A1-3";
let s: TestServer | null = null;
afterEach(() => {
  s?.close();
  s = null;
});
const server = async (o: Parameters<typeof testServer>[0] = {}): Promise<{ s: TestServer; hs: Map<string, string> }> => {
  s = await testServer(o);
  return { s, hs: await hashesOf(s) };
};
const approveBody = (opId: string, seen: Record<string, string | undefined>, overwrite: boolean, base: Record<string, number | null>): RequestInit => json({ op: "approve", opId, overwrite, seen, base }, "POST");
/** What the page sends: the time of each mark it last saw, here the stored one. */
const baseOf = async (t: TestServer, ids: string[]): Promise<Record<string, number | null>> => {
  const m = ((await (await t.fetch("/api/reviews")).json()) as { marks: Record<string, { updatedAt: number }> }).marks;
  return Object.fromEntries(ids.map((id) => [id, m[id]?.updatedAt ?? null]));
};
const marksOf = async (t: TestServer): Promise<Record<string, { status: string; comment: string }>> => ((await (await t.fetch("/api/reviews")).json()) as { marks: Record<string, { status: string; comment: string }> }).marks;

describe("a part's Approve leaves alone what needs a look", () => {
  test("an open change request, an open question and an approval that changed are not overwritten, and the answer names each", async () => {
    const { s, hs } = await server();
    expect((await s.page(`/api/reviews/${encodeURIComponent(A)}`, markBody("change", "split it", hs.get(A) ?? ""))).status).toBe(200);
    expect((await s.page(`/api/reviews/${encodeURIComponent(B)}`, markBody("question", "why here?", hs.get(B) ?? ""))).status).toBe(200);
    const res = await s.page("/api/reviews", approveBody("op-keep-0001", { [A]: hs.get(A), [B]: hs.get(B), [C]: hs.get(C) }, false, await baseOf(s, [A, B, C])));
    const out = (await res.json()) as { marks: Record<string, unknown>; skipped: Record<string, string> };
    expect(out.skipped).toEqual({ [A]: "change", [B]: "question" });
    expect(Object.keys(out.marks)).toEqual([C]);
    const now = await marksOf(s);
    expect(now[A]).toMatchObject({ status: "change", comment: "split it" });
    expect(now[B]).toMatchObject({ status: "question", comment: "why here?" });
    expect(now[C]).toMatchObject({ status: "approved" });
  });
  test("an approval whose issue changed since is skipped as out of date, never approved unseen", async () => {
    const { s, hs } = await server({ copyData: true });
    await s.page(`/api/reviews/${encodeURIComponent(A)}`, markBody("approved", "", hs.get(A) ?? ""));
    // The plan file moves: the issue's text changes after the approval.
    const file = `${s.dir}/review.next.json`;
    const plan = JSON.parse(await Bun.file(file).text()) as { issues: { plan: string; key: string; title: string }[] };
    const issue = plan.issues.find((i) => `${i.plan}/${i.key}` === A);
    if (!issue) throw new Error("no issue");
    issue.title += " (changed)";
    await Bun.sleep(5);
    await Bun.write(file, JSON.stringify(plan));
    const now = await hashesOf(s);
    expect(now.get(A)).not.toBe(hs.get(A));
    const res = await s.page("/api/reviews", approveBody("op-keep-0002", { [A]: now.get(A) }, false, await baseOf(s, [A])));
    expect(((await res.json()) as { skipped: Record<string, string> }).skipped).toEqual({ [A]: "stale" });
    expect((await marksOf(s))[A]?.status).toBe("approved");
  });
  test("one issue approved by its own button is the owner's explicit choice: it replaces a request and drops its words", async () => {
    const { s, hs } = await server();
    await s.page(`/api/reviews/${encodeURIComponent(A)}`, markBody("question", "why?", hs.get(A) ?? ""));
    const res = await s.page("/api/reviews", approveBody("op-explicit-01", { [A]: hs.get(A) }, true, await baseOf(s, [A])));
    expect(((await res.json()) as { skipped: Record<string, string> }).skipped).toEqual({});
    expect((await marksOf(s))[A]).toMatchObject({ status: "approved", comment: "" });
  });
});

describe("a change or a question needs words", () => {
  test("the server refuses a blank change or question on an issue and on a part, and still takes an approval with no words", async () => {
    const { s, hs } = await server();
    for (const status of ["change", "question"]) {
      for (const comment of ["", "   \n"]) {
        expect([status, (await s.page(`/api/reviews/${encodeURIComponent(A)}`, markBody(status, comment, hs.get(A) ?? ""))).status]).toEqual([status, 400]);
        expect([status, (await s.page("/api/asks/wave%2FW1", json({ status, comment, base: null }))).status]).toEqual([status, 400]);
      }
    }
    expect(await marksOf(s)).toEqual({});
    expect((await s.page(`/api/reviews/${encodeURIComponent(A)}`, markBody("approved", "", hs.get(A) ?? ""))).status).toBe(200);
  });
  test("words made only of invisible characters are no words: zero-width, braille blank, hangul filler, no-break space, BOM, word joiner", async () => {
    const { s, hs } = await server();
    const invisible = ["\u200b", "\u2800", "\u3164", "\u00a0", "\ufeff", "\u2060", "\ufffc", " \u200b\u2800 "];
    for (const comment of invisible) {
      const label = [...comment].map((c) => c.codePointAt(0)?.toString(16)).join("+");
      expect([label, (await s.page(`/api/reviews/${encodeURIComponent(A)}`, markBody("change", comment, hs.get(A) ?? ""))).status]).toEqual([label, 400]);
      expect([label, (await s.page("/api/asks/wave%2FW1", json({ status: "question", comment, base: null }))).status]).toEqual([label, 400]);
      expect([label, isBlank(comment)]).toEqual([label, true]);
    }
    expect(await marksOf(s)).toEqual({});
  });
  test("a comment with a zero-width joiner inside an emoji, or a visible word among invisible ones, is still words", () => {
    expect(isBlank("\u{1F468}\u200d\u{1F469}\u200d\u{1F467}")).toBe(false);
    expect(isBlank("\u200b why \u2800")).toBe(false);
    expect(isBlank("")).toBe(true);
  });
  test("choosing a change or a question sends nothing until words are typed; the words then save under the chosen verdict; emptying them takes the request back", async () => {
    const { s, hs } = await server();
    const sent: string[] = [];
    const store = new ReviewStore("demo", { base: ORIGIN, delay: 20, hashOf: (id) => hs.get(id), fetch: async (u, init) => { if (init?.method && init.method !== "GET") sent.push(`${init.method} ${new URL(u).pathname}`); return (s as TestServer).page(u, init); } });
    await store.init();
    store.setVerdict(A, "change");
    store.setAsk("wave/W1", "question");
    await Bun.sleep(80);
    expect(sent).toEqual([]);
    expect(store.draftOf(A)).toBe("change");
    expect(store.status(A)).toBeNull();
    expect(store.askLookup("wave/W1")).toBeNull();
    store.setComment(A, "split this");
    store.setAskComment("wave/W1", "why first?");
    await Bun.sleep(120);
    expect((await marksOf(s))[A]).toMatchObject({ status: "change", comment: "split this" });
    expect(store.draftOf(A)).toBeNull();
    const asks = ((await (await s.fetch("/api/reviews")).json()) as { asks: Record<string, { status: string; comment: string }> }).asks;
    expect(asks["wave/W1"]).toMatchObject({ status: "question", comment: "why first?" });
    store.setComment(A, "");
    await Bun.sleep(120);
    expect((await marksOf(s))[A]).toBeUndefined();
    expect(store.draftOf(A)).toBe("change");
  });
});
