// Round 1 decisions in a browser (D7, D8, D12): the cut simulator, the export, the decision queue, what changed since you approved,
// the agent's reply, the apply progress and the plan-health strip.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite, type App } from "../journey";

const A = "01-alpha/A1-1";
const B = "01-alpha/A1-2";
const origin = (a: App): string => new URL(a.base).origin;
const put = (a: App, path: string, body: unknown): Promise<Response> => fetch(`${a.base}${path}`, { method: "PUT", headers: { "content-type": "application/json", origin: origin(a) }, body: JSON.stringify(body) });

journeys("the cut simulator, the export and the decision queue", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
    await app().reset();
  });

  test("untick a part: the address names it, both paces show only what changes against the headline, and what disappears is listed; tick it back to undo", async () => {
    const a = app();
    await a.go("#/cut", "simple");
    expect(await a.num(`document.querySelectorAll('input[data-act="c-toggle"]').length`)).toBe(7);
    expect(await a.num(`document.querySelectorAll('input[data-act="c-toggle"]:checked').length`)).toBe(7);
    expect(await a.num(`document.querySelectorAll(".cut-pace").length`)).toBe(2);
    await a.click(`input[data-key="cut:W6"]`);
    await a.waitFor(`location.hash === "#/cut?off=W6" && document.querySelectorAll('input[data-act="c-toggle"]:checked').length === 6`, "the part unticked");
    // What the cut changes is drawn in the same pass as the ticks: wait for that state, not for a number of milliseconds.
    await a.waitFor(`document.querySelectorAll(".cut-delta").length === 2`, "the changes at both paces");
    expect(await a.num(`document.querySelectorAll(".cut-delta").length`)).toBe(2);
    expect(await a.num(`document.querySelectorAll(".cut-all, .cut-cut").length`)).toBe(0);
    const text = await a.str(`document.querySelector("#cut-out").textContent.replace(/\\s+/g, " ")`);
    expect(text).toContain("If agents build at full speed");
    expect(text).toContain("At the accepted 0.5 day per task");
    // Without re-planning a cut that leaves the last task alone makes nothing sooner; it says so, and counts what is no longer built.
    expect(text).toContain("No sooner.");
    expect(text).toMatch(/117 tasks fewer to build/);
    expect(text).toMatch(/Of them 117 tasks are built by agents, 4 are yours, and 16 are left out/);
    // The headline is the plan's own, and no second baseline is printed.
    expect(text).toContain("655 of 704 tasks done by 31 December");
    expect(text).not.toMatch(/551|715/);
    expect(text).toContain("What disappears");
    expect(text).toMatch(/137 tasks in the parts you left out/);
    await a.click(`input[data-key="cut:W5"]`);
    await a.waitFor(`decodeURIComponent(location.hash) === "#/cut?off=W5,W6"`, "two parts out");
    await a.click(`input[data-key="cut:W5"]`);
    await a.click(`input[data-key="cut:W6"]`);
    await a.waitFor(`location.hash === "#/cut" && document.querySelectorAll('input[data-act="c-toggle"]:checked').length === 7`, "all back");
    expect(await a.str(`document.querySelector("#cut-out").textContent`)).toContain("Untick a part to see what goes with it");
  }, 60_000);

  test("the live region of the cut results is one element for the whole visit: a tick changes what it holds, it is never replaced (R4-32)", async () => {
    const a = app();
    await a.go("#/cut", "simple");
    await a.str(`window.__out = document.getElementById("cut-out"); "ok"`);
    await a.click(`input[data-key="cut:W6"]`);
    await a.waitFor(`location.hash === "#/cut?off=W6" && document.querySelectorAll(".cut-delta").length === 2`, "the cut drawn");
    expect(await a.bool(`window.__out.isConnected && document.getElementById("cut-out") === window.__out`)).toBe(true);
    expect(await a.str(`window.__out.textContent`)).toContain("What disappears");
    await a.click(`input[data-key="cut:W6"]`);
    await a.waitFor(`location.hash === "#/cut" && document.getElementById("cut-out").textContent.includes("Untick a part to see what goes with it")`, "all back");
    expect(await a.bool(`window.__out.isConnected && document.getElementById("cut-out") === window.__out`)).toBe(true);
    expect(await a.num(`document.querySelectorAll('input[data-act="c-toggle"]:checked').length`)).toBe(7);
  }, 60_000);

  test("a shared address opens with the parts already out, in either mode, and the page is reachable from the overview and the plan", async () => {
    const a = app();
    await a.go("#/cut?off=W5,W6", "advanced");
    expect(await a.num(`document.querySelectorAll('input[data-act="c-toggle"]:checked').length`)).toBe(5);
    expect(await a.num(`document.querySelectorAll(".cut-part .mp-wtag").length`)).toBe(7);
    await a.go("#/", "simple");
    await a.click(`[data-key="cut-open"]`);
    await a.waitFor(`location.hash === "#/cut"`, "from the overview");
    await a.go("#/plan", "simple");
    await a.click(`[data-key="cut-open"]`);
    await a.waitFor(`location.hash === "#/cut"`, "from the plan");
  });

  test("the decisions are on the Overview: every gate, the one that holds up the most first, each with the day it is needed, each opening its task; the Review page only links to them", async () => {
    const a = app();
    await a.go("#/review", "simple");
    expect(await a.num(`document.querySelectorAll(".rv-gate").length`)).toBe(0);
    await a.click(`[data-key="rv-gates"]`);
    await a.waitFor(`location.hash === "#/?at=asks"`, "the decisions");
    await a.go("#/", "simple");
    expect(await a.str(`document.querySelector("#st-asks .rv-gate-main").textContent`)).toMatch(/Needed by [A-Z][a-z]{2} \d+/);
    const counts = (await a.str(`[...document.querySelectorAll(".rv-gate-n strong")].map((e) => e.textContent.replace(/,/g, "")).join("|")`)).split("|").map(Number);
    expect(counts).toHaveLength(10);
    expect(counts).toEqual([...counts].sort((x, y) => y - x));
    expect(counts[0]).toBeGreaterThan(200);
    // A card opens the issue page, where the decision is written in full; the map is a second link, in Advanced.
    expect(await a.num(`document.querySelectorAll("#st-asks .rv-gate a[href^='#/map/']").length`)).toBe(0);
    await a.click(`#st-asks .rv-gate .row-link`);
    await a.waitFor(`location.hash.startsWith("#/issue/")`, "the gate's task");
    await a.waitFor(`!!document.querySelector(".issue-page")`, "its page");
    await a.go("#/", "advanced");
    expect(await a.num(`document.querySelectorAll("#st-asks .rv-gate a[href^='#/map/']").length`)).toBe(10);
  });

  test("export: the change requests as one text with their draft keys; it follows the marks and copies", async () => {
    const a = app();
    await a.serverMark(A, "change", "Split this task in two.");
    await a.serverMark(B, "question", "Why is this first?");
    await a.go("#/review", "simple");
    expect(await a.bool(`document.getElementById("rv-export-box").hidden`)).toBe(true);
    await a.click(`[data-act="r-export"]`);
    await a.waitFor(`!document.getElementById("rv-export-box").hidden`, "the text");
    const text = await a.str(`document.getElementById("rv-export-text").value`);
    expect(text).toContain("1 change request, 1 open question.");
    expect(text).toContain(`draft key ${A}`);
    expect(text).toContain("Split this task in two.");
    expect(text).toContain("## Questions to answer");
    expect(text).toContain("Why is this first?");
    expect(text).toMatch(/Answer under the key "01-alpha\/A1-2" with "to": \d+/);
    expect(text).toContain(".review/replies.json");
    await a.serverMark("01-alpha/A1-3", "change", "Rename it.");
    await a.go("#/review", "simple");
    await a.click(`[data-act="r-export"]`);
    expect(await a.str(`document.getElementById("rv-export-text").value`)).toContain("2 change requests, 1 open question.");
    await a.click(`[data-act="r-copy"]`);
    await a.waitFor(`document.getElementById("rv-export-status").textContent.length > 0`, "a copy answer");
  }, 60_000);

  test("the plan-health strip names only the checks to look at; the converter's counts are Advanced detail", async () => {
    const a = app();
    // Simple: a warning the owner can neither fix nor check is not shown.
    await a.go("#/review", "simple");
    expect(await a.num(`document.querySelectorAll(".hs").length`)).toBe(0);
    await a.go("#/", "simple");
    expect(await a.num(`document.querySelectorAll(".hs").length`)).toBe(0);
    await a.go("#/review", "advanced");
    const adv = await a.str(`document.querySelector(".hs").textContent.replace(/\\s+/g, " ")`);
    expect(adv).toContain("2 plan checks to look at");
    expect(adv).toContain("19 initiatives, 110 epics, 730 tasks");
    expect(adv).toContain("4 of 6 checks pass");
    expect(await a.str(`document.querySelector(".hs-checks").textContent`)).toContain("3 gates claim completion with no blocker");
  });

  test("with nothing applied there is no apply progress on the page, and an issue says it is not created yet", async () => {
    const a = app();
    await a.go("#/review", "simple");
    expect(await a.num(`document.querySelectorAll("#rv-apply").length`)).toBe(0);
    await a.go("#/issue/00-workspace-foundation/F0-1", "advanced");
    expect(await a.str(`document.querySelector("[data-github]").textContent`)).toContain("Not created yet");
  });

  test("Simple and Advanced say the same counts, names and verdict scope on the pages both show; Advanced only adds (D1)", async () => {
    const a = app();
    const read = `(() => { const t = (s) => [...document.querySelectorAll(s)].map((e) => e.textContent.replace(/\\s+/g, " ").replace(/\\bW\\d+\\s?/g, "").trim()).join("|"); return JSON.stringify({ header: t("#rv-count"), pill: t(".preview-pill"), names: t(".st-card-name, .rv-wave-text .row-link, .st-crumbs [aria-current]"), big: t(".rv-big"), scope: t('[data-act="r-approve-group"]'), gates: t(".rv-gate-n"), verdict: t(".st-verdict h2"), length: document.querySelector("#main").textContent.length }); })()`;
    for (const hash of ["#/", "#/review", "#/outcome/W1", "#/outcome/W2", "#/cut"]) {
      await a.go(hash, "simple");
      const simple = JSON.parse(await a.str(read)) as Record<string, string | number>;
      await a.go(hash, "advanced");
      const advanced = JSON.parse(await a.str(read)) as Record<string, string | number>;
      for (const k of ["header", "pill", "names", "big", "scope", "gates", "verdict"]) expect([hash, k, advanced[k]]).toEqual([hash, k, simple[k]]);
      expect([hash, Number(advanced["length"]) >= Number(simple["length"])]).toEqual([hash, true]);
    }
    await a.go("#/outcome/W1", "simple");
    const small = await a.num(`document.querySelector("#main").textContent.length`);
    await a.go("#/outcome/W1", "advanced");
    expect(await a.num(`document.querySelector("#main").textContent.length`)).toBeGreaterThan(small);
    // The words for a part are the same in both: nothing calls it a wave.
    for (const mode of ["simple", "advanced"] as const) {
      await a.go("#/", mode);
      expect([mode, /\bwaves?\b/i.test(await a.str(`document.querySelector("#main").textContent`))]).toEqual([mode, false]);
    }
  }, 60_000);

  test("the 'Proposal, not built' pill is on every page the prototype keeps, at 400 and 1280 px", async () => {
    const a = app();
    for (const w of [400, 1280]) {
      await a.width(w, "light", 800);
      for (const [hash, mode] of [["#/", "simple"], ["#/plan", "simple"], ["#/review", "simple"], ["#/cut", "simple"], ["#/outcome/W1", "advanced"], ["#/map/W1", "advanced"], ["#/milestones", "advanced"], ["#/issue/00-workspace-foundation/F0-1", "advanced"]] as const) {
        await a.go(hash, mode);
        expect([w, hash, await a.bool(`(() => { const p = document.querySelector(".preview-pill"); return !!p && p.offsetParent !== null && p.getBoundingClientRect().width > 0 && /^Proposal/.test(p.innerText.trim()); })()`)]).toEqual([w, hash, true]);
      }
    }
    await a.width(1280, "light", 800);
    expect(await a.str(`(() => { document.documentElement.dataset.mode = "advanced"; return document.querySelector(".preview-pill").innerText.trim(); })()`)).toBe("Proposal, not built");
  }, 90_000);
});

journeys("what changed since you approved, and the agent's reply", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
    await app().reset();
  });

  test("an out-of-date approval shows the lines that changed, on the review page and, opened already, on the issue page; Still true clears it", async () => {
    const a = app();
    await a.serverMark(A, "approved", "");
    await a.edit("review.next.json", (text) => {
      const plan: { issues: { type: string; title: string; plan: string; key: string; sections: { heading: string; body: string }[] }[] } = JSON.parse(text);
      const task = plan.issues.find((i) => `${i.plan}/${i.key}` === A);
      if (!task) throw new Error("no task");
      task.title += " (edited)";
      const outcome = task.sections.find((s) => s.heading === "Outcome");
      if (outcome) outcome.body += "\nA sentence added after you approved.";
      return JSON.stringify(plan);
    });
    await a.go("#/review", "simple");
    expect(await a.str(`document.querySelector("#rv-stale").textContent`)).toBe("1 out of date");
    expect(await a.bool(`!!document.querySelector('.chg[data-changes-for="${A}"] [data-act="r-changes"]')`)).toBe(true);
    expect(await a.bool(`document.querySelector(".chg-body").hidden`)).toBe(true);
    // Above the parts, the row already says what changed: the changed line as it reads now, with the new words marked.
    await a.waitFor(`document.querySelector('[data-first-change="${A}"]')?.textContent.includes("(edited)")`, "the changed line in the row");
    expect(await a.str(`document.querySelector('[data-first-change="${A}"] mark.chg-w').textContent`)).toBe("(edited)");
    expect(await a.bool(`!!(document.querySelector("#stale-h").compareDocumentPosition(document.querySelector("#by-h")) & Node.DOCUMENT_POSITION_FOLLOWING)`)).toBe(true);
    expect(await a.str(`document.querySelector("#stale-h").textContent.trim()`)).toBe("Needs another look (1)");
    await a.click(`.chg [data-act="r-changes"]`);
    await a.waitFor(`!document.querySelector(".chg-body").hidden && !!document.querySelector(".chg-lines")`, "the diff");
    expect(await a.str(`[...document.querySelectorAll(".chg-add .chg-text")].map((e) => e.textContent).join("|")`)).toContain("A sentence added after you approved.");
    expect(await a.str(`[...document.querySelectorAll(".chg-add .chg-text")].map((e) => e.textContent).join("|")`)).toContain("(edited)");
    expect(await a.str(`[...document.querySelectorAll(".chg-del .chg-text")].map((e) => e.textContent).join("|")`)).not.toContain("(edited)");
    expect(await a.str(`document.querySelector(".chg-sum").textContent`)).toMatch(/1 line removed, 2 lines added/);
    expect(await a.str(`document.querySelector(".chg-body").getAttribute("aria-label")`)).toBe("What changed since you approved");
    await a.go(`#/issue/${A}`, "advanced");
    await a.waitFor(`!!document.querySelector(".chg-lines")`, "the diff opens by itself");
    expect(await a.str(`document.querySelector(".chg-body").textContent`)).toContain("A sentence added after you approved.");
    // What changed is above the issue's text, not under it, and one button gives the approval again on the text as it is now.
    expect(await a.bool(`!!(document.querySelector("#issue-changes .chg") && document.querySelector("#issue-changes").compareDocumentPosition(document.querySelector("[data-text-for]")) & Node.DOCUMENT_POSITION_FOLLOWING)`)).toBe(true);
    expect(await a.num(`document.querySelectorAll('[data-act="r-confirm"]').length`)).toBe(0);
    expect(await a.str(`document.querySelector('.verdicts [data-status="approved"]').textContent`)).toContain("Approve this version");
    await a.click(`.verdicts [data-status="approved"]`);
    await a.waitFor(`!document.querySelector(".chg")`, "the diff gone once the approval is given again");
  }, 60_000);

  test("a mark from before the text was kept says so and still shows the issue as it is now", async () => {
    const a = app();
    await Bun.write(a.store(), JSON.stringify({ version: 2, marks: { [B]: { status: "approved", comment: "", updatedAt: 5, contentHash: "sha256:old" } }, asks: {} }));
    await a.go("#/review", "simple");
    await a.click(`.chg [data-act="r-changes"]`);
    await a.waitFor(`!!document.querySelector(".chg-body:not([hidden]) .chg-pre")`, "the current text");
    expect(await a.str(`document.querySelector(".chg-body").textContent`)).toContain("did not keep the text you read");
  });

  test("an agent's reply, written to .review/replies.json, shows under the question on the review page and the issue page, and is marked as an earlier wording when the question changes", async () => {
    const a = app();
    await a.serverMark(B, "question", "Why is this first?");
    const ask = (await put(a, "api/asks/wave%2FW1", { status: "question", comment: "Why is Alpha first?", base: null }));
    expect(ask.status).toBe(200);
    const asked = (await ask.json()) as { updatedAt: number };
    const marked = (await a.marks())[B] as unknown as { updatedAt: number };
    const write = (replies: Record<string, unknown>): Promise<number> => Bun.write(`${a.dir}/.review/replies.json`, JSON.stringify({ schema: 1, replies }));
    await write({ [B]: { to: marked.updatedAt, text: "Because **the gate** blocks it.", by: "tailrocks-architect" }, "wave/W1": { to: asked.updatedAt, text: "It **unblocks** everything else.", by: "tailrocks-architect" } });
    await a.go("#/review", "simple");
    expect(await a.num(`document.querySelectorAll("[data-reply]").length`)).toBe(2);
    expect(await a.str(`document.querySelector('#rv-attention [data-reply]').textContent`)).toContain("tailrocks-architect");
    await a.go("#/outcome/W1", "simple");
    expect(await a.str(`document.querySelector(".rv-ask-words + [data-reply], [data-reply]").textContent`)).toContain("unblocks");
    await a.go("#/review", "simple");
    expect(await a.str(`document.querySelector("[data-reply]").textContent.replace(/\\s+/g, " ")`)).toContain("Agent reply");
    expect(await a.bool(`!!document.querySelector("[data-reply] strong")`)).toBe(true);
    await a.go(`#/issue/${B}`, "advanced");
    expect(await a.str(`document.querySelector("#review-timeline [data-reply]").textContent`)).toContain("Because the gate blocks it.");
    await a.serverMark(B, "question", "Why is this first, and why not later?");
    await a.go(`#/issue/${B}`, "advanced");
    expect(await a.str(`document.querySelector("[data-reply] .comment-head").textContent`)).toContain("earlier wording");
  }, 60_000);
});

journeys("apply progress, the key-to-issue map and the check results", () => {
  const app = suite({
    files: {
      "applied.json": JSON.stringify({
        schema: 1, plan: "demo", digest: "@DIGEST@", state: "rate_limit", total: 859, done: 2, created: 1, existing: 1, failed: 2,
        failures: [{ key: "00-workspace-foundation/F0-3", message: "GitHub answered 422", at: "2026-12-20T09:59:00Z" }, { key: "00-workspace-foundation/F0-4", message: "GitHub answered 422", at: "2026-12-20T09:59:01Z" }],
        startedAt: "2026-12-20T09:00:00Z", updatedAt: "2026-12-20T10:00:00Z", finishedAt: "2026-12-20T10:00:00Z", resumeAt: "2026-12-20T11:00:00Z",
        keyToIssue: { "00-workspace-foundation/F0-1": { repo: "demo/platform", number: 12, url: "https://github.com/demo/platform/issues/12", outcome: "created", at: "2026-12-20T09:10:00Z" }, "00-workspace-foundation/F0-2": { repo: "demo/platform", number: 13, url: "https://example.com/not-github/13", outcome: "existing", at: "2026-12-20T09:11:00Z" } },
      }),
      "check.json": JSON.stringify({ schema: 1, ok: false, complete: true, plan: { digest: "@DIGEST@" }, findings: [{ severity: "error", rule: "blocker-cycle", message: "A cycle" }, { severity: "warning", rule: "title-length", message: "long" }] }),
    },
  });
  beforeEach(async () => {
    await app().width(1280, "light", 900);
  });

  test("the review page shows the progress and the map; an issue shows the number it became", async () => {
    const a = app();
    await a.go("#/review", "simple");
    const t = await a.str(`document.querySelector("#rv-apply").textContent.replace(/\\s+/g, " ")`);
    expect(t).toContain("2 of 859 issues exist on GitHub");
    expect(t).toContain("2 failures");
    expect(t).toContain("Paused: waiting for the GitHub rate limit; try again after 2026-12-20 11:00 UTC");
    await a.click(`#rv-apply summary`);
    expect(await a.str(`document.querySelector(".rv-map").textContent.replace(/\\s+/g, " ")`)).toContain("demo/platform#12");
    expect(await a.str(`document.querySelector('.rv-map a').getAttribute("href")`)).toBe("https://github.com/demo/platform/issues/12");
    await a.go("#/issue/00-workspace-foundation/F0-1", "advanced");
    expect(await a.str(`document.querySelector("[data-github]").textContent`)).toContain("#12");
    // The link is built from the repository and the number; the result file's own url is never followed.
    await a.go("#/issue/00-workspace-foundation/F0-2", "advanced");
    expect(await a.str(`document.querySelector("[data-github] a").getAttribute("href")`)).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/13$/);
  });

  test("a check result with an error fails the strip, with the rules that fire most", async () => {
    const a = app();
    // Simple: one sentence in the readiness card, no box of checks.
    await a.go("#/review", "simple");
    expect(await a.num(`document.querySelectorAll(".hs").length`)).toBe(0);
    expect(await a.str(`document.querySelector(".rv-ready").textContent.replace(/\\s+/g, " ")`)).toContain("1 plan check fails: ask the plan's author");
    expect(await a.str(`document.querySelector(".rv-ready h2").textContent`)).toBe("Not complete yet");
    await a.go("#/review", "advanced");
    await a.click(`.hs summary`);
    const t = await a.str(`document.querySelector(".hs").textContent.replace(/\\s+/g, " ")`);
    expect(t).toContain("taskrock check");
    expect(t).toContain("1 errors, 1 warnings");
    expect(t).toContain("blocker-cycle");
    expect(await a.bool(`!!document.querySelector(".hs-checks .hs-fail")`)).toBe(true);
  });
});

journeys("the apply result is its own resource", () => {
  const file = (done: number): string => JSON.stringify({
    schema: 1, plan: "demo", digest: "@DIGEST@", state: "running", total: 859, done, created: done, existing: 0, failed: 0, failures: [],
    startedAt: "2026-12-20T09:00:00Z", updatedAt: new Date().toISOString().slice(0, 19) + "Z", finishedAt: null, resumeAt: null,
    keyToIssue: Object.fromEntries(Array.from({ length: done }, (_, n) => [`00-workspace-foundation/F0-${n + 1}`, { repo: "demo/platform", number: n + 1, outcome: "created", at: "2026-12-20T09:10:00Z" }])),
  });
  const app = suite({ files: { "applied.json": file(1) } });
  beforeEach(async () => {
    await app().width(1280, "light", 900);
  });

  test("applied progress does not reload the page: ten writes in ten seconds leave the page, its marker and an unsent verdict alone, and the numbers move", async () => {
    const a = app();
    await a.go("#/review", "simple");
    await a.waitFor(`!!document.querySelector("#rv-apply")`, "the progress block");
    await a.str(`window.__marker = "still here"; "ok"`);
    expect(await a.str(`document.querySelector("#rv-apply").textContent.replace(/\\s+/g, " ")`)).toContain("1 of 859 issues exist on GitHub");
    const planTag = await a.str(`fetch("/data/plan.json", { method: "HEAD" }).then((r) => r.headers.get("etag"))`);
    for (let n = 2; n <= 11; n++) {
      await Bun.write(`${a.dir}/plans/applied.json`, file(n).replace("@DIGEST@", a.digest));
      await Bun.sleep(1000);
    }
    await a.waitFor(`document.querySelector("#rv-apply").textContent.includes("11 of 859 issues exist on GitHub")`, "the new count");
    expect(await a.str(`window.__marker`)).toBe("still here");
    expect(await a.str(`fetch("/data/plan.json", { method: "HEAD" }).then((r) => r.headers.get("etag"))`)).toBe(planTag);
  }, 60_000);

  test("a result for another plan shows no progress, only that it is for another version", async () => {
    const a = app();
    await Bun.write(`${a.dir}/plans/applied.json`, file(3).replace('"plan":"demo"', '"plan":"another-plan"').replace("@DIGEST@", a.digest));
    await a.go("#/review", "simple");
    await a.waitFor(`document.querySelector("#rv-apply")?.textContent.includes("another version of the plan")`, "the notice");
    expect(await a.str(`document.querySelector("#rv-apply").textContent`)).not.toContain("of 859 issues exist");
  });
});
