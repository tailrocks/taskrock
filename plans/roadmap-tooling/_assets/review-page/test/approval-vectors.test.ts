// The approval hash against the contract (the taskrock plan's _spec/approval-hash.md): every case of its vectors file, the pieces of the
// algorithm, what the prototype's own issue file does with it, and every hash of the real plans against the contract's own reference code.
// The vectors file is a copy of _spec/approval-hash-vectors.json.
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ALGORITHM, byBytes, canonical, digest, draftOf, hashDraft, normalise, planHash, planHashes, RECORD_FIELDS, structure, waveOfMilestones, type DraftIssue, type PlanIdentity } from "../server/approval-hash";
import { partOwners, planLinks, issueId } from "../src/targets";
import { ProposalFile, ReviewFile, type RawIssueT } from "../src/schema";
import { DATA } from "./fixture";

type Json = null | boolean | string | readonly Json[] | { readonly [k: string]: Json };
interface Expected {
  readonly key: string;
  readonly part: string | null;
  readonly after: string | null;
  readonly owner_gate: boolean;
  readonly hash: string;
  readonly json?: string;
}
interface Vectors {
  readonly schema: number;
  readonly algorithm: string;
  readonly fields: readonly string[];
  readonly optional_issue_keys: readonly string[];
  readonly optional_plan_keys: readonly string[];
  readonly normalise: readonly { readonly name: string; readonly input?: string; readonly input_units?: readonly number[]; readonly output?: string; readonly reject?: boolean }[];
  readonly canonical: readonly { readonly name: string; readonly value: Json; readonly json: string }[];
  readonly plan: { readonly identity: PlanIdentity; readonly json: string; readonly hash: string };
  readonly cases: readonly {
    readonly name: string;
    readonly issues: readonly DraftIssue[];
    readonly plan?: { readonly identity: PlanIdentity; readonly hash: string };
    readonly faults: readonly { readonly rule: string; readonly key: string }[];
    readonly expected?: readonly Expected[];
    readonly plan_hash: string | null;
    readonly digest: string | null;
  }[];
}
const vectors = (await Bun.file(join(DATA, "approval-hash-vectors.json")).json()) as Vectors;

describe("the contract's vectors", () => {
  test("it is the version this code implements, with the same record fields", () => {
    expect(vectors.schema).toBe(1);
    expect(vectors.algorithm).toBe(ALGORITHM);
    expect([...RECORD_FIELDS] as string[]).toEqual([...vectors.fields]);
    expect([...vectors.optional_issue_keys, ...vectors.optional_plan_keys].sort()).toEqual(["builds", "size", "story", "wave"]);
  });
  test("normalised text: every vector, and a lone surrogate is refused rather than replaced", () => {
    for (const v of vectors.normalise) {
      const input = v.input ?? String.fromCharCode(...(v.input_units ?? []));
      if (v.reject) expect(() => normalise(input)).toThrow("lone surrogate");
      else expect([v.name, normalise(input)]).toEqual([v.name, v.output ?? ""]);
    }
    expect(vectors.normalise.filter((v) => v.reject).length).toBeGreaterThanOrEqual(2);
  });
  test("canonical JSON: every vector", () => {
    for (const v of vectors.canonical) expect([v.name, canonical(v.value)]).toEqual([v.name, v.json]);
  });
  test("the plan hash", () => {
    expect(planHash(vectors.plan.identity)).toBe(vectors.plan.hash);
  });
  test("composed and decomposed spellings of one title are two cases with two different hashes (no Unicode normalisation)", () => {
    const at = (name: string) => vectors.cases.find((c) => c.name === name)!;
    const title = (name: string) => at(name).issues.find((i) => i.key === "T1")!.title;
    expect(title("unicode-nfd")).toBe("Caf\u00e9 task");
    expect(title("unicode-nfd-decomposed")).toBe("Cafe\u0301 task");
    expect(at("unicode-nfd-decomposed").digest).not.toBe(at("unicode-nfd").digest);
    const hash = (name: string) => at(name).expected!.find((e) => e.key === "T1")!.hash;
    expect(hash("unicode-nfd-decomposed")).not.toBe(hash("unicode-nfd"));
  });
  test("every case: the part, the issue before it, the gate flag, the record, the hash of every issue, the plan hash and the digest; an invalid draft has none", () => {
    let n = 0;
    for (const c of vectors.cases) {
      const identity = c.plan?.identity ?? vectors.plan.identity;
      // The issues arrive in the order the case file lists them, which is not always the document order: hashDraft sorts by the bytes of `file`.
      const got = hashDraft(c.issues, waveOfMilestones(identity.milestones));
      if (c.faults.length > 0) {
        expect([c.name, got]).toEqual([c.name, null]);
        expect([c.name, JSON.stringify(structure(c.issues).map((f) => [f.rule, f.key]))]).toEqual([c.name, JSON.stringify(c.faults.map((f) => [f.rule, f.key]))]);
        expect([c.name, c.plan_hash, c.digest]).toEqual([c.name, null, null]);
        continue;
      }
      if (!got || !c.expected) throw new Error(`${c.name}: the case is valid, so it must hash`);
      expect([c.name, got.map((g) => g.key).sort(byBytes)]).toEqual([c.name, c.expected.map((e) => e.key).sort(byBytes)]);
      for (const want of c.expected) {
        const have = got.find((g) => g.key === want.key);
        if (!have) throw new Error(`${c.name}: no ${want.key}`);
        expect([c.name, want.key, have.derived]).toEqual([c.name, want.key, { part: want.part, after: want.after, owner_gate: want.owner_gate }]);
        if (want.json !== undefined) expect([c.name, want.key, have.json]).toEqual([c.name, want.key, want.json]);
        expect([c.name, want.key, have.hash]).toEqual([c.name, want.key, want.hash]);
        n++;
      }
      const plan = planHash(identity);
      expect([c.name, plan]).toEqual([c.name, c.plan_hash ?? ""]);
      expect([c.name, digest(plan, new Map(got.map((g) => [g.key, g.hash])))]).toEqual([c.name, c.digest ?? ""]);
    }
    expect(n).toBe(vectors.cases.reduce((m, c) => m + (c.expected?.length ?? 0), 0));
  });
  test("the order the issues arrive in does not change a hash", () => {
    for (const c of vectors.cases.filter((x) => x.faults.length === 0)) {
      const identity = c.plan?.identity ?? vectors.plan.identity;
      const waveOf = waveOfMilestones(identity.milestones);
      const a = hashDraft(c.issues, waveOf)?.map((h) => [h.key, h.hash]);
      const b = hashDraft([...c.issues].reverse(), waveOf)?.map((h) => [h.key, h.hash]);
      expect([c.name, b]).toEqual([c.name, a]);
    }
  });
  test("the cases that say a change changes nothing, or something, do what they say", () => {
    const by = (name: string): Map<string, string> => new Map((vectors.cases.find((c) => c.name === name)?.expected ?? []).map((e) => [e.key, e.hash]));
    const base = by("base");
    expect(by("whitespace-only")).toEqual(base);
    expect(by("file-rename")).toEqual(base);
    const changed = (name: string): string[] => [...by(name)].filter(([k, h]) => base.get(k) !== h).map(([k]) => k).sort();
    expect(changed("title-edit")).toEqual(["T2"]);
    expect(changed("inner-blank-line")).toEqual(["T1"]);
    expect(changed("owner-gate-off")).toEqual(["T3"]);
    expect(changed("size-present")).toEqual(["T2"]);
    expect(changed("move-to-another-part")).toEqual(["T2", "T3"]);
    // The vectors file holds the composed spelling in both unicode cases (a defect of its generator, reported to the plan track), so the rule is checked here directly.
    expect(normalise("Cafe\u0301")).not.toBe(normalise("Caf\u00e9"));
  });
});

describe("the prototype's issue file read as a draft", () => {
  const task = (over: Partial<RawIssueT> = {}): RawIssueT => ({
    key: "T-1", plan: "p", type: "Task", title: "Do it", parent: "E-1", blocked_by: ["T-0"], cross_blocked_by: [], repo: "org/repo", milestone: "v1", agent: "a", model: "m", effort: "high",
    review_agent: "ra", review_model: "rm", review_effort: "rhigh", sections: [{ heading: "Outcome", body: "Done." }], ...over,
  });
  const plan = (t: RawIssueT): RawIssueT[] => [
    { ...task({ key: "E-1", type: "Epic", parent: null, blocked_by: [], agent: null, model: null, effort: null, review_agent: null, review_model: null, review_effort: null }) },
    task({ key: "T-0", blocked_by: [] }),
    t,
  ];
  /** Every leaf sits in the wave named by its milestone. */
  const waves = (issues: readonly RawIssueT[]): ((id: string) => string | null) => {
    const m = new Map(issues.map((i) => [issueId(i), i.milestone]));
    return (id) => ({ v1: "1", v2: "2" })[m.get(id) as "v1" | "v2"] ?? null;
  };
  const hashesOf = (issues: readonly RawIssueT[]): Map<string, string> => planHashes(issues, waves(issues))?.hashes ?? new Map();
  const hashOf = (t: RawIssueT): string => hashesOf(plan(t)).get("p/T-1") ?? "";
  test("a hash has the contract's shape: sha256 and 64 hex digits", () => {
    expect(hashOf(task())).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
  test("each field the review file carries changes the hash, and so does each derived field", () => {
    const h = hashOf(task());
    const changes: Record<string, RawIssueT> = {
      title: task({ title: "Do it now" }),
      sections: task({ sections: [{ heading: "Outcome", body: "Done!" }] }),
      blocked_by: task({ blocked_by: ["T-0", "T-9"] }),
      cross_blocked_by: task({ cross_blocked_by: ["q/T-1"] }),
      repo: task({ repo: "org/other" }),
      milestone: task({ milestone: "v2" }),
      type: task({ type: "Initiative" }),
      agent: task({ agent: "b" }),
      owner_gate: task({ agent: "Owner" }),
      model: task({ model: "n" }),
      effort: task({ effort: "low" }),
      review_agent: task({ review_agent: null }),
      review_model: task({ review_model: "rn" }),
      review_effort: task({ review_effort: "rlow" }),
      key: task({ key: "T-2" }),
    };
    for (const [field, t] of Object.entries(changes)) expect([field, hashOf(t) === h]).toEqual([field, false]);
  });
  test("a changed parent changes the hash", () => {
    const rest = plan(task()).slice(0, 2);
    const withParent = (parent: string | null): string | undefined => planHashes([...rest, task({ parent })], waves([...rest, task()]))?.hashes.get("p/T-1");
    expect(withParent(null)).not.toBe(withParent("E-1"));
  });
  test("moving an issue to another wave changes the hash of the issue and of the one that now follows it, the plan digest, and nothing else", () => {
    const flat = (key: string, over: Partial<RawIssueT> = {}): RawIssueT => task({ key, parent: null, blocked_by: [], ...over });
    const before = hashesOf([flat("T-0"), flat("T-1"), flat("T-2")]);
    const moved = hashesOf([flat("T-0"), flat("T-1", { milestone: "v2" }), flat("T-2")]);
    const changed = [...before].filter(([k, h]) => moved.get(k) !== h).map(([k]) => k).sort();
    // T-1 left wave 1 (its hash changes: part and after), T-2 now follows T-0 in wave 1 (its `after` changes).
    expect(changed).toEqual(["p/T-1", "p/T-2"]);
    expect(digest("x", before)).not.toBe(digest("x", moved));
  });
  test("what the hash does not cover: spacing noise changes nothing", () => {
    expect(hashOf(task({ title: "Do it  ", sections: [{ heading: "Outcome ", body: "\r\nDone.  \r\n" }] }))).toBe(hashOf(task()));
  });
  test("the file order is not the input order: the issues of a plan hash the same whichever way they arrive", () => {
    const issues = [task({ key: "T-0", blocked_by: [] }), task({ key: "T-1" }), task({ key: "T-2" }), ...plan(task()).slice(0, 1)];
    const a = hashesOf(issues);
    const b = hashesOf([...issues].reverse());
    expect([...b].sort()).toEqual([...a].sort());
  });
  test("a file name that sorts later puts an issue later, whatever the input order", () => {
    // Wave 1 holds T-0 and T-1; T-1's file sorts first, so T-0 is after T-1.
    const t0 = task({ key: "T-0", parent: null, blocked_by: [], file: "p/z.md" });
    const t1 = task({ key: "T-1", parent: null, blocked_by: [], file: "p/a.md" });
    const got = planHashes([t0, t1], waves([t0, t1]));
    expect(got?.derived.get("p/T-0")?.after).toBe("p/T-1");
    expect(got?.derived.get("p/T-1")?.after).toBeNull();
  });
  test("a draft with a parent loop, a key used twice or a parent that is nothing has no hash", () => {
    const loop = [task({ key: "A", parent: "B", blocked_by: [] }), task({ key: "B", parent: "A", blocked_by: [] })];
    expect(planHashes(loop, () => "1")).toBeNull();
    expect(planHashes([task({ key: "A", blocked_by: [] }), task({ key: "A", blocked_by: [], file: "p/other.md" })], () => "1")).toBeNull();
    expect(planHashes([task({ key: "A", parent: "missing", blocked_by: [] })], () => "1")).toBeNull();
  });
  test("a lone surrogate in a title is refused", () => {
    expect(() => planHashes([task({ title: "a\ud800b", parent: null })], () => "1")).toThrow("lone surrogate");
  });
  test("the draft's file is the review file's, else <plan>/<key>.md", () => {
    expect(draftOf(task()).file).toBe("p/T-1.md");
    expect(draftOf(task({ file: "plan-03/a.md" })).file).toBe("plan-03/a.md");
  });
});

// The contract's own reference code (the taskrock plan's _spec) is the independent computation. The prototype names no waves in its issue file, so each
// leaf's wave is the owner's part; the reference gets those as milestone titles, and its part, after and gate flag must equal ours for every issue, and
// its record of every issue, hashed, must equal ours.
const REF = join(import.meta.dir, "../../../_spec/approval-hash-ref.ts");
describe.skipIf(!existsSync(REF))("every hash of the real plans against the contract's reference code", () => {
  for (const [name, review, proposal] of [["demo", "review.next.json", "proposal.json"], ["taskrock", "taskrock-review.json", "proposal-taskrock.json"]] as const) {
    test(`${name}: every issue's part, after, gate flag and hash agree with the reference`, async () => {
      const ref = (await import(REF)) as typeof import("../../../_spec/approval-hash-ref");
      const issues = ReviewFile.parse(await Bun.file(join(DATA, review)).json()).issues;
      const prop = ProposalFile.parse(await Bun.file(join(DATA, proposal)).json());
      const owners = partOwners(prop.steps, planLinks(issues));
      const index = new Map([...prop.steps].sort((a, b) => a.n - b.n).map((s, k) => [s.phase, String(k)] as const));
      const waveOf = (id: string): string | null => index.get(owners.get(id) ?? "") ?? null;
      const ours = planHashes(issues, waveOf);
      if (!ours) throw new Error("the real plan is not a valid draft");
      expect(ours.hashes.size).toBe(issues.length);
      // The reference input: the same drafts, each leaf's milestone title standing for its wave; the real titles go back for the record.
      const drafts = issues.map(draftOf);
      const asRef = drafts.map((d): import("../../../_spec/approval-hash-ref").DraftIssue => ({ ...(d as unknown as Record<string, unknown>), milestone: waveOf(d.key) === null ? null : `wave-${waveOf(d.key)}` } as never));
      const milestones = [...index.values()].map((w) => ({ title: `wave-${w}`, description: null, wave: Number(w) }));
      const sorted = ref.documentOrder(asRef);
      const derived = ref.derive(sorted, milestones);
      const real = new Map(drafts.map((d) => [d.key, d]));
      let disagree = 0;
      for (const d of sorted) {
        const theirs = derived.get(d.key);
        const mine = ours.derived.get(d.key);
        if (JSON.stringify(theirs) !== JSON.stringify(mine)) disagree++;
        const record = ref.record(real.get(d.key) as never, theirs as never);
        if (ref.sha256(ref.ALGORITHM, ref.canonical(record)) !== ours.hashes.get(d.key)) disagree++;
      }
      expect(disagree).toBe(0);
      // The old way (the file's order, not the byte order of `file`) hashed differently: how many of this plan's hashes depend on the order.
      const fileOrder = ref.derive(asRef, milestones);
      const moved = asRef.filter((d) => JSON.stringify(fileOrder.get(d.key)) !== JSON.stringify(derived.get(d.key))).length;
      console.log(`${name}: ${issues.length} hashes agree with the reference; ${moved} would differ if the input order were hashed instead of the byte order of the file names`);
      expect(new Set(ours.hashes.values()).size).toBe(issues.length);
    });
  }
});
