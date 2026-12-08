import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app";
import { planDigestOf } from "../server/approval-hash";
import { loadConfig } from "../server/config";
import { BulkResult, Conflict, PlanPayload, RestoreResult, Review, ReviewFile, type ReviewFileT, ReviewsReply as ReviewReply, Ask } from "../src/schema";
import { DATA, hashesOf, json, markBody, ORIGIN, taskIds, testServer, type TestServer } from "./fixture";

const A = "01-alpha/A1-1";
const B = "01-alpha/A1-2";
const C = "01-alpha/A1-3";
const url = (id: string): string => `/api/reviews/${encodeURIComponent(id)}`;
let s: TestServer | null = null;
afterEach(() => {
  s?.close();
  s = null;
});
const stored = async (t: TestServer): Promise<{ version: number; marks: Record<string, { status: string; comment: string; updatedAt: number }>; asks: Record<string, { status: string; comment: string }> }> => Bun.file(t.store).json();

describe("who may write", () => {
  test("a foreign Origin, a missing Origin and a text body are refused; the store is not touched", async () => {
    s = await testServer();
    const h = (await hashesOf(s)).get(A) ?? "";
    const body = JSON.stringify({ status: "approved", comment: "", seen: h, base: null });
    expect((await s.fetch(url(A), { method: "PUT", headers: { "content-type": "application/json", origin: "https://evil.example" }, body })).status).toBe(403);
    expect((await s.fetch(url(A), { method: "PUT", headers: { "content-type": "application/json" }, body })).status).toBe(403);
    expect((await s.fetch("/api/reviews", { method: "POST", headers: { "content-type": "text/plain", origin: ORIGIN }, body: JSON.stringify({ op: "approve", opId: "op-12345678", seen: { [A]: h } }) })).status).toBe(415);
    expect((await s.fetch(`${url(A)}?base=null`, { method: "DELETE", headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await s.fetch("/api/asks/wave/W1", { method: "PUT", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ status: "question", comment: "" }) })).status).toBe(403);
    expect(await Bun.file(s.store).exists()).toBe(false);
  });
  test("a request that names another host is refused (DNS rebinding)", async () => {
    s = await testServer();
    const app = s;
    const res = await app.fetch("http://evil.example:4999/api/reviews");
    expect(res.status).toBe(421);
  });
  test("unknown ids, oversize comments, oversize bodies and fields the client may not send are refused", async () => {
    s = await testServer();
    const h = (await hashesOf(s)).get(A) ?? "";
    expect((await s.fetch(url("not/a-real-id"), markBody("approved", "", h))).status).toBe(400);
    expect((await s.fetch(url(A), markBody("approved", "x".repeat(10_001), h))).status).toBe(400);
    expect((await s.fetch(url(A), markBody("approved", "x".repeat(70_000), h))).status).toBe(413);
    expect((await s.fetch("/api/reviews", json({ op: "approve", opId: "op-12345678", seen: { [A]: h, "nope/x": "sha256:00" } }, "POST"))).status).toBe(400);
    // The server stamps time and hash itself: a body that carries them is refused, not ignored.
    expect((await s.fetch(url(A), json({ status: "approved", comment: "", seen: h, base: null, contentHash: "tampered" }))).status).toBe(400);
    expect((await s.fetch(url(A), json({ status: "approved", comment: "", seen: h, base: null, updatedAt: 1 }))).status).toBe(400);
    expect((await s.fetch(url(A), json({ status: "approved", comment: "" }))).status).toBe(400);
    expect(await Bun.file(s.store).exists()).toBe(false);
  });
});

describe("a verdict is on what the owner read", () => {
  test("a PUT whose hash is not the issue's hash now is refused with 409, the current version, and the store untouched", async () => {
    s = await testServer({ copyData: true });
    const file = join(s.dir, "review.next.json");
    const seen = (await hashesOf(s)).get(A) ?? "";
    const data = ReviewFile.parse(await Bun.file(file).json());
    for (const i of data.issues) if (`${i.plan}/${i.key}` === A) i.title = `${i.title} (edited)`;
    await Bun.sleep(5);
    await Bun.write(file, JSON.stringify(data));
    const res = await s.fetch(url(A), markBody("approved", "", seen));
    expect(res.status).toBe(409);
    const out = Conflict.parse(await res.json());
    expect(out.current?.hash).not.toBe(seen);
    expect(out.current?.mark).toBeNull();
    expect(await Bun.file(s.store).exists()).toBe(false);
    // The page reloads, shows the new text, and the same words now save.
    const fresh = (await hashesOf(s)).get(A) ?? "";
    expect((await s.fetch(url(A), markBody("approved", "", fresh))).status).toBe(200);
  });
  test("every field of an issue makes an approval out of date: repo, milestone, type-level fields, agent, model, effort and the review_* fields", async () => {
    s = await testServer({ copyData: true });
    const file = join(s.dir, "review.next.json");
    const fields = ["title", "parent", "repo", "milestone", "agent", "model", "effort", "review_agent", "review_model", "review_effort", "blocked_by", "cross_blocked_by", "sections", "type"] as const;
    let base: number | null = null;
    for (const f of fields) {
      const seen = (await hashesOf(s)).get(A) ?? "";
      const ok = await s.fetch(url(A), markBody("approved", "", seen, base));
      expect(ok.status).toBe(200);
      base = Review.parse(await ok.json()).updatedAt;
      expect(Review.parse((await (await s.fetch("/api/reviews")).json()).marks[A]).outdated).toBe(false);
      const data = ReviewFile.parse(await Bun.file(file).json());
      /** An issue of the same plan that i does not already name: a change to a blocker or a parent has to point at something. */
      const other = (i: (typeof data.issues)[number]): (typeof data.issues)[number] => data.issues.find((x) => x.plan === i.plan && x.key !== i.key && !i.blocked_by.includes(x.key) && x.key !== i.parent) ?? i;
      for (const i of data.issues) {
        if (`${i.plan}/${i.key}` !== A) continue;
        if (f === "repo") i.repo = "evil-org/pwned";
        else if (f === "milestone") i.milestone = `${i.milestone}-x`;
        else if (f === "blocked_by") i.blocked_by = [...i.blocked_by, other(i).key];
        else if (f === "cross_blocked_by") i.cross_blocked_by = [...i.cross_blocked_by, `${other(i).plan}/${other(i).key}`];
        else if (f === "sections") i.sections = [...i.sections, { heading: "Added", body: "x" }];
        else if (f === "type") i.type = i.type === "Task" ? "Epic" : "Task";
        else if (f === "parent") i.parent = i.parent === null ? other(i).key : null;
        else i[f] = `${i[f] ?? ""}x`;
      }
      await Bun.sleep(5);
      await Bun.write(file, JSON.stringify(data));
      const now = ReviewReply.parse(await (await s.fetch("/api/reviews")).json());
      expect([f, now.marks[A]?.outdated]).toEqual([f, true]);
    }
  });
  test("two tabs: a write whose base is not the stored time is refused, and so is a delete", async () => {
    s = await testServer();
    const seen = (await hashesOf(s)).get(A) ?? "";
    const first = Review.parse(await (await s.fetch(url(A), markBody("question", "tab one", seen, null))).json());
    const stale = await s.fetch(url(A), markBody("approved", "tab two", seen, null));
    expect(stale.status).toBe(409);
    const out = Conflict.parse(await stale.json());
    expect(out.current?.mark).toMatchObject({ status: "question", comment: "tab one", updatedAt: first.updatedAt });
    expect((await s.fetch(`${url(A)}?base=1`, { method: "DELETE", headers: { origin: ORIGIN } })).status).toBe(409);
    expect((await stored(s)).marks[A]?.comment).toBe("tab one");
    expect((await s.fetch(url(A), markBody("approved", "tab two", seen, first.updatedAt))).status).toBe(200);
    expect((await s.fetch(`${url(A)}`, { method: "DELETE", headers: { origin: ORIGIN } })).status).toBe(400);
  });
  test("an orphan (its issue left the plan) is reported as one and can be deleted", async () => {
    const mark = { status: "approved", comment: "", updatedAt: 5, contentHash: "sha256:old" };
    s = await testServer({ storeText: JSON.stringify({ version: 2, marks: { "gone/T9": mark, [A]: mark }, asks: {} }) });
    const got = ReviewReply.parse(await (await s.fetch("/api/reviews")).json());
    expect(got.marks["gone/T9"]).toMatchObject({ orphan: true, outdated: false });
    expect(got.marks[A]).toMatchObject({ orphan: false, outdated: true });
    expect((await s.fetch(`${url("gone/T9")}?base=5`, { method: "DELETE", headers: { origin: ORIGIN } })).status).toBe(204);
    expect(Object.keys((await stored(s)).marks)).toEqual([A]);
    expect((await s.fetch(`${url("gone/T9")}?base=null`, { method: "DELETE", headers: { origin: ORIGIN } })).status).toBe(404);
  });
});

describe("Approve and Undo", () => {
  /** An approve request as the page sends it: the hashes it showed, and the time of each mark it last saw (read from the store here). */
  const approve = async (t: TestServer, seen: Record<string, string>, opId = "op-aaaaaaaa", overwrite = false, base?: Record<string, number | null>, group?: string): Promise<Response> => {
    const marks = (await stored(t).catch(() => ({ marks: {} as Record<string, { updatedAt: number }> }))).marks;
    const had = base ?? Object.fromEntries(Object.keys(seen).map((id) => [id, marks[id]?.updatedAt ?? null]));
    return t.fetch("/api/reviews", json({ op: "approve", opId, seen, base: had, ...(overwrite ? { overwrite } : {}), ...(group === undefined ? {} : { group }) }, "POST"));
  };
  test("approving keeps the note of an approval, skips a change request, and Undo puts back exactly what was there", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    await s.fetch(url(A), markBody("change", "keep me", h.get(A) ?? ""));
    await s.fetch(url(B), markBody("approved", "approved, but watch the budget", h.get(B) ?? ""));
    const before = await stored(s);
    const res = await approve(s, { [A]: h.get(A) ?? "", [B]: h.get(B) ?? "", [C]: h.get(C) ?? "" });
    expect(res.status).toBe(200);
    const out = BulkResult.parse(await res.json());
    expect(out.skipped).toEqual({ [A]: "change" });
    expect(out.marks[A]).toBeUndefined();
    expect(out.marks[B]?.comment).toBe("approved, but watch the budget");
    expect(out.previous[C]).toBeNull();
    const undo = await s.fetch("/api/reviews", json({ op: "restore", undo: out.undo }, "POST"));
    expect(undo.status).toBe(200);
    expect(RestoreResult.parse(await undo.json()).skipped).toEqual([]);
    expect(await stored(s)).toEqual(before);
    // A token works once, and a made-up one never.
    expect((await s.fetch("/api/reviews", json({ op: "restore", undo: out.undo }, "POST"))).status).toBe(410);
    expect((await s.fetch("/api/reviews", json({ op: "restore", undo: "tampered" }, "POST"))).status).toBe(410);
  });
  test("one issue approved on its own button replaces a change request and does not keep its words", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    await s.fetch(url(A), markBody("change", "split this", h.get(A) ?? ""));
    const out = BulkResult.parse(await (await approve(s, { [A]: h.get(A) ?? "" }, "op-own00001", true)).json());
    expect(out.marks[A]).toMatchObject({ status: "approved", comment: "" });
    expect(out.previous[A]).toMatchObject({ status: "change" });
    // Overwriting is for one issue: a request for two with overwrite is refused.
    expect((await approve(s, { [A]: h.get(A) ?? "", [B]: h.get(B) ?? "" }, "op-own00002", true)).status).toBe(400);
  });
  test("stale approve cannot overwrite a change request: tab B asks for a change, tab A (which saw nothing) approves, and the change stays", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    const staleBase = { [A]: null };
    await s.fetch(url(A), markBody("change", "split this", h.get(A) ?? "", null));
    for (const overwrite of [false, true]) {
      const res = await approve(s, { [A]: h.get(A) ?? "" }, `op-stale-${overwrite}`, overwrite, staleBase);
      expect(res.status).toBe(409);
      expect(Conflict.parse(await res.json()).changed).toEqual([A]);
    }
    expect((await stored(s)).marks[A]).toMatchObject({ status: "change", comment: "split this" });
  });
  test("concurrent change and approve never end as an approval that holds change words", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    await Promise.all([s.fetch(url(A), markBody("change", "words", h.get(A) ?? "", null)), approve(s, { [A]: h.get(A) ?? "" }, "op-race0001", true, { [A]: null })]);
    const mark = (await stored(s)).marks[A];
    expect(mark && mark.status === "approved" ? mark.comment : "").toBe("");
  });
  test("the same opId with another body is refused, not answered with the first answer", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    expect((await approve(s, { [A]: h.get(A) ?? "" }, "op-twice001")).status).toBe(200);
    const other = await approve(s, { [B]: h.get(B) ?? "" }, "op-twice001");
    expect(other.status).toBe(409);
    expect((await stored(s)).marks[B]).toBeUndefined();
  });
  test("Undo leaves a mark written after the bulk as it is, and says which it skipped", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    const out = BulkResult.parse(await (await approve(s, { [A]: h.get(A) ?? "", [B]: h.get(B) ?? "" })).json());
    const mine = out.marks[A];
    const newer = Review.parse(await (await s.fetch(url(A), markBody("change", "second thoughts", h.get(A) ?? "", mine?.updatedAt ?? null))).json());
    const undo = RestoreResult.parse(await (await s.fetch("/api/reviews", json({ op: "restore", undo: out.undo }, "POST"))).json());
    expect(undo.skipped).toEqual([A]);
    expect(Object.keys(undo.marks)).toEqual([B]);
    const now = (await stored(s)).marks;
    expect(now[A]).toMatchObject({ status: "change", comment: "second thoughts", updatedAt: newer.updatedAt });
    expect(now[B]).toBeUndefined();
  });
  test("one changed hash refuses the whole bulk and writes nothing", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    const res = await approve(s, { [A]: h.get(A) ?? "", [B]: "sha256:not-what-you-saw" });
    expect(res.status).toBe(409);
    expect(Conflict.parse(await res.json()).changed).toEqual([B]);
    expect(await Bun.file(s.store).exists()).toBe(false);
  });
  test("the same opId twice gives one token, one write", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    const seen = { [A]: h.get(A) ?? "" };
    const none = { [A]: null };
    const [first, second] = await Promise.all([approve(s, seen, "op-same0001", false, none), approve(s, seen, "op-same0001", false, none)]);
    const one = BulkResult.parse(await first.json());
    const two = BulkResult.parse(await second.json());
    expect(two.undo).toBe(one.undo);
    expect(two.marks[A]?.updatedAt).toBe(one.marks[A]?.updatedAt);
    const again = BulkResult.parse(await (await approve(s, seen, "op-same0001", false, none)).json());
    expect(again.undo).toBe(one.undo);
    expect((await stored(s)).marks[A]?.updatedAt).toBe(one.marks[A]?.updatedAt);
    // A different opId is a new request: it writes again and has its own token.
    expect(BulkResult.parse(await (await approve(s, seen, "op-other002", false, { [A]: one.marks[A]?.updatedAt ?? null })).json()).undo).not.toBe(one.undo);
  });
  test("a bulk approve for a part that holds a change request or a question is refused, even from a tab that never saw the request (R5-23)", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    const seen = { [A]: h.get(A) ?? "" };
    const none = { [A]: null };
    const asked = (await (await s.fetch("/api/asks/wave/W1", json({ status: "change", comment: "split this first", base: null }))).json()) as { updatedAt: number };
    const refused = await approve(s, seen, "op-held0001", false, none, "wave/W1");
    expect(refused.status).toBe(409);
    expect(Conflict.parse(await refused.json()).error).toBe("Resolve your request first.");
    expect((await stored(s)).marks[A]).toBeUndefined();
    // The one issue approved by its own button is the owner choosing it: `overwrite` passes.
    expect((await approve(s, seen, "op-held0002", true, none, "wave/W1")).status).toBe(200);
    // A part with no request is approved as before, and a group that is not one is a bad request.
    expect((await s.fetch(`/api/asks/wave/W1?base=${asked.updatedAt}`, { method: "DELETE", headers: { origin: ORIGIN } })).status).toBe(204);
    expect((await approve(s, { [B]: h.get(B) ?? "" }, "op-held0003", false, { [B]: null }, "wave/W1")).status).toBe(200);
    expect((await approve(s, { [B]: h.get(B) ?? "" }, "op-held0004", false, { [B]: null }, "wave/nope")).status).toBe(400);
  });
  test("the old bulk bodies are refused", async () => {
    s = await testServer();
    expect((await s.fetch("/api/reviews", json({ op: "set", ids: [A], status: "approved" }, "POST"))).status).toBe(400);
    expect((await s.fetch("/api/reviews", json({ op: "restore", previous: { "not/a-real-id": { status: "approved", comment: "x", updatedAt: 1, contentHash: "tampered" } } }, "POST"))).status).toBe(400);
    expect(await Bun.file(s.store).exists()).toBe(false);
  });
});

describe("asks about a part or a task group", () => {
  const ask = (t: TestServer, id: string, body: unknown, method = "PUT"): Promise<Response> => t.fetch(`/api/asks/${id}`, json(body, method));
  const del = (t: TestServer, id: string, base?: string): Promise<Response> => t.fetch(`/api/asks/${id}${base === undefined ? "" : `?base=${base}`}`, { method: "DELETE", headers: { origin: ORIGIN } });
  test("an ask is saved with no hash, listed with the marks, changed and deleted", async () => {
    s = await testServer();
    const res = await ask(s, "wave/W1", { status: "question", comment: "why this order?", base: null });
    expect(res.status).toBe(200);
    const first = Ask.parse(await res.json());
    expect(first).toMatchObject({ status: "question", comment: "why this order?" });
    expect((await ask(s, "group/W1/01-alpha/A1", { status: "change", comment: "split it", base: null })).status).toBe(200);
    const got = ReviewReply.parse(await (await s.fetch("/api/reviews")).json());
    expect(Object.keys(got.asks).sort()).toEqual(["group/W1/01-alpha/A1", "wave/W1"]);
    expect(got.marks).toEqual({});
    const second = Ask.parse(await (await ask(s, "wave/W1", { status: "change", comment: "later", base: first.updatedAt })).json());
    expect((await stored(s)).asks["wave/W1"]).toMatchObject({ status: "change", comment: "later" });
    expect((await del(s, "wave/W1", String(second.updatedAt))).status).toBe(204);
    expect(Object.keys((await stored(s)).asks)).toEqual(["group/W1/01-alpha/A1"]);
  });
  test("an older ask cannot replace a newer one: the second tab's write is refused with the ask the server holds", async () => {
    s = await testServer();
    const newer = Ask.parse(await (await ask(s, "wave/W1", { status: "question", comment: "tab B: why first?", base: null })).json());
    const stale = await ask(s, "wave/W1", { status: "change", comment: "tab A: swap them", base: null });
    expect(stale.status).toBe(409);
    expect(Conflict.parse(await stale.json()).current?.ask).toMatchObject({ status: "question", comment: "tab B: why first?", updatedAt: newer.updatedAt });
    expect((await stored(s)).asks["wave/W1"]).toMatchObject({ comment: "tab B: why first?" });
  });
  test("DELETE without a base is 400, with a stale base 409, and neither removes the ask", async () => {
    s = await testServer();
    const mine = Ask.parse(await (await ask(s, "wave/W1", { status: "question", comment: "why?", base: null })).json());
    expect((await del(s, "wave/W1")).status).toBe(400);
    expect((await del(s, "wave/W1", "null")).status).toBe(409);
    expect((await del(s, "wave/W1", String(mine.updatedAt - 1))).status).toBe(409);
    expect((await stored(s)).asks["wave/W1"]).toBeDefined();
    expect((await del(s, "wave/W1", String(mine.updatedAt))).status).toBe(204);
  });
  test("an unknown group, an issue id, a verdict that is not an ask, a client hash and a body with no base are refused", async () => {
    s = await testServer();
    expect((await ask(s, "wave/W99", { status: "question", comment: "", base: null })).status).toBe(400);
    expect((await ask(s, A, { status: "question", comment: "", base: null })).status).toBe(400);
    expect((await ask(s, "wave/W1", { status: "approved", comment: "", base: null })).status).toBe(400);
    expect((await ask(s, "wave/W1", { status: "question", comment: "", contentHash: "x", base: null })).status).toBe(400);
    expect((await ask(s, "wave/W1", { status: "question", comment: "x".repeat(10_001), base: null })).status).toBe(400);
    expect((await ask(s, "wave/W1", { status: "question", comment: "words" })).status).toBe(400);
    expect(await Bun.file(s.store).exists()).toBe(false);
  });
});

describe("the apply result resource", () => {
  test("it has its own validator: it moves with the file, and the plan's never does", async () => {
    s = await testServer({ applied: true });
    const planTag = (await s.fetch("/data/plan.json")).headers.get("etag");
    expect(await (await s.fetch("/data/applied.json")).json()).toEqual({ kind: "none" });
    const tags = new Set<string>();
    for (let n = 0; n < 4; n++) {
      await Bun.sleep(5);
      await Bun.write(join(s.dir, "applied.json"), JSON.stringify({ ...(await Bun.file(join(import.meta.dir, "data/applied.example.json")).json()), plan: "another-plan", updatedAt: `2026-12-14T09:30:${String(10 + n)}Z` }));
      const res = await s.fetch("/data/applied.json");
      expect(await res.json()).toEqual({ kind: "other" });
      tags.add(res.headers.get("etag") ?? "");
      expect((await s.fetch("/data/plan.json")).headers.get("etag")).toBe(planTag);
    }
    // The same content is the same validator, so a poll that sees no change gets a 304.
    expect(tags.size).toBe(1);
    const tag = [...tags][0] ?? "";
    expect((await s.fetch("/data/applied.json", { headers: { "if-none-match": tag } })).status).toBe(304);
  });
});

describe("error paths answer in words, never a crash", () => {
  test("a body that is too big, not JSON or the wrong shape, a method a route does not take, and an unknown route", async () => {
    s = await testServer();
    const h = (await hashesOf(s)).get(A) ?? "";
    const raw = (path: string, method: string, body: string, type = "application/json"): Promise<Response> => s!.fetch(path, { method, headers: { origin: ORIGIN, "content-type": type }, body });
    expect((await raw(url(A), "PUT", JSON.stringify({ status: "question", comment: "x".repeat(70_000), seen: h, base: null }))).status).toBe(413);
    expect((await raw(url(A), "PUT", "{not json")).status).toBe(400);
    expect((await raw(url(A), "PUT", "[]")).status).toBe(400);
    expect((await raw(url(A), "PUT", "x", "text/plain")).status).toBe(415);
    expect((await s.fetch(url(A))).status).toBe(405);
    expect((await s.fetch("/api/reviews", json({}, "PUT"))).status).toBe(405);
    expect((await s.fetch(`/api/changes/${encodeURIComponent(A)}`, json({}, "POST"))).status).toBe(405);
    expect((await s.fetch("/api/changes/nope%2Fx")).status).toBe(404);
    expect((await s.fetch("/api/asks/wave%2FW1")).status).toBe(405);
    expect((await s.fetch("/api/reviews/%E0%A4%A")).status).toBe(400);
    expect((await s.fetch("/api/reviews", json({ op: "approve", opId: "op-12345678", seen: { [A]: h } }, "POST"))).status).toBe(400);
    expect((await s.fetch("/api/nope")).status).toBe(404);
    expect((await s.fetch("/data/plan.json?ds=nope")).status).toBe(404);
    expect((await s.fetch("/data/sections.json?id=nope")).status).toBe(404);
    expect(await Bun.file(s.store).exists()).toBe(false);
  });
});

describe("the test hook", () => {
  test("/api/health is not served unless the server was started with the test hook", async () => {
    s = await testServer();
    expect((await s.fetch("/api/health")).status).toBe(404);
  });
});

describe("a damaged store", () => {
  const good = { status: "approved", comment: "", updatedAt: 1, contentHash: "h" };
  test("a bad entry is quarantined on the next write, and every good entry is kept", async () => {
    s = await testServer({ storeText: JSON.stringify({ version: 2, marks: { [A]: { ...good, updatedAt: "yesterday" }, [B]: good }, asks: {} }) });
    const got = ReviewReply.parse(await (await s.fetch("/api/reviews")).json());
    expect(Object.keys(got.marks)).toEqual([B]);
    const seen = (await hashesOf(s)).get(C) ?? "";
    expect((await s.fetch(url(C), markBody("question", "?", seen))).status).toBe(200);
    expect(Object.keys((await stored(s)).marks).sort()).toEqual([B, C].sort());
    const q = readdirSync(s.dir).filter((f) => f.startsWith("rv.json.quarantine-"));
    expect(q.length).toBe(1);
    expect(await Bun.file(join(s.dir, q[0] ?? "")).json()).toEqual({ [A]: { ...good, updatedAt: "yesterday" } });
  });
  test("a truncated or non-object store answers 503 and is never written over", async () => {
    for (const text of ['{"01-alpha/A1-1": {"status": "appr', "[1,2]", '{"version": 3, "marks": {}}']) {
      s?.close();
      s = await testServer({ storeText: text });
      const seen = (await hashesOf(s)).get(A) ?? "";
      expect((await s.fetch("/api/reviews")).status).toBe(503);
      expect((await s.fetch(url(A), markBody("approved", "", seen))).status).toBe(503);
      expect((await s.fetch("/api/reviews", json({ op: "approve", opId: "op-12345678", seen: { [A]: seen }, base: { [A]: null } }, "POST"))).status).toBe(503);
      expect(await Bun.file(s.store).text()).toBe(text);
    }
  });
  test("a version 1 store: marks on issues are kept (out of date), the old part and group marks are quarantined with one log line", async () => {
    const v1 = { [A]: good, "wave/W1": good, "slice/W1/01-alpha/A1": good };
    s = await testServer({ storeText: JSON.stringify(v1) });
    const got = ReviewReply.parse(await (await s.fetch("/api/reviews")).json());
    expect(Object.keys(got.marks)).toEqual([A]);
    expect(got.marks[A]?.outdated).toBe(true);
    const seen = (await hashesOf(s)).get(B) ?? "";
    expect((await s.fetch(url(B), markBody("approved", "", seen))).status).toBe(200);
    const now = await stored(s);
    expect(now.version).toBe(2);
    expect(Object.keys(now.marks).sort()).toEqual([A, B].sort());
    expect(s.logs.filter((l) => l.includes("invalid entries"))).toHaveLength(1);
    const q = readdirSync(s.dir).filter((f) => f.startsWith("rv.json.quarantine-"));
    expect(Object.keys(await Bun.file(join(s.dir, q[0] ?? "")).json()).sort()).toEqual(["slice/W1/01-alpha/A1", "wave/W1"]);
  });
  test("a version 1 store of {} reads as an empty version 2 store and is not rewritten by reading", async () => {
    s = await testServer({ storeText: "{}" });
    expect(ReviewReply.parse(await (await s.fetch("/api/reviews")).json())).toEqual({ marks: {}, asks: {}, ignoredReplies: 0 });
    expect(await Bun.file(s.store).text()).toBe("{}");
  });
});

describe("data", () => {
  test("the boot data is gzipped, has an ETag and answers 304; it carries no sections", async () => {
    s = await testServer();
    const res = await s.fetch("/data/plan.json", { headers: { "accept-encoding": "gzip" } });
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const etag = res.headers.get("etag") ?? "";
    expect(etag).not.toBe("");
    expect((await s.fetch("/data/plan.json", { headers: { "if-none-match": etag } })).status).toBe(304);
    const plain = await (await s.fetch("/data/plan.json")).text();
    expect(plain.includes('"sections"')).toBe(false);
    expect((await s.fetch(`/data/sections.json?id=${encodeURIComponent(A)}`)).status).toBe(200);
  });
  test("every issue carries its hash, and the boot data stays within its size limit", async () => {
    s = await testServer();
    const res = await s.fetch("/data/plan.json", { headers: { "accept-encoding": "gzip" } });
    const gz = new Uint8Array(await res.arrayBuffer());
    expect(gz.byteLength).toBeLessThanOrEqual(120_000);
    const plan = PlanPayload.parse(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(gz))));
    expect(plan.issues.length).toBe(859);
    expect(plan.issues.every((i) => /^sha256:[0-9a-f]{64}$/.test(i.hash))).toBe(true);
    expect(new Set(plan.issues.map((i) => i.hash)).size).toBe(859);
    expect(plan.unassigned).toEqual([]);
  });
  test("the payload carries the plan digest: sha256 and 64 hex, the digest of the issue hashes it also carries", async () => {
    s = await testServer();
    const plan = PlanPayload.parse(await (await s.fetch("/data/plan.json")).json());
    expect(plan.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(plan.digest).toBe(planDigestOf("demo", new Map(plan.issues.map((i) => [`${i.plan}/${i.key}`, i.hash]))));
  });
  test("estimate_tasks on an epic reaches the page, a null does not, and it changes no hash and no digest", async () => {
    s = await testServer({ copyData: true });
    const before = PlanPayload.parse(await (await s.fetch("/data/plan.json")).json());
    const file = ReviewFile.parse(await Bun.file(join(s.dir, "review.next.json")).json());
    const epic = file.issues.find((i) => i.type === "Epic");
    const task = file.issues.find((i) => i.type === "Task");
    if (!epic || !task) throw new Error("fixture has no epic and task");
    epic.estimate_tasks = 7;
    task.estimate_tasks = null;
    await Bun.sleep(5);
    await Bun.write(join(s.dir, "review.next.json"), JSON.stringify(file));
    const after = PlanPayload.parse(await (await s.fetch("/data/plan.json")).json());
    const of = (p: typeof after, id: string): (typeof after.issues)[number] | undefined => p.issues.find((i) => `${i.plan}/${i.key}` === id);
    expect(of(after, `${epic.plan}/${epic.key}`)?.estimate_tasks).toBe(7);
    expect(of(after, `${task.plan}/${task.key}`)).not.toHaveProperty("estimate_tasks");
    expect(after.digest).toBe(before.digest);
    expect(after.issues.map((i) => i.hash)).toEqual(before.issues.map((i) => i.hash));
  });
});

describe("headers on every response", () => {
  const want = (res: Response): void => {
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const csp = res.headers.get("content-security-policy") ?? "";
    for (const part of ["default-src 'self'", "img-src 'self' data:", "form-action 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'"]) expect(csp).toContain(part);
    expect(csp).toMatch(/script-src 'self' 'sha256-[A-Za-z0-9+/]+=*'/);
  };
  test("static files, the API, data, a 304, a 404, a 403 and a 421 all carry them", async () => {
    s = await testServer();
    for (const path of ["/", "/app.js", "/app.css", "/api/reviews", "/api/datasets", "/api/health", "/data/applied.json", "/data/plan.json", `/data/sections.json?id=${encodeURIComponent(A)}`, "/nope", "/api/nope"]) want(await s.fetch(path));
    want(await s.fetch(url(A), { method: "PUT", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" }));
    want(await s.fetch(url(A), json({ status: "approved", comment: "" })));
    want(await s.fetch("http://evil.example:4999/api/reviews"));
    const etag = (await s.fetch("/data/plan.json")).headers.get("etag") ?? "";
    const again = await s.fetch("/data/plan.json", { headers: { "if-none-match": etag } });
    expect(again.status).toBe(304);
    want(again);
  });
  test("the script hash in the policy is the hash of the inline script in index.html", async () => {
    s = await testServer();
    const page = await (await s.fetch("/")).text();
    const inline = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? "";
    expect(inline).toContain("review-theme");
    const hash = new Bun.CryptoHasher("sha256").update(inline).digest("base64");
    expect((await s.fetch("/")).headers.get("content-security-policy")).toContain(`'sha256-${hash}'`);
  });
  test("the page has no inline event handler and no inline script besides the hashed one", async () => {
    const page = await Bun.file(join(import.meta.dir, "..", "index.html")).text();
    expect(page.match(/<script(?![^>]*\bsrc=)[^>]*>/g)?.length).toBe(1);
    expect(page).not.toMatch(/\son[a-z]+=/);
  });
});

describe("compression and validators", () => {
  test("gzip;q=0 and identity get the plain body; gzip gets a weak ETag; both validators revalidate", async () => {
    s = await testServer();
    const gz = await s.fetch("/data/plan.json", { headers: { "accept-encoding": "gzip, deflate;q=0.5" } });
    expect(gz.headers.get("content-encoding")).toBe("gzip");
    expect(gz.headers.get("etag")).toMatch(/^W\//);
    for (const h of ["gzip;q=0", "identity", "deflate", "*;q=0", "br;q=0, gzip;q=0"]) {
      const res = await s.fetch("/data/plan.json", { headers: { "accept-encoding": h } });
      expect(res.headers.get("content-encoding")).toBeNull();
      expect(res.headers.get("etag")).not.toMatch(/^W\//);
    }
    expect((await s.fetch("/data/plan.json", { headers: { "accept-encoding": "*" } })).headers.get("content-encoding")).toBe("br");
    expect((await s.fetch("/data/plan.json", { headers: { "accept-encoding": "br;q=0, gzip" } })).headers.get("content-encoding")).toBe("gzip");
    const strong = (await s.fetch("/data/plan.json")).headers.get("etag") ?? "";
    expect((await s.fetch("/data/plan.json", { headers: { "accept-encoding": "gzip", "if-none-match": strong } })).status).toBe(304);
  });
  test("brotli goes to a client that takes it, is smaller than gzip, and decodes to the same bytes", async () => {
    s = await testServer();
    const br = await s.fetch("/data/plan.json", { headers: { "accept-encoding": "br, gzip" } });
    expect(br.headers.get("content-encoding")).toBe("br");
    const brBytes = new Uint8Array(await br.arrayBuffer());
    const gzBytes = new Uint8Array(await (await s.fetch("/data/plan.json", { headers: { "accept-encoding": "gzip" } })).arrayBuffer());
    expect(brBytes.byteLength).toBeLessThan(gzBytes.byteLength);
    const { brotliDecompressSync } = await import("node:zlib");
    expect(new TextDecoder().decode(brotliDecompressSync(brBytes))).toBe(new TextDecoder().decode(Bun.gunzipSync(gzBytes)));
  });
  test("a big marks answer is gzipped for a client that takes it, a small one is not, and both parse alike", async () => {
    s = await testServer();
    const h = await hashesOf(s);
    const ids = await taskIds(200);
    await s.fetch("/api/reviews", json({ op: "approve", opId: "op-big00001", seen: Object.fromEntries(ids.map((id) => [id, h.get(id) ?? ""])), base: Object.fromEntries(ids.map((id) => [id, null])) }, "POST"));
    const gz = await s.fetch("/api/reviews", { headers: { "accept-encoding": "gzip" } });
    expect(gz.headers.get("content-encoding")).toBe("gzip");
    const plain = await s.fetch("/api/reviews");
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await gz.arrayBuffer()))))).toEqual(await plain.json());
    expect((await s.fetch("/api/datasets", { headers: { "accept-encoding": "gzip" } })).headers.get("content-encoding")).toBeNull();
  });
  test("the task summaries come in their own file, not in the boot data", async () => {
    s = await testServer();
    const plan = await (await s.fetch("/data/plan.json")).text();
    expect(plan.includes('"summary"')).toBe(false);
    const sums = await (await s.fetch("/data/summaries.json")).json();
    expect(Object.keys(sums).length).toBeGreaterThan(500);
    expect(typeof sums[A]).toBe("string");
  });
  test("a replaced file with the same mtime and size is still seen when its identity changes", async () => {
    s = await testServer({ copyData: true });
    const file = join(s.dir, "review.next.json");
    const T = 1_700_000_000;
    utimesSync(file, T, T);
    const before = (await s.fetch("/data/plan.json")).headers.get("etag");
    const text = await Bun.file(file).text();
    const i = text.indexOf('"title": "') + '"title": "'.length;
    await Bun.write(`${file}.new`, `${text.slice(0, i)}X${text.slice(i + 1)}`);
    expect((await Bun.file(`${file}.new`).text()).length).toBe(text.length);
    utimesSync(`${file}.new`, T, T);
    renameSync(`${file}.new`, file);
    expect(statSync(file).mtimeMs).toBe(T * 1000);
    expect((await s.fetch("/data/plan.json")).headers.get("etag")).not.toBe(before);
  });
});

describe("saving while others read", () => {
  test("160 concurrent PUTs and 1,200 GETs: every answer is 200 and every mark is kept", async () => {
    s = await testServer();
    const srv = s;
    const ids = await taskIds(160);
    const h = await hashesOf(srv);
    const calls = [...ids.map((id) => srv.fetch(url(id), markBody("approved", id, h.get(id) ?? ""))), ...Array.from({ length: 1200 }, () => srv.fetch("/api/reviews"))];
    const statuses = (await Promise.all(calls)).map((r) => r.status);
    expect(statuses.filter((c) => c !== 200)).toEqual([]);
    expect(Object.keys((await stored(srv)).marks).length).toBe(160);
  }, 30_000);
});

// ---- a plan the server cannot show honestly is refused at load, with a sentence that names the issue (R4-24)
describe("a draft that the page cannot show honestly", () => {
  type Edit = (i: ReviewFileT["issues"][number], all: ReviewFileT["issues"]) => void;
  /** Serve a copy of the plan in which issue A has been changed, and answer what the boot data says. */
  const refused = async (edit: Edit): Promise<{ status: number; error: string }> => {
    s = await testServer({ copyData: true });
    const file = join(s.dir, "review.next.json");
    const data = ReviewFile.parse(await Bun.file(file).json());
    for (const i of data.issues) if (`${i.plan}/${i.key}` === A) edit(i, data.issues);
    await Bun.write(file, JSON.stringify(data));
    const res = await s.fetch("/data/plan.json");
    return { status: res.status, error: res.status === 503 ? String(((await res.json()) as { error: string }).error) : "" };
  };
  test("a blocker that is not in the plan gives 503 and names the issue and the blocker", async () => {
    const r = await refused((i) => void (i.blocked_by = [...i.blocked_by, "NOPE-9"]));
    expect(r.status).toBe(503);
    expect(r.error).toContain(A);
    expect(r.error).toContain("NOPE-9");
    const x = await refused((i) => void (i.cross_blocked_by = [...i.cross_blocked_by, "no-plan/NOPE-9"]));
    expect([x.status, x.error.includes(A), x.error.includes("no-plan/NOPE-9")]).toEqual([503, true, true]);
  });
  test("a parent that is not in the plan gives 503 and names the issue and the parent", async () => {
    const r = await refused((i) => void (i.parent = "NOPE-1"));
    expect(r.status).toBe(503);
    expect(r.error).toContain(A);
    expect(r.error).toContain("NOPE-1");
  });
  test("a blank title gives 503 and names the issue", async () => {
    for (const title of ["", "   \t "]) {
      const r = await refused((i) => void (i.title = title));
      expect([r.status, r.error.includes(A), r.error.toLowerCase().includes("title")]).toEqual([503, true, true]);
    }
  });
  test("a blank milestone gives 503 and names the issue", async () => {
    const r = await refused((i) => void (i.milestone = " "));
    expect([r.status, r.error.includes(A), r.error.toLowerCase().includes("milestone")]).toEqual([503, true, true]);
  });
  test("a body over the GitHub limit of 65,536 characters gives 503 and names the issue, and 65,536 is still fine", async () => {
    const over = await refused((i) => void (i.sections = [{ heading: "Outcome", body: "x".repeat(65_537) }]));
    expect([over.status, over.error.includes(A), over.error.includes("65,536")]).toEqual([503, true, true]);
    const exact = await refused((i) => void (i.sections = [{ heading: "Outcome", body: "x".repeat(65_536 - "## Outcome\n\n".length) }]));
    expect(exact.status).toBe(200);
  });
  test("the real plan has none of these, so it loads", async () => {
    s = await testServer();
    expect((await s.fetch("/data/plan.json")).status).toBe(200);
  });
});

// ---- the request path: Host and media type (R4-42)
describe("what a request must look like", () => {
  test("a request with no Host header gets 400 and the server keeps answering", async () => {
    s = await testServer();
    const app = await rawApp();
    try {
      const head = async (request: string): Promise<string> => (await rawRequest(app.port, request)).split("\r\n")[0] ?? "";
      expect(await head("GET /api/datasets HTTP/1.0\r\n\r\n")).toContain(" 400 ");
      expect(await head("GET /data/plan.json HTTP/1.0\r\n\r\n")).toContain(" 400 ");
      expect(await head("GET /api/datasets HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")).toContain(" 200 ");
      expect(app.logs.filter((l) => l.includes("server error"))).toEqual([]);
    } finally {
      app.stop();
    }
  });
  test("the media type of a write is compared exactly, with an optional charset", async () => {
    s = await testServer();
    const h = (await hashesOf(s)).get(A) ?? "";
    const body = JSON.stringify({ status: "approved", comment: "", seen: h, base: null });
    const put = (contentType: string): Promise<Response> => (s as TestServer).fetch(url(A), { method: "PUT", headers: { "content-type": contentType, origin: ORIGIN }, body });
    for (const bad of ["application/jsonp", "application/json-patch+json", "text/plain", "application/jsonx; charset=utf-8", "xapplication/json"]) expect([bad, (await put(bad)).status]).toEqual([bad, 415]);
    for (const good of ["application/json; charset=utf-8", "Application/JSON", "application/json;charset=UTF-8"]) expect([good, (await put(good)).status === 415]).toEqual([good, false]);
  });
});

// ---- a big plan builds off the request path (R4-37)
describe("a big plan", () => {
  test("a plan that rebuilds, and the first brotli answer, never hold up another plan's requests", async () => {
    const big = await bigPlan(6);
    try {
      const app = await createApp({ config: await loadConfig(big.config), dev: true, log: () => undefined });
      const ask = (path: string, headers: Record<string, string> = {}): Promise<Response> => app.fetch(new Request(new URL(path, ORIGIN), { headers }));
      expect((await ask("/api/reviews?ds=small")).status).toBe(200);
      const start = performance.now();
      const first = ask("/data/plan.json?ds=big", { "accept-encoding": "br" });
      let finished = false;
      void first.then(() => void (finished = true));
      // The event loop is what every request waits for: ask a small plan over and over, and look at the longest stretch with no turn of the loop.
      let longest = 0;
      let last = performance.now();
      while (!finished) {
        expect((await ask("/api/reviews?ds=small")).status).toBe(200);
        await Bun.sleep(1);
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
      }
      const res = await first;
      console.log(`big plan first br answer after ${Math.round(performance.now() - start)} ms; longest stretch without a request answered ${Math.round(longest)} ms`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-encoding")).toBe("br");
      const { brotliDecompressSync } = await import("node:zlib");
      expect(JSON.parse(new TextDecoder().decode(brotliDecompressSync(new Uint8Array(await res.arrayBuffer())))).issues.length).toBe(big.issues);
      expect(longest).toBeLessThan(50);
      await app.close();
    } finally {
      big.remove();
    }
  }, 60_000);
  test("it logs one warning when it is over 3,000 issues, and a plan of 859 does not", async () => {
    const big = await bigPlan(4);
    try {
      const logs: string[] = [];
      const app = await createApp({ config: await loadConfig(big.config), dev: true, log: (m) => logs.push(m) });
      for (let k = 0; k < 3; k++) await app.fetch(new Request(new URL("/data/plan.json?ds=big", ORIGIN)));
      await app.fetch(new Request(new URL("/data/plan.json?ds=small", ORIGIN)));
      const warned = logs.filter((l) => l.includes("boot payload will pass the Slow 4G budget; split plan.json (R4-38)"));
      expect(warned).toHaveLength(1);
      expect(warned[0]).toContain("big");
      expect(warned[0]).toContain(String(big.issues));
      expect(logs.filter((l) => l.includes("small") && l.includes("boot payload"))).toEqual([]);
      await app.close();
    } finally {
      big.remove();
    }
  }, 60_000);
});

/** A config with the real plan ("small") and the same plan cloned `copies` times under new plan names ("big"), each with its own store. */
async function bigPlan(copies: number): Promise<{ config: string; issues: number; remove: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), "taskrock-big-"));
  const src = ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json());
  const issues = Array.from({ length: copies }, (_, c) => {
    const rename = (p: string): string => (c === 0 ? p : `${p}-c${c}`);
    return src.issues.map((i) => ({ ...i, plan: rename(i.plan), cross_blocked_by: i.cross_blocked_by.map((x) => `${rename(x.split("/")[0] ?? "")}/${x.split("/").slice(1).join("/")}`) }));
  }).flat();
  await Bun.write(join(dir, "big.json"), JSON.stringify({ issues }));
  const entry = (id: string, review: string, reviews: string): Record<string, string> => ({ id, name: id, review, proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(DATA, "schedule.json"), reviews: join(dir, reviews) });
  await Bun.write(join(dir, "config.json"), JSON.stringify({ datasets: [entry("small", join(DATA, "review.next.json"), "small-rv.json"), entry("big", join(dir, "big.json"), "big-rv.json")] }));
  return { config: join(dir, "config.json"), issues: issues.length, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The app behind a real socket, for requests that `fetch` cannot make (no Host header). */
async function rawApp(): Promise<{ port: number; logs: string[]; stop: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), "taskrock-raw-"));
  const entry = { id: "raw", name: "raw", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), reviews: join(dir, "rv.json") };
  await Bun.write(join(dir, "config.json"), JSON.stringify({ datasets: [entry] }));
  const logs: string[] = [];
  const app = await createApp({ config: await loadConfig(join(dir, "config.json")), dev: true, log: (m) => logs.push(m) });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
  return { port: server.port ?? 0, logs, stop: () => { void server.stop(true); void app.close(); rmSync(dir, { recursive: true, force: true }); } };
}
/** Send `request` as it is, and read what comes back until the server closes the connection. */
const rawRequest = (port: number, request: string): Promise<string> =>
  new Promise((ok) => {
    let text = "";
    void Bun.connect({ hostname: "127.0.0.1", port, socket: { open: (c) => void c.write(request), data: (_c, d) => void (text += new TextDecoder().decode(d)), close: () => ok(text), error: () => ok(text) } });
  });
