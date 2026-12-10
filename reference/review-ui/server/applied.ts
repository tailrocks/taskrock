// The apply result file, as `taskrock apply --result` writes it (the taskrock plan's _spec/apply-result.md, schema 1). This is the only place
// that knows the file's shape: it is read here, checked against the plan it claims to be about and the spec's invariants, and handed to the
// page as an `AppliedViewT`. A file is data, never a place to send the browser: the page builds a link from `repo` and `number` alone.
import { lstat } from "node:fs/promises";
import * as z from "zod/mini";
import type { AppliedViewT, ApplyResultT } from "../src/schema";

const MAX_FILE = 2 * 1024 * 1024;
/** UTC, to the second or with a fraction, written `Z` or `+00:00`: what the writers of the spec produce. */
const Time = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|\+00:00)$/));
const Count = z.int().check(z.gte(0));
const Repo = z.string().check(z.regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/));
const AppliedFile = z.looseObject({
  schema: z.literal(1),
  plan: z.string(),
  digest: z.string(),
  state: z.enum(["running", "done", "budget", "rate_limit", "failed"]),
  total: Count,
  done: Count,
  created: Count,
  existing: Count,
  failed: Count,
  failures: z.array(z.looseObject({ key: z.string(), message: z.string(), at: Time })),
  startedAt: Time,
  updatedAt: Time,
  finishedAt: z.nullable(Time),
  resumeAt: z.nullable(Time),
  keyToIssue: z.record(z.string(), z.looseObject({ repo: Repo, number: z.int().check(z.gte(1)), outcome: z.enum(["created", "existing"]), at: Time })),
});

/** The spec's invariants: a writer keeps them, so a file that breaks one is not from `taskrock apply`. `resumeAt` may be null in a rate limit: a secondary limit has no known end. */
function invariants(a: z.infer<typeof AppliedFile>): string | null {
  const keys = Object.keys(a.keyToIssue).length;
  if (a.done !== a.created + a.existing || a.done !== keys) return "done is not created + existing, or not the number of keys of keyToIssue";
  if (a.failed !== a.failures.length) return "failed is not the number of failures";
  if (a.done + a.failed > a.total) return "done + failed is more than total";
  if (a.state === "done" && (a.done !== a.total || a.failed !== 0)) return "state is done but not every issue exists";
  if ((a.finishedAt === null) !== (a.state === "running")) return "finishedAt is not null exactly while the run is running";
  if (a.resumeAt !== null && a.state !== "rate_limit") return "resumeAt is set but the state is not rate_limit";
  return null;
}

const asNumber = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);

/**
 * What the page is told about the apply result: nothing when the plan names no file or the file is not there, "unreadable" when it is there
 * and cannot be used (with the counts that did parse), "other" when it is about another plan or another version of this one, else the result.
 * `plan` and `digest` are the ones of the plan on the server now.
 */
export async function loadApplied(path: string | null, current: { readonly plan: string; readonly digest: string }): Promise<AppliedViewT> {
  if (!path) return { kind: "none" };
  const st = await lstat(path).catch(() => null);
  if (!st) return { kind: "none" };
  if (!st.isFile() || st.size > MAX_FILE) return { kind: "unreadable", done: null, total: null };
  const raw: unknown = await Bun.file(path).json().catch(() => null);
  const r = AppliedFile.safeParse(raw);
  if (!r.success) {
    const o = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    console.warn(`${path}: not a valid apply result (schema 1)`);
    return { kind: "unreadable", done: asNumber(o["done"]) ?? null, total: asNumber(o["total"]) ?? null };
  }
  const a = r.data;
  if (a.plan !== current.plan || a.digest !== current.digest) return { kind: "other" };
  const broken = invariants(a);
  if (broken !== null) {
    console.warn(`${path}: ${broken}`);
    return { kind: "unreadable", done: a.done, total: a.total };
  }
  const keyToIssue = Object.fromEntries(Object.entries(a.keyToIssue).map(([k, v]) => [k, { repo: v.repo, number: v.number, outcome: v.outcome }]));
  const result: ApplyResultT = { updatedAt: a.updatedAt, state: a.state, total: a.total, done: a.done, created: a.created, existing: a.existing, failed: a.failed, failures: a.failures.map((x) => ({ key: x.key, message: x.message, at: x.at })), resumeAt: a.resumeAt, keyToIssue };
  return { kind: "result", result };
}
