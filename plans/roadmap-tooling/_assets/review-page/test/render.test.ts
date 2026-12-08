// The pages as HTML, built in the test process on the real plan data with a stand-in for the few browser globals the view code
// reads while it builds markup. The journeys check the same pages in Chrome; these are what a failure here points at.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { Ctx } from "../src/ctx";
import { dayText } from "../src/dates";
import { scheduleFacts } from "../src/facts";
import { planView } from "../src/gantt";
import { isOwner, mapData, progressOf } from "../src/mapdata";
import { gatesOf } from "../src/gates";
import { mapView } from "../src/map";
import { buildModel } from "../src/model";
import { reviewView } from "../src/review";
import { changesBlock, diffHtml, replyBlock } from "../src/changes-ui";
import { cutOf, cutView, simulateCut } from "../src/cut-view";
import { changeRequestsText, exportBlock } from "../src/handoff";
import { issueView } from "../src/issue";
import { milestonesView, milestoneView } from "../src/issues";
import { commentBox, groupLine, partActions, partRowActions, reviewActions, verdictLine } from "../src/review-ui";
import { ReviewStore } from "../src/reviews";
import { glossaryOf, simpleGlossaryOf } from "../src/map-content";
import { ContentFile, ProposalFile, ReviewFile, type PlanScheduleT } from "../src/schema";
import { outcomeView, overviewView } from "../src/story";
import { loadDataset } from "../server/data";
import { DATA } from "./fixture";

const dataset = { dataset: { id: "demo", name: "demo" } };
let mode: "simple" | "advanced" = "simple";
beforeEach(() => {
  // Set for each test and removed after it: no other test file ever sees these.
  // What the markup builders read: the mode on <html>, and a store for nothing.
  Reflect.set(globalThis, "document", { documentElement: { dataset: { get mode() { return mode; } } }, querySelector: () => null, getElementById: () => null, querySelectorAll: () => [] });
  Reflect.set(globalThis, "localStorage", { getItem: () => null, setItem: () => undefined });
  Reflect.set(globalThis, "matchMedia", () => ({ matches: false }));
  Reflect.set(globalThis, "CSS", { escape: (s: string) => s });
});

afterEach(() => {
  for (const k of ["document", "localStorage", "matchMedia", "CSS"]) Reflect.deleteProperty(globalThis, k);
});

async function ctxOf(change: (s: PlanScheduleT) => PlanScheduleT = (s) => s): Promise<Ctx> {
  const issues = ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json()).issues;
  const content = ContentFile.parse(await Bun.file(join(DATA, "content/demo.json")).json());
  const proposal = ProposalFile.parse(await Bun.file(join(DATA, "proposal.json")).json());
  const loaded = await loadDataset({ id: "render", name: "render", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(DATA, "schedule.json"), reviews: join(DATA, "none.json"), waves: null, plan: null, check: null, applied: null });
  const parsed: { schedule: PlanScheduleT; health: Ctx["health"]; digest: string | null } = JSON.parse(new TextDecoder().decode(loaded.plan.body));
  const payload = { ...parsed, schedule: change(parsed.schedule) };
  const model = buildModel(issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "sha256:x" })));
  const base = { model, proposal, content, ...dataset };
  const D = mapData(base);
  const facts = scheduleFacts({ schedule: payload.schedule, parts: D.waves.map((w) => ({ id: w.id, releases: w.releases.map((r) => r.label), taskIds: w.tasks.map((t) => t.id), ownerTaskIds: w.tasks.filter(isOwner).map((t) => t.id) })), cutIds: new Set(proposal.cuts.map((c) => c.id)), planTaskIds: new Set(D.steps.tasks.map((t) => t.id)), now: new Date(2026, 11, 8), scenario: "Baseline" });
  const reviews = new ReviewStore("render", { fetch: async () => Response.json({ marks: {}, asks: {} }), hashOf: () => "sha256:x" });
  await reviews.init();
  return { ...base, reviews, schedule: payload.schedule, facts, applied: { kind: "none" }, health: payload.health, digest: payload.digest, generated: "2026-12-08T00:00:00.000Z", unassigned: [] };
}

/** The fixture's numbers as the pages read them (the facts and the model), so a refresh of the fixture does not edit the tests. */
function fig(ctx: Ctx): { readonly issues: number; readonly year: readonly string[]; readonly done: readonly number[]; readonly of: number; readonly finish: readonly string[]; readonly nine: readonly string[]; readonly part: (id: string) => { issues: number; tasks: number } } {
  const f = ctx.facts;
  if (!f) throw new Error("the fixture has no schedule");
  const D = mapData(ctx);
  return {
    issues: ctx.model.issues.length,
    year: f.paces.map((p) => p.yearText),
    done: f.paces.map((p) => p.doneByYearEnd ?? 0),
    of: f.schedulable,
    finish: f.paces.map((p) => `all done about ${dayText(f.anchor, p.finish?.p50 ?? "")}`),
    nine: f.paces.map((p) => `9 in 10 by ${dayText(f.anchor, p.finish?.p90 ?? "")}`),
    part: (id) => {
      const w = D.waves.find((x) => x.id === id);
      if (!w) throw new Error(`no part ${id}`);
      return { issues: w.issueIds.length, tasks: w.tasks.length };
    },
  };
}

const text = (v: { body: { value: string } }): string => v.body.value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the pages as markup", () => {
  test("the overview: one headline, one primary button, the numbers of the schedule, and no right rail", async () => {
    const ctx = await ctxOf();
    const v = overviewView(ctx);
    expect(v.body.value.match(/btn btn-primary/g)?.length).toBe(1);
    expect(text(v)).toContain("Neither number is promised; the measured rate after the first release decides (day-2 check).");
    for (const y of fig(ctx).year) expect(text(v)).toContain(y);
    expect(text(v)).not.toContain("Plan health");
    expect(v.body.value).not.toContain("st-side");
  });
  test("a part page names what its button approves, and the review page names the parts", async () => {
    const ctx = await ctxOf();
    const part = outcomeView(ctx, "W1");
    if (!part) throw new Error("no W1");
    expect(text(part)).toMatch(/Approve Alpha: [\d,]+ issues/);
    const r = reviewView(ctx, new URLSearchParams());
    expect(text(r)).toContain(`0 of ${fig(ctx).issues} issues approved`);
    expect(text(r)).toContain("Not complete yet");
    expect(text(r)).toContain("Nothing is created until you run apply");
  });
  test("the plan header carries the same finish as the overview, with the 9-in-10 date in Advanced only", async () => {
    const ctx = await ctxOf();
    const ov = text(overviewView(ctx));
    for (const sentence of fig(ctx).finish) {
      expect(text(planView(ctx, new URLSearchParams()))).toContain(sentence);
      expect(ov).toContain(sentence);
    }
    for (const nine of fig(ctx).nine) {
      expect(text(planView(ctx, new URLSearchParams()))).not.toContain(nine);
      expect(ov).not.toContain(nine);
    }
    mode = "advanced";
    for (const nine of fig(ctx).nine) {
      expect(text(planView(ctx, new URLSearchParams()))).toContain(nine);
      expect(text(overviewView(ctx))).toContain(nine);
    }
    mode = "simple";
  });
  test("the map is a drill-down from a part: its crumbs go back to the part and the overview, never to a big picture", async () => {
    const ctx = await ctxOf();
    const wave = mapView(ctx, { level: 1, wave: "W1" }, new URLSearchParams());
    expect(text(wave)).toMatch(/Approve Alpha: [\d,]+ issues/);
    expect(wave.body.value).toContain('href="#/outcome/W1"');
    expect(wave.body.value).toContain('href="#/"');
    expect(wave.body.value).not.toContain("Big picture");
    expect(wave.body.value).not.toContain("#/proposal");
    expect(wave.body.value).not.toContain('href="#/map"');
  });
  test("the controls and the lines of a task", async () => {
    const ctx = await ctxOf();
    const id = "01-alpha/A1-1";
    expect(reviewActions(ctx, id, "A task").value).toContain('data-status="question"');
    expect(verdictLine(ctx, id).value).toContain("Not reviewed yet");
    expect(partActions(ctx, { id: "wave/W1", name: "Alpha", issueIds: ["a", "b"] }).value).toContain("Approve Alpha: 2 issues");
    mode = "advanced";
    expect(text(mapView(ctx, { level: 2, wave: "W1", epic: "01-alpha/A1" }, new URLSearchParams()))).toContain("Approve");
    mode = "simple";
  });
});

describe("what the review controls say in each state", () => {
  const A = "01-alpha/A1-1";
  const B = "01-alpha/A1-2";
  const mark = (status: string, o: Record<string, unknown> = {}): Record<string, unknown> => ({ status, comment: "my words", updatedAt: 5, contentHash: "sha256:x", outdated: false, orphan: false, ...o });
  /** A store that holds some marks and asks and answers every write with the given status. */
  async function withState(marks: Record<string, unknown>, asks: Record<string, unknown>, writes: number): Promise<Ctx> {
    const ctx = await ctxOf();
    const reviews = new ReviewStore("render", { delay: 1, hashOf: () => "sha256:x", fetch: async (_u, init) => (init?.method ? Response.json({ error: "no" }, { status: writes }) : Response.json({ marks, asks })) });
    await reviews.init();
    return { ...ctx, reviews };
  }
  test("a saved verdict, an out-of-date one and an unreviewed issue", async () => {
    const ctx = await withState({ [A]: mark("approved"), [B]: mark("change", { outdated: true }) }, {}, 200);
    expect(verdictLine(ctx, A).value).toContain("Approved");
    expect(verdictLine(ctx, B).value).toContain("Out of date: changed since you reviewed. You said: Change asked.");
    // One button gives an out-of-date approval again, on the text as it is now: it is the Approve button, and it says so.
    expect(verdictLine(ctx, B).value).not.toContain("Still true");
    const stale = await withState({ [A]: mark("approved", { outdated: true }) }, {}, 200);
    expect(reviewActions(stale, A, "x").value).toContain("Approve this version");
    expect(verdictLine(ctx, "01-alpha/A1-3").value).toContain("Not reviewed yet");
    expect(commentBox(ctx, "mark", A, { label: "x", preview: true }).value).toContain('maxlength="20000"');
    expect(commentBox(ctx, "mark", A, { label: "x", preview: false }).value).toContain("my words");
  });
  test("a refused write says why, with no Retry; a failed one has Retry; a conflict has two choices", async () => {
    const refused = await withState({}, {}, 400);
    refused.reviews.setComment(A, "words");
    refused.reviews.setVerdict(A, "question");
    await Bun.sleep(30);
    expect(verdictLine(refused, A).value).toContain("Discard my words");
    expect(verdictLine(refused, A).value).not.toContain("Retry");
    const down = await withState({}, {}, 502);
    down.reviews.setComment(A, "words");
    down.reviews.setVerdict(A, "question");
    await Bun.sleep(30);
    expect(verdictLine(down, A).value).toContain(">Retry<");
    const clash = await withState({}, {}, 409);
    clash.reviews.setComment(A, "words");
    clash.reviews.setVerdict(A, "question");
    await Bun.sleep(30);
    expect(verdictLine(clash, A).value).toContain("Use theirs");
  });
  test("a part with an open question reads as a question whatever its issues say, and shows the words", async () => {
    const ctx = await withState({}, { "wave/W1": { status: "question", comment: "why is this first?", updatedAt: 3, reply: null } }, 200);
    const line = groupLine(ctx, "wave/W1").value;
    expect(line).toContain("Question asked");
    expect(line).toContain("why is this first?");
    const buttons = partRowActions(ctx, { id: "wave/W1", name: "Alpha", issueIds: ["x"] }).value;
    expect(buttons).toContain('aria-pressed="true"');
    expect(partActions(ctx, { id: "wave/W1", name: "Alpha", issueIds: ["x"] }).value).not.toContain("btn-primary");
  });
  test("when the marks could not be loaded, nothing reads as not reviewed", async () => {
    const ctx = await ctxOf();
    const reviews = new ReviewStore("render", { fetch: async () => Response.json({ error: "x" }, { status: 503 }) });
    await reviews.init();
    expect(verdictLine({ ...ctx, reviews }, A).value).toContain("could not be loaded");
    expect(groupLine({ ...ctx, reviews }, "wave/W1").value).toContain("could not be loaded");
  });
});

// ---- the round 1 decisions (D1, D2, D7, D8, D12) as markup
/** The size of an apply result in the tests below: a result file is its own input, so its total is its own number. */
const APPLY_TOTAL = 500;
const PACES = ["If agents build at full speed", "At the accepted 0.5 day per task"] as const;
const withMarks = async (marks: Record<string, unknown>, asks: Record<string, unknown> = {}, apply: Partial<Ctx> = {}): Promise<Ctx> => {
  const ctx = await ctxOf();
  const reviews = new ReviewStore("render", { delay: 1, hashOf: () => "sha256:x", fetch: async () => Response.json({ marks, asks }) });
  await reviews.init();
  return { ...ctx, reviews, ...apply };
};
const saved = (status: string, o: Record<string, unknown> = {}): Record<string, unknown> => ({ status, comment: "words", updatedAt: 5, contentHash: "sha256:x", outdated: false, orphan: false, reply: null, hasSeen: true, ...o });

describe("both paces, with equal weight (D2)", () => {
  test("the overview says the year in one sentence and each pace once; the typical date in Simple, the 9-in-10 date only in Advanced", async () => {
    const ctx = await ctxOf();
    const v = overviewView(ctx);
    const t = text(v);
    expect(t.match(/Neither number is promised/g)).toHaveLength(1);
    for (const label of PACES) expect(t.match(new RegExp(label.replace(/\./g, "\\."), "g"))).toHaveLength(1);
    const g = fig(ctx);
    for (const i of [0, 1]) expect(t).toMatch(new RegExp(`${g.year[i]}\\s*; ${g.finish[i]}`));
    expect(t).not.toContain("9 in 10");
    // Said once: no pace box, no legend, no second list of the same dates.
    expect(v.body.value).not.toContain("st-pace\"");
    mode = "advanced";
    expect(text(overviewView(ctx))).toContain(fig(ctx).nine[0] ?? "");
    mode = "simple";
  });
  test("every part is one row of the table, in order, with its tasks done by 31 December at each pace, and the rows add up to the headline", async () => {
    const ctx = await ctxOf();
    const rows = overviewView(ctx).body.value.split('<a class="st-prow"').slice(1);
    expect(rows).toHaveLength(7);
    const done = (k: number): number => rows.reduce((n, r) => n + Number(Array.from(r.matchAll(/<strong>(\d+)<\/strong> of \d+/g))[k]?.[1] ?? 0), 0);
    expect([done(0), done(1)]).toEqual([...fig(ctx).done]);
    expect(text(overviewView(ctx))).not.toMatch(/None by 31 Dec|All by 31 Dec/);
  });
  test("a part's releases are dated at both paces, each line named, and the leftover tasks are counted per pace", async () => {
    const ctx = await ctxOf();
    const v = outcomeView(ctx, "W1");
    if (!v) throw new Error("no W1");
    // Each release has its two dates on one line, the pace named by its short name; the 9-in-10 date is Advanced detail.
    for (const short of ["full speed", "0.5 day per task"]) expect(text(v)).toContain(short);
    expect(text(v)).not.toContain("9 in 10");
    const dates = v.body.value.match(/class="st-date"/g) ?? [];
    expect(dates.length % 2).toBe(0);
    expect(dates.length).toBeGreaterThanOrEqual(6);
  });

  test("the plan chart draws every row twice on the calendar, once per pace, and names both in its header, with no legend and no histogram; the step view has one bar", async () => {
    const ctx = await ctxOf();
    const plan = planView(ctx, new URLSearchParams());
    expect(plan.body.value).toContain("pace-0");
    expect(plan.body.value).toContain("pace-1");
    expect(plan.body.value.match(/data-pace="agent"/g)?.length).toBeGreaterThanOrEqual(7);
    expect(plan.body.value.match(/data-pace="accepted"/g)?.length).toBeGreaterThanOrEqual(7);
    for (const label of PACES) expect(text(plan)).toContain(label);
    expect(plan.body.value).not.toContain("gt-legend");
    expect(plan.body.value).not.toContain("gt-hist");
    expect(text(plan)).not.toContain("Tasks at work");
    expect(text(plan)).not.toContain("Zoom");
    expect(text(plan)).not.toContain("Needs you");
    // The details have a place of their own that is there from the first paint, so selecting a bar moves nothing.
    expect(plan.body.value).toContain('class="gt-panel is-empty"');
    const steps = planView(ctx, new URLSearchParams("x=steps"));
    expect(steps.body.value).not.toContain("pace-1");
  });
  test("a row's description reads both estimates", async () => {
    const ctx = await ctxOf();
    const aria = planView(ctx, new URLSearchParams()).body.value.match(/aria-label="Alpha: ([^"]*)"/)?.[1] ?? "";
    expect(aria).toContain("If agents build at full speed: estimate");
    expect(aria).toContain("At the accepted 0.5 day per task: estimate");
  });
});

describe("Advanced only adds detail (D1)", () => {
  const numbersOf = (s: string): string[] => s.match(/[\d,]+ of [\d,]+ issues approved/g) ?? [];
  test("the overview, the review page and a part page say the same counts and the same names in both modes", async () => {
    const ctx = await withMarks({ "01-alpha/A1-1": saved("approved") });
    const names = (v: { body: { value: string } }, cls: string): string[] => [...v.body.value.matchAll(new RegExp(`class="${cls}">([^<]+)<`, "g"))].map((m) => (m[1] ?? "").trim());
    const pages: [string, (c: Ctx) => { body: { value: string } }][] = [["overview", overviewView], ["review", (c) => reviewView(c, new URLSearchParams())], ["part", (c) => outcomeView(c, "W1") ?? overviewView(c)]];
    const seen: Record<string, { simple: string; advanced: string }> = {};
    for (const [name, view] of pages) {
      mode = "simple";
      const simple = text(view(ctx));
      const simpleNames = names(view(ctx), "st-card-name");
      mode = "advanced";
      const advanced = text(view(ctx));
      // Advanced may show more (a task group's own count); it never shows a different number for what Simple shows.
      if (name === "review") expect(numbersOf(simple).length).toBeGreaterThan(0);
      for (const n of numbersOf(simple)) expect([name, numbersOf(advanced).includes(n)]).toEqual([name, true]);
      expect(names(view(ctx), "st-card-name")).toEqual(simpleNames);
      seen[name] = { simple, advanced };
    }
    mode = "simple";
    // The verdict button names the same scope in both modes.
    expect(seen["part"]?.simple.match(/Approve Alpha: [\d,]+ issues/)?.[0]).toBe(seen["part"]?.advanced.match(/Approve Alpha: [\d,]+ issues/)?.[0]);
    // Every part's name appears in both, and Advanced is longer, never shorter.
    for (const n of ["Alpha", "AI agent", "Investigations", "Beta", "Kubernetes", "Later"]) {
      expect(seen["review"]?.simple).toContain(n);
      expect(seen["review"]?.advanced).toContain(n);
    }
    expect(seen["part"]?.advanced.length).toBeGreaterThan(seen["part"]?.simple.length ?? 0);
  });
  test("the glossary explains both paces and the cut simulator in Simple and in Advanced, and calls a part a part", async () => {
    const ctx = await ctxOf();
    const D = mapData(ctx);
    const data = { paces: ctx.schedule?.paces.map((p) => ({ id: p.id, label: p.label, mLaneDays: p.mLaneDays })) ?? null, parts: D.waves.map((w) => w.text.label), areas: [] };
    const advanced = glossaryOf(D.words, "W0", "W6", true, data);
    for (const list of [simpleGlossaryOf(data), advanced]) {
      const terms = list.map((g) => g.term);
      for (const t of ["If agents build at full speed", "At the accepted 0.5 day per task", "Cut a part"]) expect(terms).toContain(t);
    }
    expect(advanced[0]).toMatchObject({ term: "Part" });
    expect(D.words.noun).toBe("part");
  });
  test("the decisions, the export and the cut simulator are the same in both modes", async () => {
    const ctx = await ctxOf();
    const take = (m: "simple" | "advanced"): string[] => {
      mode = m;
      const o = overviewView(ctx);
      const out = [o.body.value.match(/class="rv-gate-n"><strong>(\d+)/g)?.join("|") ?? "", String(reviewView(ctx, new URLSearchParams()).body.value.includes('data-act="r-export"')), text(cutView(ctx, new URLSearchParams("off=W6"))).match(/\d+ tasks would no longer be built/)?.[0] ?? ""];
      mode = "simple";
      return out;
    };
    expect(take("simple")).toEqual(take("advanced"));
  });
});

describe("the review page's v1 features (D12)", () => {
  test("the decisions are on the Overview, not the review page: every owner task, the one that holds up the most first, each with its count, its question and the day it is needed", async () => {
    const ctx = await ctxOf();
    const o = overviewView(ctx);
    const counts = [...o.body.value.matchAll(/class="rv-gate-n"><strong>([\d,]+)<\/strong>/g)].map((m) => Number((m[1] ?? "").replace(/,/g, "")));
    expect(counts).toHaveLength(10);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    expect(counts[0]).toBeGreaterThan(200);
    const t = text(o);
    expect(t).toContain("Needs you 10");
    expect(t).toContain("tasks held up");
    expect(t).toMatch(/Needed by [A-Z][a-z]{2} \d+/);
    expect(t).toContain("This opens Server stage 2.");
    const r = reviewView(ctx, new URLSearchParams());
    expect(r.body.value).not.toContain("rv-gate-n");
    expect(text(r)).toContain("10 decisions wait for you");
  });
  test("the plan-health strip is the planner's detail: Advanced shows the checks to look at and the counts, Simple shows neither", async () => {
    const ctx = await ctxOf();
    const t = text(reviewView(ctx, new URLSearchParams()));
    expect(t).not.toContain("plan checks to look at");
    expect(t).not.toMatch(/[\d,]+ blockers/);
    expect(t).not.toContain("checks pass");
    expect(text(overviewView(ctx))).not.toContain("Plan health");
    mode = "advanced";
    const a = text(reviewView(ctx, new URLSearchParams()));
    expect(a).toContain(`${ctx.health.checks.filter((c) => c.status !== "pass").length} plan checks to look at`);
    const r = ctx.health.report;
    if (!r || r.blockers === null || r.crossPlan === null) throw new Error("the fixture has no converter report");
    const n = (x: number): string => x.toLocaleString("en-US");
    expect(a).toContain(`${n(r.issues)} issues`);
    expect(a).toContain(`${r.initiatives} initiatives, ${r.epics} epics, ${n(r.tasks)} tasks`);
    expect(a).toContain(`${n(r.blockers)} blockers (${r.crossPlan} across plans)`);
    expect(a).toContain(`${ctx.health.checks.filter((c) => c.status === "pass").length} of ${ctx.health.checks.length} checks pass`);
    mode = "simple";
  });
  test("a plan with no report and no checks draws no strip anywhere", async () => {
    const ctx = { ...(await ctxOf()), health: { report: null, checks: [], sources: [] } };
    expect(text(overviewView(ctx))).not.toContain("Plan health");
    expect(text(reviewView(ctx, new URLSearchParams()))).not.toContain("Plan health");
  });
  test("apply progress is not on the page until an apply result exists", async () => {
    const ctx = await ctxOf();
    const t = text(reviewView(ctx, new URLSearchParams()));
    expect(t).not.toContain("Apply progress");
    expect(t).not.toContain("Nothing has been applied yet");
  });
  test("with an apply result (schema 1) they show the count, the state, the failures and the map from a draft key to its issue", async () => {
    const applied = { updatedAt: "2026-12-20T10:00:00Z", state: "rate_limit" as const, total: APPLY_TOTAL, done: 120, created: 100, existing: 20, failed: 2, failures: [{ key: "01-alpha/A1-3", message: "GitHub answered 422", at: "2026-12-20T09:59:00Z" }, { key: "01-alpha/A1-4", message: "GitHub answered 422", at: "2026-12-20T09:59:01Z" }], resumeAt: "2026-12-20T11:00:00Z", keyToIssue: { "01-alpha/A1-1": { repo: "demo/alpha-service", number: 12, outcome: "created" as const }, "01-alpha/A1-2": { repo: "demo/alpha-service", number: 13, outcome: "existing" as const } } };
    const ctx = await withMarks({}, {}, { applied: { kind: "result", result: applied } });
    const html = reviewView(ctx, new URLSearchParams()).body.value;
    const t = text(reviewView(ctx, new URLSearchParams()));
    expect(t).toContain(`120 of ${APPLY_TOTAL} issues exist on GitHub`);
    expect(t).toContain("2 failures");
    expect(t).toContain("Paused: waiting for the GitHub rate limit; try again after 2026-12-20 11:00 UTC");
    expect(t).toContain("01-alpha/A1-3 GitHub answered 422");
    expect(t).toContain("Which issue each draft key became");
    expect(html).toContain('<a href="https://github.com/demo/alpha-service/issues/12" rel="noopener noreferrer" target="_blank">demo/alpha-service#12</a>');
    expect(html).toContain("demo/alpha-service#13");
  });
  test("an apply result the page cannot trust says so in words: another version, unreadable (with counts), interrupted, and a rate limit with no end time", async () => {
    const at = async (applied: Ctx["applied"], now?: number): Promise<string> => {
      const ctx = await withMarks({}, {}, { applied });
      const { applyBlock } = await import("../src/handoff");
      return applyBlock(ctx, now).value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    };
    expect(await at({ kind: "other" })).toContain("for another version of the plan");
    expect(await at({ kind: "unreadable", done: 120, total: APPLY_TOTAL })).toMatch(new RegExp(`cannot be read.*120 of ${APPLY_TOTAL} issues exist`));
    expect(await at({ kind: "unreadable", done: null, total: null })).not.toContain("Nothing has been created");
    expect(await at({ kind: "none" })).toContain("Nothing has been applied yet");
    const run = { updatedAt: "2026-12-20T10:00:00Z", state: "running" as const, total: APPLY_TOTAL, done: 5, created: 5, existing: 0, failed: 0, failures: [], resumeAt: null, keyToIssue: {} };
    expect(await at({ kind: "result", result: run }, Date.parse("2026-12-20T10:00:20Z"))).toContain("Running");
    expect(await at({ kind: "result", result: run }, Date.parse("2026-12-20T10:05:00Z"))).toContain("Interrupted: no update for 5 minutes");
    const limited = { ...run, state: "rate_limit" as const, done: 5, created: 5 };
    expect(await at({ kind: "result", result: limited })).toContain("try again after 2026-12-20 11:00 UTC");
  });
  test("export: one text with the change requests and the open questions, each with its draft key; approvals are not in it", async () => {
    const ctx = await withMarks({
      "01-alpha/A1-1": saved("change", { comment: "Split this task in two." }),
      "01-alpha/A1-2": saved("question", { comment: "Why is this first?", reply: { text: "Because the gate blocks it.", by: "tailrocks-architect", at: 1, stale: false } }),
      "01-alpha/A1-3": saved("approved", { comment: "fine" }),
    }, { "wave/W2": { status: "change", comment: "Move the AI agent earlier.", updatedAt: 3, reply: null } });
    const out = changeRequestsText(ctx, new Date(Date.UTC(2026, 11, 9)));
    expect(out).toContain("Change requests for demo");
    expect(out).toContain("From the owner, 2026-12-09.");
    expect(out).toContain("2 change requests, 1 open question.");
    expect(out).toMatch(/## Change requests\n1\. .*\n {3}Move the AI agent earlier\.|## Change requests\n1\. .*\n {3}Split this task in two\./);
    expect(out).toContain("draft key 01-alpha/A1-1");
    expect(out).toContain("Split this task in two.");
    expect(out).toContain("## Questions to answer");
    expect(out).toContain("Why is this first?");
    expect(out).toContain("Agent reply (tailrocks-architect): Because the gate blocks it.");
    // An agent is told how to answer a question: the file, the key, and the number of the question. No route is named.
    expect(out).toContain('Answer under the key "01-alpha/A1-2" with "to": 5');
    expect(out).toContain(".review/replies.json");
    expect(out).not.toContain("/api/replies");
    expect(out).not.toMatch(/Answer under the key .*A1-1/);
    // The plan's digest is the fixture's own: the golden file holds a stand-in for it, so a refresh of the fixture does not edit it.
    const normal = out.replaceAll(ctx.digest ?? "", "sha256:<digest>").replaceAll(ctx.digest?.slice(7, 15) ?? "", "<digest8>");
    if (!(await Bun.file(join(DATA, "export-text.golden.txt")).exists())) await Bun.write(join(DATA, "export-text.golden.txt"), normal);
    expect(normal).toBe(await Bun.file(join(DATA, "export-text.golden.txt")).text());
    expect(out).not.toContain("fine");
    expect(out).not.toContain("A1-3");
  });
  test("export with nothing to send says so, and the page has no export section until there is a request", async () => {
    const ctx = await ctxOf();
    expect(changeRequestsText(ctx, new Date(Date.UTC(2026, 11, 9)))).toContain("The owner has asked for no change and has no open question.");
    expect(reviewView(ctx, new URLSearchParams()).body.value).not.toContain('data-act="r-export"');
    const asked = await withMarks({ "01-alpha/A1-1": saved("change", { comment: "Split it." }) });
    // (The page itself draws the owner's words as markdown, which is a browser journey; the block is what it shows.)
    const html = exportBlock(asked).value;
    expect(html).toContain('data-act="r-export"');
    expect(html).toContain("Export my change requests");
    expect(html).toContain('id="rv-export-text"');
  });
  test("a request with no words is not sent", async () => {
    const ctx = await withMarks({ "01-alpha/A1-1": saved("change", { comment: "" }), "01-alpha/A1-2": saved("question", { comment: "Why?" }) });
    const out = changeRequestsText(ctx, new Date(Date.UTC(2026, 11, 9)));
    expect(out).toContain("0 change requests, 1 open question.");
    expect(out).not.toContain("A1-1");
  });
  test("an out-of-date mark offers 'What changed since you approved'; an up-to-date one does not", async () => {
    const ctx = await withMarks({ "01-alpha/A1-1": saved("approved", { outdated: true, comment: "" }), "01-alpha/A1-2": saved("approved") });
    expect(changesBlock(ctx, "01-alpha/A1-1").value).toContain("What changed since you approved");
    expect(changesBlock(ctx, "01-alpha/A1-1").value).toContain('data-act="r-changes"');
    expect(changesBlock(ctx, "01-alpha/A1-2").value).toBe("");
    const asked = await withMarks({ "01-alpha/A1-1": saved("change", { outdated: true, comment: "" }) });
    expect(changesBlock(asked, "01-alpha/A1-1").value).toContain("What changed since you reviewed it");
    const r = text(reviewView(ctx, new URLSearchParams()));
    expect(r).toContain("What changed since you approved");
  });
  test("the diff names what was added and removed, with a mark on each line besides its colour", () => {
    const v = diffHtml({ seen: "Title: A\nSame\nOld line", now: "Title: A\nSame\nNew line\nExtra" }).value;
    expect(v).toContain("1 line removed");
    expect(v).toContain("2 lines added");
    expect(v).toContain('<li class="chg-del"><span class="chg-mark" aria-hidden="true">−</span><span class="visually-hidden">Removed: </span><span class="chg-text"><mark class="chg-w">Old</mark> line</span></li>');
    expect(v).toContain("chg-add");
    expect(diffHtml({ seen: "same", now: "same" }).value).toContain("No visible change");
    expect(diffHtml({ seen: null, now: "Title: A" }).value).toContain("did not keep the text you read");
  });
  test("an agent's reply shows only under a question: with no reply, or on another verdict, there is nothing (the drawn reply is a browser journey: it is markdown)", async () => {
    const reply = { text: "Because the gate blocks it.", by: "tailrocks-architect", at: Date.UTC(2026, 11, 9), stale: false };
    expect(replyBlock(reply, "change").value).toBe("");
    expect(replyBlock(reply, "approved").value).toBe("");
    expect(replyBlock(null, "question").value).toBe("");
    expect(replyBlock(undefined, "question").value).toBe("");
    const plain = await withMarks({ "01-alpha/A1-2": saved("question", { comment: "" }) });
    expect(reviewView(plain, new URLSearchParams()).body.value).not.toContain("data-reply");
  });
});

describe("the cut simulator page (D12e)", () => {
  test("with nothing cut it lists every part ticked and both paces with one line each", async () => {
    const ctx = await ctxOf();
    const v = cutView(ctx, new URLSearchParams());
    expect(v.body.value.match(/<input type="checkbox" data-act="c-toggle"/g)).toHaveLength(7);
    expect(v.body.value).not.toContain("unchecked");
    expect(v.body.value.match(/ checked>/g)).toHaveLength(7);
    for (const label of PACES) expect(text(v)).toContain(label);
    // The scheduler's own headline, once per pace, and no second baseline.
    for (const y of fig(ctx).year) expect(text(v)).toContain(y);
    expect(text(v)).toContain("Nothing is cut yet");
    expect(text(v)).not.toMatch(/551|715|With everything|With your cut/);
    expect(text(v)).toContain("Untick a part to see what goes with it");
  });
  test("a cut shows only differences against the headline, for both paces, and what disappears", async () => {
    const ctx = await ctxOf();
    const v = cutView(ctx, new URLSearchParams("off=W6"));
    const t = text(v);
    // The headline stays the scheduler's; the cut adds how much sooner, how many tasks fewer and what is done by 31 December.
    expect(t).toContain(fig(ctx).year[0] ?? "");
    expect(v.body.value.match(/class="cut-delta/g)).toHaveLength(2);
    expect(t).toMatch(/\d+ days? sooner: about [A-Z][a-z]{2} \d+|No sooner/);
    expect(t).toMatch(/[\d,]+ tasks? fewer to build/);
    expect(t).toMatch(/[\d,]+ tasks? fewer done by 31 December/);
    expect(t).toMatch(new RegExp(`[\\d,]+ tasks would no longer be built: ${fig(ctx).part("W6").tasks} tasks in the parts you left out`));
    expect(t).toMatch(/\d+ task groups left empty/);
    // The same cut, said in the same three kinds as the plan's headline: agents', yours, and left out of the schedule. They add up.
    const kinds = /Of them ([\d,]+) tasks? (?:is|are) built by agents, (\d+) (?:is|are) yours(?:, and (\d+) (?:is|are) left out)?/.exec(t);
    expect(Number(kinds?.[1]?.replace(/,/g, "")) + Number(kinds?.[2]) + Number(kinds?.[3] ?? 0)).toBe(fig(ctx).part("W6").tasks);
    // The part that was left out is the one unticked.
    expect(v.body.value.match(/ checked>/g)).toHaveLength(6);
  });
  test("cutting the owner's answers drags the tasks that wait for them with it, and the gates they hold disappear", async () => {
    const ctx = await ctxOf();
    const t = text(cutView(ctx, new URLSearchParams("off=W0")));
    expect(t).toContain("Tasks that cannot start without what you cut");
    expect(t).toContain("Decisions you would no longer have to make");
  });
  test("a part that is not in the plan is ignored, and a plan with no schedule still shows what disappears", async () => {
    const ctx = await ctxOf();
    expect(text(cutView(ctx, new URLSearchParams("off=W99")))).toContain("Untick a part to see what goes with it");
    const bare = { ...ctx, schedule: null, facts: null };
    const t = text(cutView(bare, new URLSearchParams("off=W6")));
    expect(t).toContain("This plan has no schedule");
    expect(t).toContain("would no longer be built");
  });
  test("with nothing cut the page's numbers are the headline: no difference at all; with a cut the replay only ever subtracts", async () => {
    const ctx = await ctxOf();
    const out = simulateCut(ctx, cutOf(mapData(ctx), new Set()));
    expect(out).toHaveLength(2);
    for (const p of out) expect(p.delta).toEqual({ daysSooner: 0, tasksFewer: 0, doneDelta: 0 });
    expect(out.map((p) => p.facts?.doneByYearEnd)).toEqual([...fig(ctx).done]);
    const cut = simulateCut(ctx, cutOf(mapData(ctx), new Set(["W6"])));
    for (const p of cut) {
      expect(p.delta.tasksFewer).toBeGreaterThan(100);
      expect(p.delta.daysSooner).toBeGreaterThanOrEqual(0);
      expect(p.delta.doneDelta).toBeLessThanOrEqual(0);
    }
  });
  test("what a cut says about a pace is the same as the Overview says about it, from the same facts", async () => {
    const ctx = await ctxOf();
    const t = text(cutView(ctx, new URLSearchParams()));
    for (const p of ctx.facts?.paces ?? []) expect(t).toContain(p.yearText);
  });
});

describe("the frozen GitHub imitation (D7)", () => {
  test("an issue page keeps the plan's own fields and drops the invented ones", async () => {
    mode = "advanced";
    const ctx = await ctxOf();
    const i = ctx.model.byId.get("00-workspace-foundation/F0-1");
    if (!i) throw new Error("no issue");
    const v = issueView(ctx, i);
    const t = text(v);
    for (const gone of ["Runtime", "Development", "0% Done", "0% complete", "Projects", "No one: parent issue", "Status"]) expect([gone, t.includes(gone)]).toEqual([gone, false]);
    expect(v.body.value).not.toContain("state-badge");
    expect(v.body.value).not.toContain("repo-title");
    for (const kept of ["Build plan", "Agent", "Model", "Review agent", "Milestone", "Relationships", "plan key"]) expect(t).toContain(kept);
    expect(v.body.value).toContain('href="#/milestones"');
    expect(text(v)).toContain("Not created yet");
    // The page asks for the issue's text as it draws; let that answer arrive while the stand-ins for the browser are still here.
    await Bun.sleep(30);
    mode = "simple";
  });
  test("once applied, an issue shows the GitHub number its draft became, as a link built from its repo and number", async () => {
    mode = "advanced";
    const applied = { updatedAt: "2026-12-20T10:00:00Z", state: "done" as const, total: APPLY_TOTAL, done: APPLY_TOTAL, created: APPLY_TOTAL, existing: 0, failed: 0, failures: [], resumeAt: null, keyToIssue: { "00-workspace-foundation/F0-1": { repo: "demo/platform", outcome: "created" as const, number: 12 }, "00-workspace-foundation/F0-2": { repo: "demo/platform", outcome: "existing" as const, number: 13 } } };
    const ctx = await withMarks({}, {}, { applied: { kind: "result", result: applied } });
    const view = (key: string): string => {
      const i = ctx.model.byId.get(`00-workspace-foundation/${key}`);
      if (!i) throw new Error("no issue");
      return issueView(ctx, i).body.value;
    };
    expect(view("F0-1")).toContain('<a href="https://github.com/demo/platform/issues/12" rel="noopener noreferrer" target="_blank">');
    expect(view("F0-2")).toContain("#13");
    expect(view("F0-2")).toContain('href="https://github.com/demo/platform/issues/13"');
    expect(view("F0-3")).toContain("Not created yet");
    await Bun.sleep(30);
    mode = "simple";
  });
  test("the milestone list shows each repository's milestones with what the plan holds and what you reviewed, and nothing about progress that does not exist", async () => {
    const ctx = await ctxOf();
    const v = milestonesView(ctx);
    const t = text(v);
    expect(t).toContain("Milestones");
    expect(t).toMatch(/\d+ milestones in \d+ repositories/);
    expect(t).toMatch(/\d+ issues, \d+ tasks/);
    expect(t).toMatch(/\d+\/\d+ reviewed/);
    for (const gone of ["0% complete", "open", "Closed", "Open "]) expect([gone, t.includes(gone)]).toEqual([gone, false]);
    const repo = [...ctx.model.repos.values()][0];
    const m = repo?.milestones[0];
    if (!m) throw new Error("no milestone");
    const one = text(milestoneView(ctx, m, new URLSearchParams()));
    expect(one).toContain(m.title);
    expect(milestoneView(ctx, m, new URLSearchParams()).body.value).toContain('href="#/issue/');
  });
  test("every page keeps 'Proposal, not built' in the header", async () => {
    const index = await Bun.file(join(DATA, "../../src/main.ts")).text();
    expect(index).toContain("Proposal, not built");
    expect(index).not.toContain("hdr-search");
    expect(index).not.toContain("gsearch");
  });
});

// ---- round 4, track J: the owner's journey pages
async function taskrockCtx(): Promise<Ctx> {
  const issues = ReviewFile.parse(await Bun.file(join(DATA, "taskrock-review.json")).json()).issues;
  const proposal = ProposalFile.parse(await Bun.file(join(DATA, "proposal-taskrock.json")).json());
  const model = buildModel(issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "sha256:x" })));
  const reviews = new ReviewStore("render", { fetch: async () => Response.json({ marks: {}, asks: {} }), hashOf: () => "sha256:x" });
  await reviews.init();
  return { model, proposal, content: ContentFile.parse({}), dataset: { id: "taskrock", name: "taskrock" }, reviews, schedule: null, facts: null, applied: { kind: "none" }, health: { report: null, checks: [], sources: [] }, digest: null, generated: "2026-12-08T00:00:00.000Z", unassigned: [] };
}
const approvedAll = async (extra: Partial<Ctx> = {}, asks: Record<string, unknown> = {}): Promise<Ctx> => {
  const base = await ctxOf();
  const marks = Object.fromEntries(base.model.issues.map((i) => [i.id, saved("approved", { comment: "" })]));
  return withMarks(marks, asks, extra);
};
const request = (status: string): Record<string, unknown> => ({ status, comment: "Please reorder this.", updatedAt: 5, reply: null });
const pct = (v: { body: { value: string } }): number => Number(/class="rv-pct">(\d+)%/.exec(v.body.value)?.[1] ?? NaN);

describe("round 4 J: one count of approved issues (R4-10)", () => {
  test("an open change request on a part takes its issues out of the ring, the percent and the line; closing it brings them back", async () => {
    const all = await approvedAll();
    expect(pct(reviewView(all, new URLSearchParams()))).toBe(100);
    const N = all.model.issues.length;
    expect(text(reviewView(all, new URLSearchParams()))).toContain(`${N} of ${N} issues approved`);
    const asked = await approvedAll({}, { "wave/W2": request("change") });
    const v = reviewView(asked, new URLSearchParams());
    expect(pct(v)).toBeLessThan(100);
    const left = N - fig(asked).part("W2").issues;
    expect(text(v)).toContain(`${left} of ${N} issues approved`);
    expect(progressOf(asked).issues.approved).toBe(left);
    expect(text(v)).not.toContain(`${N} of ${N}`);
    const closed = await approvedAll();
    expect(text(reviewView(closed, new URLSearchParams()))).toContain(`${N} of ${N} issues approved`);
  });
});

describe("round 4 J: when the plan is ready to apply (R4-09, R4-14)", () => {
  const fail = { id: "check", label: "taskrock check", status: "fail" as const, detail: "2 errors, 0 warnings" };
  test("a failing plan check blocks Ready, and is named as a blocker with a count", async () => {
    const base = await approvedAll();
    const ctx = { ...base, health: { ...base.health, checks: [...base.health.checks, fail] } };
    const t = text(reviewView(ctx, new URLSearchParams()));
    expect(t).toContain("Not complete yet");
    expect(t).toMatch(/1 plan check fails/);
    expect(t).not.toContain("Review complete");
    const two = { ...base, health: { ...base.health, checks: [...base.health.checks, fail, { ...fail, id: "x" }] } };
    expect(text(reviewView(two, new URLSearchParams()))).toMatch(/2 plan checks fail/);
  });
  test("with nothing failing the review is complete, warnings do not block, and one next step is named", async () => {
    const ctx = await approvedAll();
    expect(ctx.health.checks.some((c) => c.status === "warn")).toBe(true);
    const t = text(reviewView(ctx, new URLSearchParams()));
    expect(t).toContain("Review complete");
    expect(t).toContain("Ask the agent to run apply");
    expect(t).toContain("Plan digest");
    expect(t).not.toContain("Not complete yet");
  });
  test("Simple says it in one sentence and draws no warning box; Advanced names the checks with their counts", async () => {
    const ctx = await approvedAll();
    expect(text(reviewView(ctx, new URLSearchParams()))).not.toContain("plan checks to look at");
    mode = "advanced";
    expect(text(reviewView(ctx, new URLSearchParams()))).toContain("2 plan checks to look at");
    mode = "simple";
  });
  test("a part with nothing to say draws no unit of 'issue' with a bad plural", async () => {
    const ctx = await ctxOf();
    const one = { ...ctx, unassigned: ["01-alpha/A1-1"] };
    expect(text(reviewView(one, new URLSearchParams()))).toContain("1 issue belongs to no part and cannot be approved");
  });
});

describe("round 4 J: a part page lists what its button approves (R4-08)", () => {
  const rows = (v: { body: { value: string } }): number => v.body.value.match(/data-row="/g)?.length ?? 0;
  const button = (v: { body: { value: string } }): number => Number(/Approve [^<:]+: ([\d,]+) issues?/.exec(text(v))?.[1]?.replace(/,/g, ""));
  test("every part: the rows are the issues the Approve button names, and nothing says 'listed below' without a list", async () => {
    const ctx = await ctxOf();
    for (const w of mapData(ctx).waves) {
      const v = outcomeView(ctx, w.id);
      if (!v) throw new Error(w.id);
      expect([w.id, rows(v)]).toEqual([w.id, button(v)]);
      expect(text(v)).not.toContain("listed below");
    }
  });
  test("the owner tasks come first, by name, each with a link to its issue page", async () => {
    const ctx = await ctxOf();
    const v = outcomeView(ctx, "W0");
    if (!v) throw new Error("no W0");
    expect(v.body.value).toMatch(/id="st-covers"[\s\S]*?data-row="owner"[\s\S]*?href="#\/issue\//);
    expect(v.body.value.match(/data-row="owner"/g)?.length).toBe(2);
  });
  test("the same on a plan with no written words", async () => {
    const ctx = await taskrockCtx();
    for (const w of mapData(ctx).waves) {
      const v = outcomeView(ctx, w.id);
      if (!v) throw new Error(w.id);
      expect([w.id, rows(v)]).toEqual([w.id, button(v)]);
    }
  });
});

describe("round 4 J: the decision cards (R4-11, R4-12, R4-13)", () => {
  test("a card opens the issue page, and the map is a second link in Advanced only", async () => {
    const ctx = await ctxOf();
    const v = overviewView(ctx);
    const first = /<li class="rv-gate"[\s\S]*?<a class="row-link" href="([^"]+)"/.exec(v.body.value)?.[1];
    expect(first?.startsWith("#/issue/")).toBe(true);
    expect(v.body.value).not.toContain("#/map/W0/");
    mode = "advanced";
    expect(overviewView(ctx).body.value).toMatch(/class="rv-gate[\s\S]*?href="#\/map\/W0\//);
    mode = "simple";
  });
  test("an approved owner task reads 'Plan text approved', not 'Approved'", async () => {
    const id = gatesOfIds(await ctxOf())[0] ?? "";
    const ctx = await withMarks({ [id]: saved("approved", { comment: "" }) });
    const card = /<li class="rv-gate"[\s\S]*?<\/li>/.exec(overviewView(ctx).body.value)?.[0] ?? "";
    expect(card.replace(/<[^>]+>/g, " ")).toContain("Plan text approved");
    expect(card).not.toMatch(/>\s*Approved\s*</);
  });
  test("no decision title is cut and then continued, and a count agrees with its verb", async () => {
    const ctx = await ctxOf();
    const v = overviewView(ctx).body.value;
    for (const m of v.matchAll(/<a class="row-link" href="#\/issue\/[^"]+">([^<]*)<\/a>/g)) expect([m[1], m[1]?.endsWith("…")]).toEqual([m[1], false]);
    expect(text(overviewView(ctx))).not.toMatch(/\b1 tasks? wait\b/);
  });
  test("by 31 December: the reason for the gap, then the numbers, then the caveat", async () => {
    const ctx = await ctxOf();
    const t = text(overviewView(ctx));
    const reason = t.indexOf("They differ in one thing");
    const numbers = t.indexOf(fig(ctx).year[0] ?? "");
    const caveat = t.indexOf("Neither number is promised");
    expect(reason).toBeGreaterThan(-1);
    expect(reason).toBeLessThan(numbers);
    expect(numbers).toBeLessThan(caveat);
  });
});

describe("round 4 J: the review page lists what needs another look (R4-17)", () => {
  test("four out-of-date issues are four rows above the parts, each with a place for its changed line; none, no section", async () => {
    const ids = ["01-alpha/A1-1", "01-alpha/A1-2", "01-alpha/A1-3", "01-alpha/A1-4"];
    const ctx = await withMarks(Object.fromEntries(ids.map((id) => [id, saved("approved", { outdated: true, comment: "" })])));
    const v = reviewView(ctx, new URLSearchParams());
    expect(text(v)).toContain("Needs another look (4)");
    expect(v.body.value.match(/<ul class="rv-list" id="rv-stale-list">/g)).toHaveLength(1);
    expect(v.body.value.match(/data-first-change="/g)).toHaveLength(4);
    expect(v.body.value.indexOf("stale-h")).toBeLessThan(v.body.value.indexOf('id="by-h"'));
    const none = reviewView(await ctxOf(), new URLSearchParams());
    expect(none.body.value).not.toContain("stale-h");
    expect(text(none)).not.toContain("Needs another look");
  });
});

const gatesOfIds = (ctx: Ctx): string[] => gatesOf(mapData(ctx)).map((g) => g.task.id);

describe("round 5 J: one unit per count (R5-24)", () => {
  test("one open request on a part is one request in the readiness line, with the issues it covers beside it", async () => {
    const ctx = await approvedAll({}, { "wave/W2": request("change") });
    const covered = fig(ctx).part("W2").issues;
    const t = text(reviewView(ctx, new URLSearchParams()));
    expect(t).toContain(`1 change request open (covers ${covered} issues)`);
    expect(t).not.toMatch(/\b\d{2,} (questions and change requests|question or change request)/);
    expect(t).not.toContain(`${covered + 1} `);
  });
  test("a question and a change request on single issues are two requests, with nothing to cover", async () => {
    const ctx = await approvedAll({}, {});
    const marks = { "01-alpha/A1-1": saved("change"), "01-alpha/A1-2": saved("question") };
    const asked = await withMarks({ ...Object.fromEntries(ctx.model.issues.map((i) => [i.id, saved("approved", { comment: "" })])), ...marks });
    const t = text(reviewView(asked, new URLSearchParams()));
    expect(t).toContain("2 questions and change requests open");
    expect(t).not.toContain("covers");
  });
  test("a part's tasks are counted in one way on the Overview and the Cut page: the Cut row says what its number holds, and it adds up to the Overview's", async () => {
    const ctx = await ctxOf();
    const overview = overviewView(ctx).body.value.split('<a class="st-prow"').slice(1);
    const cut = cutView(ctx, new URLSearchParams()).body.value.split('<li class="cut-part"').slice(1);
    const D = mapData(ctx);
    expect(cut).toHaveLength(D.waves.length);
    D.waves.forEach((w, n) => {
      const agents = Number(/<strong>\d+<\/strong> of (\d+)/.exec(overview[n] ?? "")?.[1] ?? NaN);
      const row = (cut[n] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      expect([w.id, row]).toEqual([w.id, expect.stringContaining(`${w.tasks.length} tasks in all`)]);
      expect([w.id, row]).toEqual([w.id, expect.stringContaining(`${agents} built by agents`)]);
      const yours = w.tasks.filter(isOwner).length;
      const left = w.tasks.length - agents - yours;
      expect(left).toBeGreaterThanOrEqual(0);
      expect([w.id, row.includes(`${yours} for you`)]).toEqual([w.id, yours > 0]);
      expect([w.id, row.includes(`${left} not scheduled`)]).toEqual([w.id, left > 0]);
    });
  });
});

describe("round 5 J: the year-end answer once, and a starting state that is not an alarm (R5-27, R5-38)", () => {
  test("each pace's year-end line is on the Overview once; the caveat is a note after the numbers, not a heading-size line of its own", async () => {
    const ctx = await ctxOf();
    const v = overviewView(ctx);
    const t = text(v);
    for (const y of fig(ctx).year) expect(t.split(y)).toHaveLength(2);
    expect(t.split("Neither number is promised")).toHaveLength(2);
    // The note uses the muted one-line style of the basis line; the bold sentence style is for what the owner must read.
    expect(v.body.value).toMatch(/<p class="st-basis"[^>]*id="st-numbers">/);
    expect(v.body.value).not.toContain("st-sentence");
    expect(t.indexOf("Neither number is promised")).toBeGreaterThan(t.indexOf(fig(ctx).year[1] ?? ""));
  });
  test("before anything is approved the Review page says so in words, with no 'current text' and no cross", async () => {
    const ctx = await ctxOf();
    const n = fig(ctx).issues;
    const v = reviewView(ctx, new URLSearchParams());
    const t = text(v);
    expect(t).toContain(`Nothing is approved yet. Apply unlocks when all ${n} issues are approved.`);
    expect(t).not.toContain("at their current text");
    expect(t).not.toMatch(/\d+ of \d+ issues not approved/);
    const ready = v.body.value.slice(v.body.value.indexOf('id="rd-h"'));
    expect(ready.slice(0, ready.indexOf("</section>"))).not.toContain("icon-x");
  });
  test("with some approved the line counts what is left, in the same words", async () => {
    const ctx = await approvedAll({}, { "wave/W2": request("change") });
    const t = text(reviewView(ctx, new URLSearchParams()));
    const left = fig(ctx).part("W2").issues;
    expect(t).toContain(`${left} of ${fig(ctx).issues} issues not approved yet`);
    expect(t).not.toContain("current text");
  });
});

describe("round 5 J: the Review page shows the digest the apply run prints (R5-09, R5-D8, R5-D10)", () => {
  const DIGEST = `sha256:3fa9c1d2${"ab".repeat(28)}`;
  const withDigest = async (digest: string | null, all: boolean): Promise<Ctx> => ({ ...(all ? await approvedAll() : await ctxOf()), digest });
  test("when the review is complete, the first eight characters of the digest are on the page, the whole value is one click away, and the heading does not say Ready to apply", async () => {
    const ctx = await withDigest(DIGEST, true);
    const v = reviewView(ctx, new URLSearchParams());
    const t = text(v);
    expect(t).toContain("Review complete");
    expect(t).not.toContain("Ready to apply");
    expect(t).toContain("Plan digest 3fa9c1d2");
    expect(t).toContain("The apply run prints the same eight characters in its summary on GitHub; compare them there before you approve it.");
    expect(t).toContain("Your approvals here are recorded in this browser's review store only; the approval on GitHub is the human act.");
    // The whole digest sits inside the toggle, not in the line itself.
    expect(v.body.value).toMatch(/<details class="rv-digest"><summary>Show full<\/summary><code>sha256:3fa9c1d2[0-9a-f]{56}<\/code><\/details>/);
    expect(t).not.toContain("Check that it matches");
  });
  test("before it is complete the heading says so with a state icon, and the digest line is the same", async () => {
    const v = reviewView(await withDigest(DIGEST, false), new URLSearchParams());
    expect(text(v)).toContain("Not complete yet");
    expect(text(v)).not.toContain("Not ready to apply");
    expect(text(v)).toContain("Plan digest 3fa9c1d2");
    expect(text(v)).not.toContain("compare them there");
  });
  test("the digest on the page is the one the server computed for this plan", async () => {
    const ctx = await approvedAll();
    expect(ctx.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(text(reviewView(ctx, new URLSearchParams()))).toContain(`Plan digest ${ctx.digest?.slice(7, 15)}`);
  });
  test("with no digest there is no digest sentence, and no instruction to compare one", async () => {
    const t = text(reviewView(await withDigest(null, true), new URLSearchParams()));
    expect(t).toContain("Review complete");
    expect(t).not.toContain("Plan digest");
    expect(t).not.toContain("compare");
    expect(t).not.toContain("Check that it matches");
  });
});

/** The fixture's schedule as a scheduler writes it when some epics stand for tasks that are not written yet (R5-D5): 210 of them, by part. */
const ESTIMATED_BY_PART: Readonly<Record<string, number>> = { W2: 21, W3: 51, W4: 45, W6: 93 };
const estimatedTotal = Object.values(ESTIMATED_BY_PART).reduce((n, x) => n + x, 0);
const withEstimates = (s: PlanScheduleT): PlanScheduleT => ({
  ...s,
  estimate: { epics: 30, tasks: estimatedTotal, note: "30 epics are counted from their estimate." },
  paces: s.paces.map((p) => ({
    ...p,
    doneByYearEnd: p.doneByYearEnd ? { ...p.doneByYearEnd, ofEstimated: estimatedTotal } : null,
    parts: Object.fromEntries(Object.entries(p.parts).map(([id, x]) => [id, ESTIMATED_BY_PART[id] ? { ...x, estimated: ESTIMATED_BY_PART[id] } : x])),
  })),
});

describe("round 5 J: counts and dates that include tasks not written yet say so (R5-06, R5-D5)", () => {
  test("the Overview says how many of each pace's tasks are estimated, labels the dates that depend on them, and says what is not written yet", async () => {
    const ctx = await ctxOf(withEstimates);
    const t = text(overviewView(ctx));
    expect(t.split(`${estimatedTotal} estimated`).length - 1).toBeGreaterThanOrEqual(2);
    for (const y of fig(ctx).year) {
      expect(y).toMatch(new RegExp(`tasks done by 31 December \\(${estimatedTotal} estimated\\)$`));
      expect(t).toContain(y);
    }
    expect(t).toContain(`${estimatedTotal} tasks in 30 epics are not written yet`);
    for (const f of fig(ctx).finish) expect(t).toContain(`${f} (estimated)`);
    // A part that holds some of them says how many, in its row.
    expect(t).toContain(`(${ESTIMATED_BY_PART["W6"]} estimated)`);
  });
  test("a part page and the Cut page carry the same words", async () => {
    const ctx = await ctxOf(withEstimates);
    const part = text(outcomeView(ctx, "W6") ?? (() => { throw new Error("no W6"); })());
    expect(part).toContain(`${ESTIMATED_BY_PART["W6"]} estimated`);
    expect(part).not.toContain(`${estimatedTotal} estimated`);
    const cut = text(cutView(ctx, new URLSearchParams()));
    expect(cut).toContain(`${estimatedTotal} estimated`);
    expect(cut).toContain(`${fig(ctx).part("W6").tasks + (ESTIMATED_BY_PART["W6"] ?? 0)} tasks in all`);
  });
  test("a plan with no estimated tasks says nothing about estimates, and its numbers are the same as before", async () => {
    const plain = await ctxOf();
    const t = text(overviewView(plain)) + text(cutView(plain, new URLSearchParams()));
    expect(t).not.toMatch(/estimated|not written yet/);
    expect(plain.facts?.estimated).toBe(0);
  });
});

describe("round 5 J: who reviews, from the issues themselves (R5-08)", () => {
  const routed = async (reviewers: Record<string, number> | undefined): Promise<Ctx> => {
    const ctx = await ctxOf();
    const { reviewers: _drop, ...health } = ctx.health;
    return { ...ctx, health: reviewers ? { ...health, reviewers } : health };
  };
  test("the Overview says how many reviews go to each model and which kinds of work get the stronger one", async () => {
    const t = text(overviewView(await routed({ sonnet: 10, opus: 3 })));
    expect(t).toContain("Reviews: Sonnet on 10 tasks, Opus on 3 tasks.");
    expect(t).toContain("Opus reviews security, credentials, data migration and irreversible infrastructure.");
  });
  test("a plan whose issues name one reviewer says only that, and one that names none says nothing", async () => {
    expect(text(overviewView(await routed({ sonnet: 1 })))).toContain("Reviews: Sonnet on 1 task.");
    expect(text(overviewView(await routed({ sonnet: 1 })))).not.toContain("Opus reviews");
    expect(text(overviewView(await routed(undefined)))).not.toContain("Reviews:");
  });
});

describe("round 5 J: a plan introduced in its Initiative's words (R5-39)", () => {
  test("with an intro that carries a problem, the headline is the intro and the problem is its sentences; without one the page is as before", async () => {
    const base = await taskrockCtx();
    const plain = text(overviewView(base));
    expect(plain).toContain("Ship ");
    const intro = { ...base.proposal.intro, paragraph: "Make a plan reviewable before anything is built.", problem: ["Plans are read in pieces.", "Nobody sees the whole."] };
    const ctx = { ...base, proposal: { ...base.proposal, intro } };
    const v = overviewView(ctx);
    expect(text(v)).toContain("Make a plan reviewable before anything is built.");
    expect(text(v)).not.toContain("Ship ");
    expect(text(v)).toContain("The problem today");
    expect(text(v)).toContain("Plans are read in pieces.");
    expect(v.body.value.match(/<li>Nobody sees the whole\.<\/li>/g)).toHaveLength(1);
  });
});
