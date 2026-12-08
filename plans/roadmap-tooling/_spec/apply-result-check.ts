// Validates an apply result file against _spec/apply-result.md (schema 1), and says how a reader shows it.
//   bun apply-result-check.ts            validates every applied*.example.json next to this file, exit 1 on a problem
//   bun apply-result-check.ts <file>     validates one file
// The task `apply --result` copies this logic into the core as `ResultFile::check`; the review app's applied-schema.ts implements the same rules.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const KEYS = ["schema", "plan", "digest", "state", "total", "done", "created", "existing", "failed", "failures", "startedAt", "updatedAt", "finishedAt", "resumeAt", "keyToIssue"];
export const STATES = ["running", "done", "budget", "rate_limit", "failed"];
/** UTC, a Z, whole seconds, no fraction: the only time format of the file. */
export const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
/** A running file that was not written for this long is shown as interrupted. */
export const INTERRUPTED_AFTER_MS = 30_000;
/** A rate_limit file without resumeAt: try again this long after updatedAt. */
export const UNKNOWN_RESUME_MS = 3_600_000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const time = (v: unknown): boolean => typeof v === "string" && TIME.test(v) && !Number.isNaN(Date.parse(v));

/** The problems of a parsed file; empty when it is valid. */
export function validate(v: unknown): string[] {
  const p: string[] = [];
  if (!isObj(v)) return ["the file is not an object"];
  if (JSON.stringify(Object.keys(v)) !== JSON.stringify(KEYS)) return [`keys must be exactly ${KEYS.join(", ")} in this order, got ${Object.keys(v).join(", ")}`];
  if (v.schema !== 1) p.push("schema must be 1");
  if (typeof v.plan !== "string" || v.plan === "") p.push("plan must be a non-empty string");
  if (typeof v.digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(v.digest)) p.push("digest must be sha256: and 64 hex digits");
  if (typeof v.state !== "string" || !STATES.includes(v.state)) p.push(`state must be one of ${STATES.join(", ")}`);
  for (const k of ["total", "done", "created", "existing", "failed"]) if (!isCount(v[k])) p.push(`${k} must be a whole number of at least 0`);
  if (!Array.isArray(v.failures)) p.push("failures must be an array");
  else for (const f of v.failures) if (!isObj(f) || typeof f.key !== "string" || typeof f.message !== "string" || !time(f.at)) p.push("each failure is {key, message, at} with a time like 2026-12-14T09:31:40Z");
  if (!time(v.startedAt)) p.push("startedAt must be a time like 2026-12-14T09:30:05Z (UTC, Z, whole seconds)");
  if (!time(v.updatedAt)) p.push("updatedAt must be a time like 2026-12-14T09:30:05Z (UTC, Z, whole seconds)");
  if (v.finishedAt !== null && !time(v.finishedAt)) p.push("finishedAt must be null or a time like 2026-12-14T09:30:05Z");
  if (v.resumeAt !== null && !time(v.resumeAt)) p.push("resumeAt must be null or a time like 2026-12-14T09:30:05Z");
  if (!isObj(v.keyToIssue)) { p.push("keyToIssue must be an object"); return p; }
  for (const [k, e] of Object.entries(v.keyToIssue)) {
    if (!isObj(e) || typeof e.repo !== "string" || !isCount(e.number) || typeof e.url !== "string" || !["created", "existing"].includes(e.outcome as string) || !time(e.at)) p.push(`keyToIssue.${k} must be {repo, number, url, outcome (created or existing), at}`);
  }
  if (p.length) return p;
  const total = v.total as number, done = v.done as number, created = v.created as number, existing = v.existing as number, failed = v.failed as number;
  const keys = Object.keys(v.keyToIssue as Obj).length;
  const outcomes = Object.values(v.keyToIssue as Obj).map((e) => (e as Obj).outcome);
  if (done !== created + existing) p.push("done must equal created + existing");
  if (done !== keys) p.push("done must equal the number of keys of keyToIssue");
  if (created !== outcomes.filter((o) => o === "created").length || existing !== outcomes.filter((o) => o === "existing").length) p.push("created and existing must count the outcomes of keyToIssue");
  if (failed !== (v.failures as unknown[]).length) p.push("failed must equal the length of failures");
  if (done + failed > total) p.push("done + failed must not exceed total");
  if (v.state === "done" && !(done === total && failed === 0)) p.push("state done needs done == total and failed == 0");
  if ((v.finishedAt === null) !== (v.state === "running")) p.push("finishedAt is null exactly when state is running");
  // Round 3: a rate limit that gave no time (a secondary limit) has resumeAt null, so the old rule "resumeAt is set exactly for rate_limit" is gone.
  if (v.resumeAt !== null && v.state !== "rate_limit") p.push("resumeAt may be set only when state is rate_limit");
  return p;
}

export type Shown = { kind: "running" | "interrupted" | "done" | "budget" | "rate_limit" | "failed"; tryAfter: string | null; silentSeconds: number };
/** How a reader shows a valid file at `nowMs`. A `running` file with no write for 30 seconds is `interrupted`; a `rate_limit` file without resumeAt says try after updatedAt + 1 hour. */
export function show(v: Obj, nowMs: number): Shown {
  const updated = Date.parse(v.updatedAt as string);
  const silent = Math.max(0, Math.round((nowMs - updated) / 1000));
  const state = v.state as Shown["kind"];
  if (state === "running") return { kind: nowMs - updated > INTERRUPTED_AFTER_MS ? "interrupted" : "running", tryAfter: null, silentSeconds: silent };
  const tryAfter = state === "rate_limit" ? (v.resumeAt as string | null) ?? `${new Date(updated + UNKNOWN_RESUME_MS).toISOString().slice(0, 19)}Z` : null;
  return { kind: state, tryAfter, silentSeconds: silent };
}

if (import.meta.main) {
  const dir = import.meta.dir;
  const files = process.argv[2] ? [resolve(process.argv[2])] : readdirSync(dir).filter((f) => /^applied.*\.example\.json$/.test(f)).sort().map((f) => resolve(dir, f));
  let bad = 0;
  for (const f of files) {
    const problems = validate(JSON.parse(readFileSync(f, "utf8")));
    for (const m of problems) { console.error(`${f}: ${m}`); bad++; }
  }
  console.log(`${files.length} file(s), ${bad} problem(s)`);
  process.exit(bad ? 1 : 0);
}
