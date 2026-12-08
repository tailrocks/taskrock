import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, renameSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { BulkResult, ReviewFile, ReviewMap } from "../src/schema";
import { json, ORIGIN, taskIds, testServer, type TestServer } from "./fixture";

const A = "01-atlas/A1-1";
const B = "01-atlas/A1-2";
const url = (id: string): string => `/api/reviews/${encodeURIComponent(id)}`;
let s: TestServer | null = null;
afterEach(() => {
  s?.close();
  s = null;
});
const stored = async (t: TestServer): Promise<Record<string, { status: string; comment: string }>> => Bun.file(t.store).json();

describe("who may write", () => {
  test("a foreign Origin, a missing Origin and a text body are refused; the store is not touched", async () => {
    s = await testServer();
    const body = JSON.stringify({ status: "approved", comment: "" });
    expect((await s.fetch(url(A), { method: "PUT", headers: { "content-type": "application/json", origin: "https://evil.example" }, body })).status).toBe(403);
    expect((await s.fetch(url(A), { method: "PUT", headers: { "content-type": "application/json" }, body })).status).toBe(403);
    expect((await s.fetch("/api/reviews", { method: "POST", headers: { "content-type": "text/plain", origin: ORIGIN }, body: JSON.stringify({ op: "set", ids: [A], status: "approved" }) })).status).toBe(415);
    expect((await s.fetch(url(A), { method: "DELETE", headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect(await Bun.file(s.store).exists()).toBe(false);
  });
  test("a request that names another host is refused (DNS rebinding)", async () => {
    s = await testServer();
    const app = s;
    const res = await app.fetch("http://evil.example:4999/api/reviews");
    expect(res.status).toBe(421);
  });
  test("unknown ids, oversize comments and oversize bodies are refused", async () => {
    s = await testServer();
    expect((await s.fetch(url("not/a-real-id"), json({ status: "approved", comment: "" }))).status).toBe(400);
    expect((await s.fetch(url(A), json({ status: "approved", comment: "x".repeat(10_001) }))).status).toBe(400);
    expect((await s.fetch(url(A), json({ status: "approved", comment: "x".repeat(70_000) }))).status).toBe(413);
    expect((await s.fetch("/api/reviews", json({ op: "set", ids: [A, "nope/x"], status: "approved" }, "POST"))).status).toBe(400);
  });
});

describe("Approve all and Undo", () => {
  test("approving keeps every existing comment, dedupes ids, and Undo puts back exactly what was there", async () => {
    s = await testServer();
    await s.fetch(url(A), json({ status: "change", comment: "keep me" }));
    await s.fetch(url(B), json({ status: "approved", comment: "approved, but watch the budget" }));
    const before = await stored(s);
    const res = await s.fetch("/api/reviews", json({ op: "set", ids: [A, A, B, "01-atlas/A1-3"], status: "approved" }, "POST"));
    expect(res.status).toBe(200);
    const out = BulkResult.parse(await res.json());
    expect(out.marks[A]).toMatchObject({ status: "approved", comment: "keep me" });
    expect(out.marks[B]?.comment).toBe("approved, but watch the budget");
    expect(out.previous[A]).toMatchObject({ status: "change" });
    expect(out.previous["01-atlas/A1-3"]).toBeNull();
    const undo = await s.fetch("/api/reviews", json({ op: "restore", undo: out.undo }, "POST"));
    expect(undo.status).toBe(200);
    expect(await stored(s)).toEqual(before);
    // A token works once, and a made-up one never.
    expect((await s.fetch("/api/reviews", json({ op: "restore", undo: out.undo }, "POST"))).status).toBe(410);
    expect((await s.fetch("/api/reviews", json({ op: "restore", undo: "forged" }, "POST"))).status).toBe(410);
  });
  test("restore no longer accepts marks from the client", async () => {
    s = await testServer();
    const res = await s.fetch("/api/reviews", json({ op: "restore", previous: { "not/a-real-id": { status: "approved", comment: "x", updatedAt: 1, contentHash: "forged" } } }, "POST"));
    expect(res.status).toBe(400);
    expect(await Bun.file(s.store).exists()).toBe(false);
  });
});

describe("a damaged store", () => {
  test("a bad entry is quarantined on the next write, and every good entry is kept", async () => {
    const good = { status: "approved", comment: "", updatedAt: 1, contentHash: "h" };
    s = await testServer({ storeText: JSON.stringify({ [A]: { ...good, updatedAt: "yesterday" }, [B]: good }) });
    const got = ReviewMap.parse(await (await s.fetch("/api/reviews")).json());
    expect(Object.keys(got)).toEqual([B]);
    expect((await s.fetch(url("01-atlas/A1-3"), json({ status: "question", comment: "?" }))).status).toBe(200);
    expect(Object.keys(await stored(s)).sort()).toEqual([B, "01-atlas/A1-3"].sort());
    const q = readdirSync(s.dir).filter((f) => f.startsWith("rv.json.quarantine-"));
    expect(q.length).toBe(1);
    expect(await Bun.file(join(s.dir, q[0] ?? "")).json()).toEqual({ [A]: { ...good, updatedAt: "yesterday" } });
  });
  test("a truncated or non-object store answers 503 and is never written over", async () => {
    for (const text of ['{"01-atlas/A1-1": {"status": "appr', "[1,2]"]) {
      s?.close();
      s = await testServer({ storeText: text });
      expect((await s.fetch("/api/reviews")).status).toBe(503);
      expect((await s.fetch(url(A), json({ status: "approved", comment: "" }))).status).toBe(503);
      expect((await s.fetch("/api/reviews", json({ op: "set", ids: [A], status: "approved" }, "POST"))).status).toBe(503);
      expect(await Bun.file(s.store).text()).toBe(text);
    }
  });
});

describe("out of date", () => {
  test("a task group goes out of date when a task inside it changes, not only its own text", async () => {
    s = await testServer({ copyData: true });
    const slice = "slice/W1/01-atlas/A1";
    for (const id of [slice, A, B]) expect((await s.fetch(url(id), json({ status: "approved", comment: "" }))).status).toBe(200);
    const file = join(s.dir, "review.next.json");
    const data = ReviewFile.parse(await Bun.file(file).json());
    for (const i of data.issues) if (`${i.plan}/${i.key}` === B) i.blocked_by = [];
    await Bun.sleep(5);
    await Bun.write(file, JSON.stringify(data));
    const now = ReviewMap.parse(await (await s.fetch("/api/reviews")).json());
    expect(now[slice]?.outdated).toBe(true);
    expect(now[B]?.outdated).toBe(true);
    expect(now[A]?.outdated).toBe(false);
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
    for (const path of ["/", "/app.js", "/app.css", "/api/reviews", "/api/datasets", "/api/health", "/data/plan.json", `/data/sections.json?id=${encodeURIComponent(A)}`, "/nope", "/api/nope"]) want(await s.fetch(path));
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
    for (const h of ["gzip;q=0", "identity", "br", "*;q=0", ""]) {
      const res = await s.fetch("/data/plan.json", { headers: { "accept-encoding": h } });
      expect(res.headers.get("content-encoding")).toBeNull();
      expect(res.headers.get("etag")).not.toMatch(/^W\//);
    }
    expect((await s.fetch("/data/plan.json", { headers: { "accept-encoding": "*" } })).headers.get("content-encoding")).toBe("gzip");
    const strong = (await s.fetch("/data/plan.json")).headers.get("etag") ?? "";
    expect((await s.fetch("/data/plan.json", { headers: { "accept-encoding": "gzip", "if-none-match": strong } })).status).toBe(304);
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
    const calls = [...ids.map((id) => srv.fetch(url(id), json({ status: "approved", comment: id }))), ...Array.from({ length: 1200 }, () => srv.fetch("/api/reviews"))];
    const statuses = (await Promise.all(calls)).map((r) => r.status);
    expect(statuses.filter((c) => c !== 200)).toEqual([]);
    expect(Object.keys(await stored(srv)).length).toBe(160);
  }, 30_000);
});
