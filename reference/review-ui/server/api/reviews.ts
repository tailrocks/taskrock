// The owner's marks: the list (with the agents' answers), one mark written or removed, and the text a mark kept for "What changed since you approved".
import { CLEAN_TEXT, MarkBody, MAX_COMMENT, NEEDS_WORDS, type ChangesT, type StoredMarkT } from "../../src/schema";
import { sha256hex } from "../approval-hash";
import { fail, json, MAX_PUT, readBody } from "../http";
import { loadReplies } from "../replies";
import { bulkRoute } from "./bulk";
import { CHANGED, conflict, flag, replyOf, SOMEONE, stampAfter, type Api, type Call, type Del, type Put } from "./shared";

/** GET /api/reviews (the marks and asks) and POST /api/reviews (Approve many, Undo). */
export async function reviewsRoute(api: Api, c: Call): Promise<Response> {
  const { req, ds, data } = c;
  if (req.method === "GET" || req.method === "HEAD") {
    const { marks, asks } = await api.storeOf(ds).read();
    const replies = await loadReplies(ds.reviews);
    const asked = Object.fromEntries(Object.entries(asks).map(([id, a]) => [id, { ...a, reply: replyOf(a, replies.entries.get(id)) }]));
    const body = JSON.stringify({ marks: Object.fromEntries(Object.entries(marks).map(([id, m]) => [id, flag(m, data.hashes, id, replies.entries)])), asks: asked, ignoredReplies: replies.ignored });
    // The validator is a hash of the answer itself, so it changes when anything the list shows changes: a mark, an ask, an agent's reply, or a plan text that makes a mark out of date.
    const etag = `W/"${sha256hex(body).slice(0, 32)}"`;
    const headers = { etag, "cache-control": "no-cache" };
    if ((req.headers.get("if-none-match") ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === etag.slice(2))) return new Response(null, { status: 304, headers });
    return new Response(req.method === "HEAD" ? null : body, { headers: { ...headers, "content-type": "application/json" } });
  }
  if (req.method === "POST") return bulkRoute(api, c);
  return fail(405, "method not allowed");
}

/** GET /api/changes/<id>: what the owner read when the mark was made, and the issue now: the page diffs them. */
export async function changesRoute(api: Api, { req, ds, data }: Call, id: string | undefined): Promise<Response> {
  const changed = id;
  const read = req.method === "GET" || req.method === "HEAD";
  if (changed === undefined || !data.texts.has(changed)) return fail(404, "unknown id");
  if (!read) return fail(405, "method not allowed");
  const mark = (await api.storeOf(ds).read()).marks[changed];
  const kept = mark ? ((await api.storeOf(ds).seenOf(mark.contentHash)) ?? (mark.seenText !== "" ? mark.seenText : null)) : null;
  const out: ChangesT = { seen: kept, now: data.texts.get(changed) ?? "" };
  return json(out);
}

/** PUT and DELETE /api/reviews/<id>: write or remove one mark. */
export async function markRoute(api: Api, { req, url, ds, data }: Call, id: string | undefined): Promise<Response> {
  if (id === undefined) return fail(400, "bad id");
  const hash = data.hashes.get(id);
  if (req.method === "PUT") {
    if (hash === undefined) return fail(400, "unknown id");
    const m = MarkBody.safeParse(await readBody(req, MAX_PUT));
    if (!m.success) return fail(400, `the body must be {status: approved|change|question, comment, seen, base} with a comment of at most ${MAX_COMMENT.toLocaleString("en-US")} characters; ${NEEDS_WORDS}; ${CLEAN_TEXT}`);
    if (m.data.seen !== hash) return conflict(CHANGED, id, data.hashes, (await api.storeOf(ds).read()).marks[id]);
    const kept = await api.storeOf(ds).keepSeen(hash, data.texts.get(id) ?? "");
    const r = await api.storeOf(ds).transact<Put>(({ marks }) => {
      const cur = marks[id];
      // The same words again are the answer to a request whose reply was lost: say so, whatever `base` the retry carried.
      if (cur && cur.status === m.data.status && cur.comment === m.data.comment && cur.contentHash === hash) return { write: false, result: { kind: "stored", stored: cur } };
      if ((cur?.updatedAt ?? null) !== m.data.base) return { write: false, result: { kind: "conflict", cur } };
      const stored: StoredMarkT = { status: m.data.status, comment: m.data.comment, updatedAt: stampAfter(cur?.updatedAt), contentHash: hash, seenText: "", hasSeen: kept };
      marks[id] = stored;
      return { write: true, result: { kind: "stored", stored } };
    });
    return r.kind === "stored" ? json(flag(r.stored, data.hashes, id)) : conflict(SOMEONE, id, data.hashes, r.cur);
  }
  if (req.method === "DELETE") {
    const raw = url.searchParams.get("base");
    const base = raw === "null" ? null : raw !== null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : undefined;
    if (base === undefined) return fail(400, "DELETE needs ?base=<updatedAt of the mark you saw, or null>");
    const r = await api.storeOf(ds).transact<Del>(({ marks }) => {
      const cur = marks[id];
      // A mark whose issue left the plan (an orphan) can still be removed; an id that is neither is unknown.
      if (!cur && hash === undefined) return { write: false, result: { kind: "unknown" } };
      if ((cur?.updatedAt ?? null) !== base) return { write: false, result: { kind: "conflict", cur } };
      if (cur) delete marks[id];
      return { write: cur !== undefined, result: { kind: "gone" } };
    });
    if (r.kind === "unknown") return fail(404, "unknown id");
    return r.kind === "gone" ? new Response(null, { status: 204 }) : conflict(SOMEONE, id, data.hashes, r.cur);
  }
  return fail(405, "method not allowed");
}
