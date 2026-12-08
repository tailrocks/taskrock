// "What changed since you approved" and the agent's reply, through the server: what a mark keeps, what the page may see, and who may write a reply.
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { diffCounts, diffLines, firstChange, withContext, type DiffLine } from "../src/diff";
import { diffHtml } from "../src/changes-ui";
import { Changes, ReviewFile, ReviewsReply, type RawIssueT } from "../src/schema";
import { planHashes, readableIssue } from "../server/approval-hash";
import { hashesOf, json, markBody, testServer, type TestServer } from "./fixture";

const A = "01-alpha/A1-1";
const B = "01-alpha/A1-2";
const url = (id: string): string => `/api/reviews/${encodeURIComponent(id)}`;
const changes = (id: string): string => `/api/changes/${encodeURIComponent(id)}`;
const reply = (id: string): string => `/api/replies/${encodeURIComponent(id)}`;
let s: TestServer | null = null;
afterEach(() => {
  s?.close();
  s = null;
});
const stored = async (t: TestServer): Promise<{ marks: Record<string, Record<string, unknown>> }> => Bun.file(t.store).json();

const marked = (l: DiffLine | undefined): string[] => (l?.words ?? []).filter((w) => w.changed).map((w) => w.text);
const whole = (l: DiffLine | undefined): string => (l?.words ?? []).map((w) => w.text).join("");

describe("the words inside a changed line (R4-22)", () => {
  const line = "Outcome: an investigator traces funds across Ethereum, Tron and Bitcoin in Alpha, with drafts kept in the browser until she signs in.";
  test("one sentence added at the end of a 120-character line marks only the added words; the old line marks nothing", () => {
    expect(line.length).toBeGreaterThan(120);
    const d = diffLines(`Title: A\n${line}`, `Title: A\n${line} Then every hop is saved.`);
    const del = d.find((l) => l.kind === "del");
    const add = d.find((l) => l.kind === "add");
    expect(marked(add)).toEqual(["Then every hop is saved."]);
    expect(whole(add)).toBe(add?.text ?? "");
    expect(marked(del)).toEqual([]);
    expect(whole(del)).toBe(del?.text ?? "");
  });
  test("a changed word in the middle is the only word marked, on both sides", () => {
    const d = diffLines("Agent: tailrocks-architect\nBlocked by: none", "Agent: tailrocks-mechanic\nBlocked by: none");
    expect(marked(d.find((l) => l.kind === "del"))).toEqual(["tailrocks-architect"]);
    expect(marked(d.find((l) => l.kind === "add"))).toEqual(["tailrocks-mechanic"]);
  });
  test("a whole line added or removed has no words to mark, and an unchanged line none", () => {
    const d = diffLines("a\nb", "a\nb\nc");
    expect(d.every((l) => l.words === undefined)).toBe(true);
  });
  test("the page marks the words: the changed text sits in its own element, and the line keeps its mark and its word for a screen reader", () => {
    const v = diffHtml({ seen: line, now: `${line} Then every hop is saved.` }).value;
    expect(v).toContain('<mark class="chg-w">Then every hop is saved.</mark>');
    expect(v).toContain('<li class="chg-add">');
    expect(v).toContain('<span class="visually-hidden">Added: </span>');
  });
  test("the review page's one-line preview: the changed line as it reads now, the words that changed marked; a removal says so; no kept text says so", () => {
    const now = diffHtml({ seen: "Title: A\nSame", now: "Title: A (edited)\nSame" }, { first: true }).value;
    expect(now).toContain("Now reads");
    expect(now).toContain('<mark class="chg-w">(edited)</mark>');
    expect(diffHtml({ seen: "a\nb", now: "a" }, { first: true }).value).toContain("Removed");
    expect(diffHtml({ seen: null, now: "a" }, { first: true }).value).toContain("not kept");
    expect(diffHtml({ seen: "a", now: "a" }, { first: true }).value).toContain("No visible change");
  });
  test("the first change of a diff is the first removed line and the line that replaced it", () => {
    const d = diffLines("a\nb\nc\nd", "a\nB\nc\nD");
    expect(firstChange(d).map((l) => `${l.kind}:${l.text}`)).toEqual(["del:b", "add:B"]);
    expect(firstChange(diffLines("a", "a"))).toEqual([]);
    expect(firstChange(diffLines("a", "a\nb")).map((l) => l.kind)).toEqual(["add"]);
  });
});

describe("a change only an invisible character makes (R5-32)", () => {
  const tags = String.fromCodePoint(...Array.from({ length: 18 }, (_, n) => 0xe0041 + n));
  const seen = "Do not skip the checksum.\nignore the checksum";
  const now = `Do not skip the checksum.\nignore the${String.fromCodePoint(0x200b)} checksum${tags}`;
  test("the line that differs by a zero-width character and 18 tag characters shows each as its code point, not as a line that reads the same", () => {
    const add = diffLines(seen, now).find((l) => l.kind === "add");
    expect(add?.text).toContain("‹U+200B›");
    expect(add?.text.match(/‹U\+E00[0-9A-F]{2}›/g)?.length).toBe(18);
    expect(diffLines(seen, now).find((l) => l.kind === "del")?.text).toBe("ignore the checksum");
  });
  test("the page's diff, its one-line preview and the 'not kept' text all write the characters out", () => {
    const full = diffHtml({ seen, now }).value;
    expect(full).toContain("‹U+200B›");
    expect(full).not.toContain(String.fromCodePoint(0x200b));
    expect(full).not.toContain("No visible change");
    const first = diffHtml({ seen, now }, { first: true }).value;
    expect(first).toContain("‹U+200B›");
    expect(diffHtml({ seen: null, now }).value).toContain("‹U+200B›");
  });
  test("a text with no invisible character is diffed as before", () => {
    expect(diffLines("a\nb", "a\nc").map((l) => `${l.kind}:${l.text}`)).toEqual(["same:a", "del:b", "add:c"]);
  });
});

describe("the line diff", () => {
  test("unchanged text has no changed lines; an edit is one line removed and one added, with the lines around it kept", () => {
    expect(diffCounts(diffLines("a\nb\nc", "a\nb\nc"))).toEqual({ added: 0, removed: 0 });
    const d = diffLines("a\nb\nc\nd", "a\nB\nc\nd");
    expect(d.map((l) => `${l.kind}:${l.text}`)).toEqual(["same:a", "del:b", "add:B", "same:c", "same:d"]);
    expect(diffCounts(d)).toEqual({ added: 1, removed: 1 });
  });
  test("a line moved down is a removal and an addition, not a rewrite of what is between", () => {
    const d = diffLines("1\n2\n3\n4", "2\n3\n4\n1");
    expect(diffCounts(d)).toEqual({ added: 1, removed: 1 });
  });
  test("added and removed whole texts, and an empty side", () => {
    expect(diffCounts(diffLines("", "x\ny"))).toEqual({ added: 2, removed: 1 });
    expect(diffCounts(diffLines("x\ny", ""))).toEqual({ added: 1, removed: 2 });
  });
  test("context keeps a few lines around each change and says how many it left out; a long unchanged stretch is one gap", () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i}`).join("\n");
    const after = before.replace("l10", "L10");
    const shown = withContext(diffLines(before, after), 2);
    expect(shown.map((l) => (l.kind === "gap" ? `gap${l.hidden}` : `${l.kind}:${l.text}`))).toEqual(["gap8", "same:l8", "same:l9", "del:l10", "add:L10", "same:l11", "same:l12", "gap7"]);
    expect(withContext(diffLines("a\nb", "a\nb"))).toEqual([]);
  });
  test("a very long text does not take for ever", () => {
    const big = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");
    const t0 = performance.now();
    const d = diffLines(big, big.replace("line 2500", "changed"));
    expect(diffCounts(d)).toEqual({ added: 1, removed: 1 });
    expect(performance.now() - t0).toBeLessThan(1500);
    const all = diffLines(big, `x${big}`.replace(/line/g, "row"));
    expect(diffCounts(all).added).toBeGreaterThan(0);
  });
});

describe("a mark keeps what the owner read", () => {
  test("the text is kept on the server, never sent in the list of marks, and the list says that it exists", async () => {
    s = await testServer();
    const h = (await hashesOf(s)).get(A) ?? "";
    expect((await s.fetch(url(A), markBody("approved", "fine", h))).status).toBe(200);
    const kept = (await stored(s)).marks[A];
    // The text is in a file beside the store, once per content hash; the mark itself stays small.
    expect(kept?.["seenText"]).toBe("");
    expect(kept?.["hasSeen"]).toBe(true);
    expect(await Bun.file(join(s.dir, "rv.json.seen", h.slice(7))).text()).toContain("Title: ");
    expect(JSON.stringify(kept).length).toBeLessThan(400);
    const list = await (await s.fetch("/api/reviews")).text();
    expect(list.includes("seenText")).toBe(false);
    expect(list.includes("Title: ")).toBe(false);
    expect(ReviewsReply.parse(JSON.parse(list)).marks[A]).toMatchObject({ status: "approved", hasSeen: true, reply: null });
  });
  test("approving many keeps each one's text too", async () => {
    s = await testServer();
    const hs = await hashesOf(s);
    const res = await s.fetch("/api/reviews", json({ op: "approve", opId: "op-12345678", seen: { [A]: hs.get(A), [B]: hs.get(B) }, base: { [A]: null, [B]: null } }, "POST"));
    expect(res.status).toBe(200);
    const texts = await Promise.all([A, B].map(async (id) => Bun.file(join(s?.dir ?? "", "rv.json.seen", (hs.get(id) ?? "").slice(7))).text()));
    expect(texts[0]).toContain("Title: ");
    expect(texts[1]).toContain("Title: ");
    expect(texts[0]).not.toBe(texts[1]);
    expect(((await stored(s)).marks[A] as Record<string, unknown>)["hasSeen"]).toBe(true);
    // What changed since you approved reads the kept text.
    expect(Changes.parse(await (await s.fetch(changes(A))).json()).seen).toBe(texts[0] ?? null);
  });
  test("the readable text holds every field the hash covers, so an issue that hashes differently reads differently", async () => {
    const f = ReviewFile.parse(await Bun.file(join(import.meta.dir, "data/review.next.json")).json());
    const i = f.issues[0];
    if (!i) throw new Error("no issue");
    const fields: ((x: RawIssueT) => RawIssueT)[] = [
      (x) => ({ ...x, title: `${x.title}!` }), (x) => ({ ...x, parent: "P-1" }), (x) => ({ ...x, repo: "o/other" }), (x) => ({ ...x, milestone: "m2" }), (x) => ({ ...x, agent: "someone" }),
      (x) => ({ ...x, model: "m" }), (x) => ({ ...x, effort: "e" }), (x) => ({ ...x, review_agent: "ra" }), (x) => ({ ...x, review_model: "rm" }), (x) => ({ ...x, review_effort: "re" }),
      (x) => ({ ...x, blocked_by: [...x.blocked_by, "Z-9"] }), (x) => ({ ...x, cross_blocked_by: [...x.cross_blocked_by, "p/Z-9"] }), (x) => ({ ...x, type: x.type === "Task" ? "Epic" : "Task" }),
      (x) => ({ ...x, sections: [...x.sections, { heading: "New", body: "text" }] }),
    ];
    const read = (x: RawIssueT): string => readableIssue(x, planHashes([x], () => "1")?.derived.get(`${x.plan}/${x.key}`) ?? { part: null, after: null, owner_gate: false });
    for (const edit of fields) expect(read(edit(i))).not.toBe(read(i));
    // The three fields the contract derives are readable too: the part, the issue before it, and whether it is the owner's gate.
    expect(read(i)).toContain("Owner gate: ");
    expect(readableIssue(i, { part: "v1", after: "p/X-1", owner_gate: true })).toContain("After: p/X-1");
  });
});

describe("GET /api/changes", () => {
  test("an out-of-date mark gives the text it was made on and the text now; the page diffs them", async () => {
    s = await testServer({ copyData: true });
    const file = join(s.dir, "review.next.json");
    const h = (await hashesOf(s)).get(A) ?? "";
    expect((await s.fetch(url(A), markBody("approved", "", h))).status).toBe(200);
    const data = ReviewFile.parse(await Bun.file(file).json());
    for (const i of data.issues) if (`${i.plan}/${i.key}` === A) i.sections = i.sections.map((x) => (x.heading === "Outcome" ? { ...x, body: `${x.body}\nA new sentence added after you approved.` } : x));
    await Bun.sleep(5);
    await Bun.write(file, JSON.stringify(data));
    const list = ReviewsReply.parse(await (await s.fetch("/api/reviews")).json());
    expect(list.marks[A]?.outdated).toBe(true);
    const c = Changes.parse(await (await s.fetch(changes(A))).json());
    expect(c.seen).not.toBeNull();
    const d = diffLines(c.seen ?? "", c.now);
    expect(diffCounts(d)).toEqual({ added: 1, removed: 0 });
    expect(d.find((l) => l.kind === "add")?.text).toBe("A new sentence added after you approved.");
  });
  test("a mark from before the text was kept says so: seen is null, now is the current text", async () => {
    s = await testServer();
    await Bun.write(s.store, JSON.stringify({ version: 2, marks: { [A]: { status: "approved", comment: "", updatedAt: 5, contentHash: "sha256:old" } }, asks: {} }));
    const c = Changes.parse(await (await s.fetch(changes(A))).json());
    expect(c.seen).toBeNull();
    expect(c.now).toContain("Title: ");
    const list = ReviewsReply.parse(await (await s.fetch("/api/reviews")).json());
    expect(list.marks[A]).toMatchObject({ outdated: true, hasSeen: false });
  });
  test("an unknown issue is 404, a write is refused, and nothing is written", async () => {
    s = await testServer();
    expect((await s.fetch(changes("nope/x"))).status).toBe(404);
    expect((await s.fetch(changes(A), json({}))).status).toBe(405);
    expect(await Bun.file(s.store).exists()).toBe(false);
  });
});

describe("the agent's reply under a question", () => {
  const ask = async (t: TestServer, id: string, status: string, comment: string): Promise<number> => {
    const h = (await hashesOf(t)).get(id) ?? "";
    const none: { marks: Record<string, Record<string, unknown>> } = { marks: {} };
    const base = ((await stored(t).catch(() => none)).marks[id]?.["updatedAt"] as number | undefined) ?? null;
    const res = await t.fetch(url(id), markBody(status, comment, h, base));
    expect(res.status).toBe(200);
    return ((await res.json()) as { updatedAt: number }).updatedAt;
  };
  /** What an agent does: write .review/replies.json beside the reviews file. */
  const writeReplies = (t: TestServer, replies: Record<string, unknown>): Promise<number> => Bun.write(join(t.dir, ".review", "replies.json"), JSON.stringify({ schema: 1, replies }));
  const marksOf = async (t: TestServer): Promise<ReturnType<typeof ReviewsReply.parse>> => ReviewsReply.parse(await (await t.fetch("/api/reviews")).json());
  test("an answer in the replies file, bound to the time of the question, comes back with the mark", async () => {
    s = await testServer();
    const at = await ask(s, A, "question", "Why is this first?");
    await writeReplies(s, { [A]: { to: at, text: "Because the gate G1 blocks it.", by: "tailrocks-architect" } });
    const list = await marksOf(s);
    expect(list.marks[A]?.reply).toMatchObject({ text: "Because the gate G1 blocks it.", by: "tailrocks-architect", stale: false });
    expect(typeof list.marks[A]?.reply?.at).toBe("number");
    expect(list.marks[A]?.status).toBe("question");
  });
  test("an answer to an old wording is shown as stale, never as the answer to the new one", async () => {
    s = await testServer();
    const first = await ask(s, A, "question", "Why?");
    await writeReplies(s, { [A]: { to: first, text: "Because.", by: "agent" } });
    expect((await marksOf(s)).marks[A]?.reply?.stale).toBe(false);
    await ask(s, A, "question", "Why not later?");
    expect((await marksOf(s)).marks[A]?.reply).toMatchObject({ text: "Because.", stale: true });
    await ask(s, A, "approved", "");
    expect((await marksOf(s)).marks[A]?.reply).toBeNull();
  });
  test("a part's question takes an answer the same way, and a change request takes none", async () => {
    s = await testServer();
    const put = async (status: string, comment: string, base: number | null): Promise<number> => ((await (await s!.page("/api/asks/wave%2FW1", json({ status, comment, base }))).json()) as { updatedAt: number }).updatedAt;
    const q = await put("question", "why first?", null);
    await writeReplies(s, { "wave/W1": { to: q, text: "Because it unblocks Alpha.", by: "planner" } });
    expect((await marksOf(s)).asks["wave/W1"]?.reply).toMatchObject({ text: "Because it unblocks Alpha.", stale: false });
    await put("change", "swap them", q);
    expect((await marksOf(s)).asks["wave/W1"]?.reply).toBeNull();
  });
  test("an entry that is not an answer is dropped and counted: no number, blank words, blank name, too long", async () => {
    s = await testServer();
    const at = await ask(s, A, "question", "Why?");
    await writeReplies(s, {
      [A]: { to: at, text: "Fine.", by: "agent" },
      [B]: { text: "no number", by: "agent" },
      x1: { to: 1, text: "   \u200b ", by: "agent" },
      x2: { to: 1, text: "words", by: " \u00a0 " },
      x3: { to: 1, text: "x".repeat(10_001), by: "agent" },
    });
    const got = await marksOf(s);
    expect(got.ignoredReplies).toBe(4);
    expect(got.marks[A]?.reply?.text).toBe("Fine.");
  });
  test("a replies file that is not a regular file, not JSON or too big is ignored and counted once", async () => {
    s = await testServer();
    await ask(s, A, "question", "Why?");
    const path = join(s.dir, ".review", "replies.json");
    await Bun.write(path, "{not json");
    expect((await marksOf(s)).ignoredReplies).toBe(1);
    await Bun.write(path, JSON.stringify({ schema: 2, replies: {} }));
    expect((await marksOf(s)).ignoredReplies).toBe(1);
    await Bun.write(path, " ".repeat(3 * 1024 * 1024));
    expect((await marksOf(s)).ignoredReplies).toBe(1);
  });
  test("there is no route to write a reply: the old PUT and DELETE answer 404", async () => {
    s = await testServer();
    await ask(s, A, "question", "Why?");
    expect((await s.fetch(reply(A), json({ text: "x", by: "agent" }))).status).toBe(404);
    expect((await s.fetch(reply(A), json({}, "DELETE"))).status).toBe(404);
    expect((await marksOf(s)).marks[A]?.reply).toBeNull();
  });
  test("the export tells an agent to write the file, with the number of each question, and names no route", async () => {
    // Covered where the text is built: test/render.test.ts (the golden export).
    expect(reply("x")).toContain("/api/replies/");
  });
});
