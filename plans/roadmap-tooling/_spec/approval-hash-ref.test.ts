// Tests of the reference implementation of the approval hash contract. Run: bun test plans/roadmap-tooling/_spec (the task `Publish the approval hash contract`
// copies this file next to generate.ts as generate.test.ts).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ALGORITHM, RECORD_FIELDS, build, canonical, derive, documentOrder, hashes, normalise, record, sha256, structure, type DraftIssue, type Json } from "./approval-hash-ref";

const vectors = build();
const fromCase = (name: string): (typeof vectors.cases)[number] => vectors.cases.find((c) => c.name === name)!;
const plan = vectors.plan.identity;

test("vectors_regenerate_identically", () => {
  expect(`${JSON.stringify(build(), null, 2)}\n`).toBe(readFileSync(resolve(import.meta.dir, "approval-hash-vectors.json"), "utf8"));
});

test("hashes_are_null_when_structure_is_broken", () => {
  for (const name of ["invalid-parent-cycle", "invalid-duplicate-key", "invalid-dangling-parent"]) {
    const c = fromCase(name);
    expect(hashes(c.issues, plan)).toBeNull();
    expect(c.expected).toBeNull();
    expect(c.plan_hash).toBeNull();
    expect(c.digest).toBeNull();
    expect(c.faults.length).toBeGreaterThan(0);
  }
  const base = fromCase("base").issues;
  const a = { ...base[2]!, key: "A", file: "A.md", parent: "B" };
  const b = { ...base[2]!, key: "B", file: "B.md", parent: "A" };
  const c = { ...base[3]!, key: "C", file: "C.md", parent: "A" };
  expect(hashes([a, b, c], plan)).toBeNull();
  expect(structure([a, b, c]).map((f) => f.rule)).toEqual(["parent-cycle"]);
  expect(() => derive([a, b, c], plan.milestones)).not.toThrow();
  expect(hashes([a, { ...b, key: "A" }], plan)).toBeNull();
});

test("a_key_absent_from_a_draft_does_not_change_hashes", () => {
  const v1 = (i: DraftIssue, d: ReturnType<typeof derive> extends Map<string, infer D> ? D : never): string => {
    const r = record(i, d) as Record<string, Json>;
    return sha256(ALGORITHM, canonical(Object.fromEntries(RECORD_FIELDS.map((k) => [k, r[k]!]))));
  };
  let checked = 0;
  for (const c of vectors.cases.filter((x) => x.expected !== null && x.uses.length === 0)) {
    const ordered = documentOrder(c.issues);
    const d = derive(ordered, (c.plan?.identity ?? plan).milestones);
    for (const i of ordered) { expect(hashes(c.issues, c.plan?.identity ?? plan)!.find((h) => h.key === i.key)!.hash).toBe(v1(i, d.get(i.key)!)); checked++; }
  }
  expect(checked).toBeGreaterThan(90);
  expect(fromCase("size-present").expected![3]!.hash).not.toBe(fromCase("base").expected![3]!.hash);
});

test("a_lone_surrogate_is_rejected", () => {
  expect(() => normalise("a\ud800b")).toThrow(RangeError);
  expect(() => normalise("a\udc00")).toThrow(RangeError);
  expect(() => canonical({ key: "\ud800" })).toThrow(RangeError);
  expect(normalise("a\u{1F600}b")).toBe("a\u{1F600}b");
});

test("a_hard_break_is_kept", () => {
  expect(normalise("a  \nb")).toBe("a  \nb");
  expect(normalise("a  \nb  ")).toBe("a  \nb");
  expect(normalise("a \nb")).toBe("a\nb");
  expect(normalise("a\n   \nb")).toBe("a\n\nb");
});

test("document_order_is_by_the_bytes_of_file", () => {
  const files = documentOrder(fromCase("files-in-folders-sort-by-bytes").issues).map((i) => i.file);
  expect(files).toEqual(["plan-03-x/b.md", "plan-03/a.md", "plan-03/a1.md"]);
  const arrived = fromCase("arrival-order-is-not-document-order");
  expect(arrived.issues.map((i) => i.key)).not.toEqual(arrived.expected!.map((e) => e.key));
  expect(arrived.expected!.map((e) => e.hash)).toEqual(fromCase("base").expected!.map((e) => e.hash));
});

test("part_is_the_wave_and_the_milestone_title_is_hashed", () => {
  const joined = fromCase("two-milestones-one-wave");
  expect(joined.expected!.map((e) => e.part)).toEqual(["1", "1", "1", "1", "1", "1"]);
  const base = fromCase("base");
  expect(joined.expected![1]!.hash).not.toBe(base.expected![1]!.hash);
  const none = fromCase("no-waves");
  expect(none.expected!.every((e) => e.part === null && e.after === null)).toBe(true);
  expect(new Set(none.expected!.map((e) => e.hash)).size).toBe(6);
});

test("no_unicode_normalisation_composed_and_decomposed_titles_hash_differently", () => {
  const composed = fromCase("unicode-nfd");
  const decomposed = fromCase("unicode-nfd-decomposed");
  expect(composed.issues.find((i) => i.key === "T1")!.title).toBe("Caf\u00e9 task");
  expect(decomposed.issues.find((i) => i.key === "T1")!.title).toBe("Cafe\u0301 task");
  expect(decomposed.digest).not.toBe(composed.digest);
  expect(decomposed.expected!.find((e) => e.key === "T1")!.hash).not.toBe(composed.expected!.find((e) => e.key === "T1")!.hash);
});

test("an_issue_wave_gives_the_part_when_no_milestone_has_a_wave", () => {
  const base = fromCase("base");
  const c = fromCase("issue-wave-equals-milestone-wave");
  expect(c.plan!.identity.milestones.every((m) => m.wave === undefined)).toBe(true);
  expect(c.expected!.map((e) => e.part)).toEqual(base.expected!.map((e) => e.part));
  expect(c.expected!.map((e) => e.hash)).toEqual(base.expected!.map((e) => e.hash));
  expect(c.plan_hash).not.toBe(base.plan_hash);
  expect(c.digest).not.toBe(base.digest);
  expect(RECORD_FIELDS).not.toContain("wave");
  expect(Object.keys(record(c.issues[0]!, derive(documentOrder(c.issues), c.plan!.identity.milestones).get(c.issues[0]!.key)!))).not.toContain("wave");
});

test("an_issue_wave_beats_its_milestones_wave", () => {
  const base = fromCase("base").expected!;
  const c = fromCase("issue-wave-beats-milestone-wave").expected!;
  const at = (e: typeof c, key: string): (typeof c)[number] => e.find((x) => x.key === key)!;
  expect(c.find((x) => x.key === "T2")!.part).toBe("2");
  expect(at(c, "T2").after).toBe("I0");
  expect(at(c, "T3").after).toBe("T2");
  expect(c.filter((x) => x.hash !== at(base, x.key).hash).map((x) => x.key)).toEqual(["T2", "T3"]);
});

test("a_container_wave_is_a_fallback_and_never_beats_a_task_below_it", () => {
  const alone = fromCase("container-wave-is-the-fallback").expected!;
  expect(alone.map((e) => [e.key, e.part])).toEqual([["E1", "2"], ["I0", null], ["T1", null], ["T2", null], ["T3", null], ["T4", null]]);
  const base = fromCase("base").expected!;
  expect(fromCase("container-wave-yields-to-its-tasks").expected!.map((e) => e.hash)).toEqual(base.map((e) => e.hash));
});

test("wave_zero_is_a_part_and_not_an_absent_wave", () => {
  const c = fromCase("wave-zero-is-a-part").expected!;
  expect(c.map((e) => [e.key, e.part])).toEqual([["E1", "0"], ["I0", null], ["T1", "0"], ["T2", null], ["T3", null], ["T4", null]]);
  expect(c.find((e) => e.key === "T1")!.after).toBe("E1");
});
