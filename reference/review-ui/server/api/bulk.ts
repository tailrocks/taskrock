// Approve many issues at once (and take it back): POST /api/reviews. An Approve hands back a one-time Undo token; it remembers what each id held
// before and what the bulk wrote, so Undo puts back only the marks the bulk still owns: a mark written after it stays.
import { BulkBody, type ReviewT, type StoredMarkT } from "../../src/schema";
import { sha256hex } from "../approval-hash";
import type { Dataset } from "../config";
import { fail, json, MAX_POST, readBody } from "../http";
import { flag, stampAfter, UNDO_KEEP, UNDO_TTL, type Api, type Call } from "./shared";

/** Drop what is too old to matter: undo tokens and answered bulk requests live for UNDO_TTL, at most UNDO_KEEP of each. */
function expire(api: Api, now: number): void {
  for (const [k, u] of api.undos) if (now - u.at > UNDO_TTL) api.undos.delete(k);
  for (const [k, d] of api.done) if (now - d.at > UNDO_TTL) api.done.delete(k);
  for (const m of [api.undos, api.done]) {
    while (m.size > UNDO_KEEP) {
      const oldest = m.keys().next().value;
      if (oldest === undefined) break;
      m.delete(oldest);
    }
  }
}

/** The sentence the page says on a part's Approve button while the part holds a request: the same words when the server refuses. */
const RESOLVE_FIRST = "Resolve your request first.";
/** What a refused or empty bulk writes and answers. */
const NOTHING = (): { unchanged: number; previous: Record<string, StoredMarkT | null>; wrote: Record<string, { updatedAt: number; contentHash: string }>; reply: Record<string, ReviewT>; skipped: Record<string, "change" | "question" | "stale"> } => ({ unchanged: 0, previous: {}, wrote: {}, reply: {}, skipped: {} });

async function approve(api: Api, ds: Dataset, hashes: ReadonlyMap<string, string>, texts: ReadonlyMap<string, string>, seen: Readonly<Record<string, string>>, base: Readonly<Record<string, number | null>>, overwrite: boolean, group: string | undefined): Promise<Response> {
  const ids = Object.keys(seen);
  const unknown = ids.filter((i) => !hashes.has(i));
  if (unknown.length > 0) return fail(400, `unknown ids: ${unknown.slice(0, 3).join(", ")}`);
  const changed = ids.filter((i) => seen[i] !== hashes.get(i));
  if (changed.length > 0) return json({ error: `${changed.length === 1 ? "1 item changed" : `${changed.length} items changed`} since you opened them. Nothing was approved.`, changed, reason: "text" }, 409);
  // The text each issue has now is kept (once per hash) before the marks are written: a mark never names text that is not on disk.
  const kept = new Set<string>();
  for (const id of ids) if (await api.storeOf(ds).keepSeen(hashes.get(id) ?? "", texts.get(id) ?? "")) kept.add(id);
  const out = await api.storeOf(ds).transact(({ marks, asks }) => {
    // Approvals stored under an open request would come back, unclicked, when the request is taken back: only the owner's own button on one issue (`overwrite`) goes past it.
    if (group !== undefined && asks[group] !== undefined && !overwrite) return { write: false, result: { held: true, moved: [] as string[], ...NOTHING() } };
    // An approval at the text as it is now is what this request asks for, whoever made it and whenever: it is left as it is, not a conflict.
    const approvedNow = (id: string): boolean => marks[id]?.status === "approved" && marks[id]?.contentHash === hashes.get(id);
    // The page worked from an old copy of some other mark: write nothing, and say which.
    const moved = ids.filter((id) => (marks[id]?.updatedAt ?? null) !== (base[id] ?? null) && !approvedNow(id));
    if (moved.length > 0) return { write: false, result: { held: false, moved, ...NOTHING() } };
    let unchanged = 0;
    const previous: Record<string, StoredMarkT | null> = {};
    const wrote: Record<string, { updatedAt: number; contentHash: string }> = {};
    const reply: Record<string, ReviewT> = {};
    const skipped: Record<string, "change" | "question" | "stale"> = {};
    for (const id of ids) {
      const before = marks[id] ?? null;
      if (before && approvedNow(id)) {
        previous[id] = before;
        reply[id] = flag(before, hashes, id);
        unchanged++;
        continue;
      }
      // Approve never overwrites what the owner asked for, and never re-approves text that changed since it was read: those wait for a look.
      // (One issue approved by its own button is the owner choosing exactly that issue: `overwrite`.)
      if (!overwrite && before) {
        const stale = before.contentHash !== hashes.get(id);
        if (before.status !== "approved" || stale) {
          skipped[id] = before.status === "approved" ? "stale" : before.status;
          continue;
        }
      }
      previous[id] = before;
      const contentHash = hashes.get(id) ?? "";
      // An approval keeps the note of an earlier approval, never the words of a change request or a question that it replaces.
      const next: StoredMarkT = { status: "approved", comment: before?.status === "approved" ? before.comment : "", updatedAt: stampAfter(before?.updatedAt), contentHash, seenText: "", hasSeen: kept.has(id) };
      marks[id] = next;
      wrote[id] = { updatedAt: next.updatedAt, contentHash };
      reply[id] = flag(next, hashes, id);
    }
    return { write: Object.keys(wrote).length > 0, result: { held: false, moved: [] as string[], unchanged, previous, wrote, reply, skipped } };
  });
  if (out.held) return fail(409, RESOLVE_FIRST);
  if (out.moved.length > 0) return json({ error: `${out.moved.length === 1 ? "1 item was" : `${out.moved.length} items were`} reviewed by someone else since you opened ${out.moved.length === 1 ? "it" : "them"}. Nothing was approved.`, changed: out.moved, reason: "marks" }, 409);
  const token = crypto.randomUUID();
  api.undos.set(token, { ds: ds.id, at: Date.now(), previous: out.previous, wrote: out.wrote });
  const previous = Object.fromEntries(Object.entries(out.previous).map(([id, m]) => [id, m ? { status: m.status, outdated: flag(m, hashes, id).outdated } : null]));
  return json({ marks: out.reply, skipped: out.skipped, previous, unchanged: out.unchanged, undo: token });
}

async function restore(api: Api, ds: Dataset, hashes: ReadonlyMap<string, string>, token: string): Promise<Response> {
  const u = api.undos.get(token);
  if (!u || u.ds !== ds.id || Date.now() - u.at > UNDO_TTL) return fail(410, "this undo has expired");
  api.undos.delete(token);
  const out = await api.storeOf(ds).mutate(({ marks }) => {
    const restored: Record<string, ReviewT | null> = {};
    const skipped: string[] = [];
    for (const [id, w] of Object.entries(u.wrote)) {
      const now = marks[id];
      // Only a mark this bulk still owns is put back; one written after it is the owner's newer word.
      if (!now || now.updatedAt !== w.updatedAt || now.contentHash !== w.contentHash) {
        skipped.push(id);
        continue;
      }
      const before = u.previous[id] ?? null;
      if (before) marks[id] = before;
      else delete marks[id];
      restored[id] = before ? flag(before, hashes, id) : null;
    }
    return { marks: restored, skipped };
  });
  return json(out);
}

/** What makes two approve requests the same request: the same ids at the same hashes and marks, with the same `overwrite` and `group`. */
const requestSig = (b: { readonly seen: Readonly<Record<string, string>>; readonly base: Readonly<Record<string, number | null>>; readonly overwrite?: boolean | undefined; readonly group?: string | undefined }): string =>
  sha256hex(JSON.stringify([Object.entries(b.seen).sort(), Object.entries(b.base).sort(), b.overwrite === true, b.group ?? null]));

export async function bulkRoute(api: Api, { req, ds, data }: Call): Promise<Response> {
  const hashes = data.hashes;
  const texts = data.texts;
  const b = BulkBody.safeParse(await readBody(req, MAX_POST));
  if (!b.success) return fail(400, "the body must be {op:\"approve\", opId, seen:{id:hash}} or {op:\"restore\", undo}");
  if (b.data.op === "restore") return restore(api, ds, hashes, b.data.undo);
  if (b.data.group !== undefined && !data.groups.has(b.data.group)) return fail(400, "unknown part or task group");
  expire(api, Date.now());
  // The same opId answers the same way, with the same Undo token, and writes once; a repeat while the first still runs waits for it.
  const key = `${ds.id}:${b.data.opId}`;
  const known = api.done.get(key);
  if (known) {
    if (known.body !== requestSig(b.data)) return fail(409, "this operation id was already used for a different request");
    return (await known.answer).clone();
  }
  const answer = approve(api, ds, hashes, texts, b.data.seen, b.data.base, b.data.overwrite === true, b.data.group);
  api.done.set(key, { ds: ds.id, at: Date.now(), body: requestSig(b.data), answer });
  const res = await answer.catch((e: unknown) => {
    api.done.delete(key);
    throw e;
  });
  // Only a success is remembered: a refused bulk (409) is retried with fresh hashes under a new opId.
  if (!res.ok) api.done.delete(key);
  return res.clone();
}
