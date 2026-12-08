// An export nobody outside tests imports is dead code kept alive by its own test: it fails here until it is deleted or un-exported.
// A value that a test checks on purpose goes in TEST_SEAMS with the reason; an entry that stops being needed fails too.
import { expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");

/** `file: name` -> why a test imports it though no other module does. */
const TEST_SEAMS: Readonly<Record<string, string>> = {
  "server/approval-hash.ts: ALGORITHM": "the contract vectors name the algorithm id",
  "server/approval-hash.ts: RECORD_FIELDS": "the contract vectors check the record's field list",
  "server/approval-hash.ts: normalise": "the contract vectors check the text rules one by one",
  "server/approval-hash.ts: byBytes": "the contract vectors check the sort order",
  "server/approval-hash.ts: canonical": "the contract vectors check the canonical text",
  "server/approval-hash.ts: hashDraft": "the contract vectors hash whole drafts",
  "server/approval-hash.ts: waveOfMilestones": "the contract vectors resolve a wave from the plan's milestones; the prototype resolves it from the owner's parts",
  "server/approval-hash.ts: planHash": "the contract vectors hash a plan identity",
  "server/store.ts: StoreLocked": "the store tests check the refusal by its class",
  "src/save-state.ts: SAVE_STATES": "the table test visits every state",
  "src/save-state.ts: SAVE_EVENTS": "the table test visits every event",
  "src/save-state.ts: SAVE_TABLE": "the table test reads the table itself",
  "src/schema.ts: PlanSchedule": "the cut and facts tests parse the schedule the server serves",
  "src/gates.ts: heldUp": "the cut tests check the closure of a task directly (deleted with the cut simulator)",
  "src/cut-view.ts: cutOf": "the render tests draw the cut line directly (deleted with the cut simulator)",
  "src/cut-view.ts: simulateCut": "the render tests draw the cut page directly (deleted with the cut simulator)",
  "src/changes-ui.ts: diffHtml": "the render tests draw a diff without a server",
  "src/handoff.ts: changeRequestsText": "the render tests check the export text",
  "src/review-ui.ts: groupLine": "the render tests draw a group line without a page",
  "src/facts.ts: MAX_AGE_DAYS": "the facts tests probe the edge of the age rule",
};

const files = async (dir: string): Promise<string[]> => Array.fromAsync(new Glob(`${dir}/**/*.ts`).scan({ cwd: ROOT }));

/** Names a value `export` statement declares: `export const a`, `export function f`, `export class C`, `export { a, b as c }`. */
function exportedNames(text: string): string[] {
  const names: string[] = [];
  for (const m of text.matchAll(/^export\s+(?:declare\s+)?(?:async\s+)?(?:const|let|function\*?|class|abstract class|enum)\s+([A-Za-z_$][\w$]*)/gm)) if (m[1]) names.push(m[1]);
  for (const m of text.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of (m[1] ?? "").split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) names.push(name);
    }
  }
  return names;
}

test("every exported value has an importer outside test/, or is a named test seam", async () => {
  const production = ["server.ts", ...(await files("src")), ...(await files("server")), ...(await files("scripts"))];
  const texts = new Map(await Promise.all(production.map(async (f) => [f, await Bun.file(join(ROOT, f)).text()] as const)));
  const dead: string[] = [];
  const seen = new Set<string>();
  for (const [file, text] of texts) {
    if (file.startsWith("scripts/") || file === "server.ts") continue;
    for (const name of exportedNames(text)) {
      const word = new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`);
      if ([...texts].some(([other, t]) => other !== file && word.test(t))) continue;
      const id = `${file}: ${name}`;
      seen.add(id);
      if (!(id in TEST_SEAMS)) dead.push(id);
    }
  }
  expect(dead).toEqual([]);
  expect(Object.keys(TEST_SEAMS).filter((id) => !seen.has(id))).toEqual([]);
});
