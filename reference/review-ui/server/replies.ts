// What an agent answers under a question, read from `.review/replies.json` next to the reviews file. The page never writes it, and no HTTP
// route does: an agent writes the file, the owner's browser only reads. An answer names the question it answers by the time of the mark
// (`to`), so an answer to an old wording is never shown under a new one.
import { lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as z from "zod/mini";
import { isBlank, MAX_COMMENT } from "../src/schema";

export interface ReplyEntry {
  readonly to: number;
  readonly text: string;
  readonly by: string;
  /** When the answer was written (the file's own `at`, else the file's time). */
  readonly at: number;
}
export interface Replies {
  readonly entries: ReadonlyMap<string, ReplyEntry>;
  /** Entries the file holds that are not answers (blank, too long, no `to`): they are dropped and counted. */
  readonly ignored: number;
}

const MAX_FILE = 2 * 1024 * 1024;
const Entry = z.object({ to: z.number().check(z.gte(0)), text: z.string().check(z.maxLength(MAX_COMMENT)), by: z.string().check(z.maxLength(80)), at: z.optional(z.number().check(z.gte(0))) });
const File = z.object({ schema: z.literal(1), replies: z.record(z.string(), z.unknown()) });
const none: Replies = { entries: new Map(), ignored: 0 };

/** The replies file of a reviews file. */
const repliesPath = (reviews: string): string => join(dirname(reviews), ".review", "replies.json");

const cache = new Map<string, { stamp: string; replies: Replies }>();

/** The replies beside `reviews`. A missing file is no replies; a file that is not a regular file, is too big or does not parse counts as no replies and one ignored. */
export async function loadReplies(reviews: string): Promise<Replies> {
  const path = repliesPath(reviews);
  const st = await lstat(path).catch(() => null);
  if (!st) return none;
  if (!st.isFile() || st.size > MAX_FILE) return { entries: new Map(), ignored: 1 };
  const stamp = `${st.mtimeMs}:${st.size}:${st.ino}`;
  const hit = cache.get(path);
  if (hit && hit.stamp === stamp) return hit.replies;
  const parsed = File.safeParse(await Bun.file(path).json().catch(() => null));
  let replies: Replies;
  if (!parsed.success) replies = { entries: new Map(), ignored: 1 };
  else {
    const entries = new Map<string, ReplyEntry>();
    let ignored = 0;
    for (const [id, raw] of Object.entries(parsed.data.replies)) {
      const e = Entry.safeParse(raw);
      if (!e.success || isBlank(e.data.text) || isBlank(e.data.by)) ignored++;
      else entries.set(id, { to: e.data.to, text: e.data.text, by: e.data.by, at: e.data.at ?? Math.round(st.mtimeMs) });
    }
    replies = { entries, ignored };
  }
  cache.set(path, { stamp, replies });
  return replies;
}
