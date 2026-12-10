// Asks: a change or a question about a part or a task group. They hold no hash; each is written over the time the page last saw.
import { AskBody, CLEAN_TEXT, MAX_COMMENT, NEEDS_WORDS, type StoredAskT } from "../../src/schema";
import { fail, json, MAX_PUT, readBody } from "../http";
import { askConflict, stampAfter, type Api, type Call } from "./shared";

/** PUT and DELETE /api/asks/<group>. */
export async function asksRoute(api: Api, { req, url, ds, data }: Call, group: string | undefined): Promise<Response> {
  if (group === undefined || !data.groups.has(group)) return fail(400, "unknown part or task group");
  if (req.method === "PUT") {
    const a = AskBody.safeParse(await readBody(req, MAX_PUT));
    if (!a.success) return fail(400, `the body must be {status: change|question, comment} with words, and a comment of at most ${MAX_COMMENT.toLocaleString("en-US")} characters; ${NEEDS_WORDS}; ${CLEAN_TEXT}`);
    const r = await api.storeOf(ds).transact<{ readonly ok: true; readonly ask: StoredAskT } | { readonly ok: false; readonly cur: StoredAskT | undefined }>(({ asks }) => {
      const cur = asks[group];
      // The same words again are the answer to a request whose reply was lost: say so, whatever `base` the retry carried.
      if (cur && cur.status === a.data.status && cur.comment === a.data.comment) return { write: false, result: { ok: true, ask: cur } };
      if ((cur?.updatedAt ?? null) !== a.data.base) return { write: false, result: { ok: false, cur } };
      const next: StoredAskT = { status: a.data.status, comment: a.data.comment, updatedAt: stampAfter(cur?.updatedAt) };
      asks[group] = next;
      return { write: true, result: { ok: true, ask: next } };
    });
    return r.ok ? json({ ...r.ask, reply: null }) : askConflict(r.cur);
  }
  if (req.method === "DELETE") {
    const raw = url.searchParams.get("base");
    const base = raw === "null" ? null : raw !== null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : undefined;
    if (base === undefined) return fail(400, "DELETE needs ?base=<updatedAt of the ask you saw, or null>");
    const r = await api.storeOf(ds).transact<{ readonly ok: boolean; readonly cur: StoredAskT | undefined }>(({ asks }) => {
      const cur = asks[group];
      if ((cur?.updatedAt ?? null) !== base) return { write: false, result: { ok: false, cur } };
      if (cur) delete asks[group];
      return { write: cur !== undefined, result: { ok: true, cur } };
    });
    return r.ok ? new Response(null, { status: 204 }) : askConflict(r.cur);
  }
  return fail(405, "method not allowed");
}
