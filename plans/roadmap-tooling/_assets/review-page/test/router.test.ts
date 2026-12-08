// Addresses, escaping, and keeping your place when the detail level changes.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { planHrefFor } from "../src/gantt";
import { html } from "../src/html";
import { buildModel } from "../src/model";
import { hrefs, parseHash } from "../src/router";
import { ContentFile, ProposalFile, ReviewFile } from "../src/schema";
import { titleHtml } from "../src/ui";
import { DATA } from "./fixture";

describe("routes", () => {
  test("every href parses back to its route", () => {
    expect(parseHash(hrefs.overview({ tour: "3" }))).toMatchObject({ kind: "overview" });
    expect(parseHash(hrefs.outcome("W1"))).toEqual({ kind: "outcome", part: "W1" });
    expect(parseHash(hrefs.map({ level: 2, wave: "W1", epic: "01-alpha/A1" }))).toMatchObject({ kind: "map", at: { level: 2, wave: "W1", epic: "01-alpha/A1" } });
    const r = parseHash(hrefs.plan({ sel: "e:W1:01-alpha/A1", open: "s:W1,s:W2" }));
    expect(r.kind).toBe("plan");
    if (r.kind === "plan") expect([r.params.get("sel"), r.params.get("open")]).toEqual(["e:W1:01-alpha/A1", "s:W1,s:W2"]);
    expect(parseHash("#/issue/01-alpha/A1-1")).toEqual({ kind: "issue", plan: "01-alpha", key: "A1-1", params: new URLSearchParams() });
    // The position-numbered address is gone: it is an ordinary repository path that holds no issue.
    expect(parseHash("#/demo/platform/issues/12")).toMatchObject({ kind: "notfound" });
    expect(parseHash("#/issue/01-alpha")).toMatchObject({ kind: "notfound" });
    expect(parseHash("#/issue/01-alpha/A1-1/extra")).toMatchObject({ kind: "notfound" });
    expect(parseHash("#/issue")).toMatchObject({ kind: "notfound" });
    expect(parseHash("#/%E0%A4%A")).toMatchObject({ kind: "notfound" });
  });
  test("an issue address round-trips by its draft key", () => {
    const i = { plan: "roadmap-tooling", key: "E-REL53" };
    expect(hrefs.issue(i)).toBe("#/issue/roadmap-tooling/E-REL53");
    expect(parseHash(hrefs.issue(i))).toEqual({ kind: "issue", ...i, params: new URLSearchParams() });
    expect(parseHash(hrefs.issue({ plan: "a b", key: "c/d" }))).toEqual({ kind: "issue", plan: "a b", key: "c/d", params: new URLSearchParams() });
  });
  test("an issue address carries the list it was opened from", () => {
    const i = { plan: "01-alpha", key: "A1-1" };
    const href = hrefs.issue(i, { in: "g:group/W1/01-alpha/A1" });
    expect(href).toBe("#/issue/01-alpha/A1-1?in=g%3Agroup%2FW1%2F01-alpha%2FA1");
    const r = parseHash(href);
    expect(r.kind === "issue" ? r.params.get("in") : null).toBe("g:group/W1/01-alpha/A1");
    expect(hrefs.issue(i, { in: null })).toBe("#/issue/01-alpha/A1-1");
  });
  test("the GitHub imitation is frozen (D7): no organisation, project, search or repository pages, only the issue by draft key and the milestones", () => {
    for (const gone of ["#/demo", "#/orgs/demo/projects", "#/orgs/demo/projects/1", "#/search?q=F0-4", "#/demo/platform/issues", "#/demo/platform/milestone/1", "#/demo/platform/milestones"]) {
      expect([gone, parseHash(gone).kind]).toEqual([gone, "notfound"]);
    }
    expect(Object.keys(hrefs).sort()).toEqual(["cut", "issue", "map", "maps", "milestone", "milestones", "outcome", "overview", "plan", "review"]);
    expect(parseHash("#/milestones")).toEqual({ kind: "milestones" });
    const m = { number: 3, repo: { org: "demo", name: "platform" } };
    expect(hrefs.milestone(m)).toBe("#/milestones/demo/platform/3");
    expect(parseHash(hrefs.milestone(m, { page: "2" }))).toMatchObject({ kind: "milestone", org: "demo", repo: "platform", number: 3 });
    expect(parseHash("#/milestones/demo/platform/x")).toMatchObject({ kind: "notfound" });
  });
  test("the written proposal is gone (D8): its addresses lead to the overview; the map has its own page that lists the parts (R5-28)", () => {
    for (const old of ["#/proposal", "#/proposal?at=step-1", "#/home", "#/browse"]) expect([old, parseHash(old).kind]).toEqual([old, "overview"]);
    expect(parseHash("#/map")).toEqual({ kind: "maps" });
    expect(hrefs.maps).toBe("#/map");
    expect(parseHash("#/map/W1")).toMatchObject({ kind: "map", at: { level: 1, wave: "W1" } });
    expect(hrefs.map({ level: 1, wave: "W1" })).toBe("#/map/W1");
  });
  test("the cut simulator keeps the parts that are left out in the address", () => {
    expect(parseHash(hrefs.cut({ off: "W3,W5" }))).toMatchObject({ kind: "cut" });
    const r = parseHash("#/cut?off=W3,W5");
    if (r.kind !== "cut") throw new Error("not cut");
    expect(r.params.get("off")).toBe("W3,W5");
    expect(hrefs.cut()).toBe("#/cut");
  });
  test("html escapes every value and titleHtml every segment", () => {
    expect(html`<p title="${'"><img src=x onerror=alert(1)>'}">${"<b>"}</p>`.value).toBe('<p title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">&lt;b&gt;</p>');
    expect(titleHtml("a `<i>` <b>", ["b"]).value).toBe("a <code>&lt;i&gt;</code> &lt;<mark>b</mark>&gt;");
  });
});

const issues = ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json()).issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "" }));
const content = ContentFile.parse(await Bun.file(join(DATA, "content/demo.json")).json());
const ctx = { model: buildModel(issues), proposal: ProposalFile.parse(await Bun.file(join(DATA, "proposal.json")).json()), content, dataset: { id: "demo", name: "demo" } };
describe("the mode switch keeps your place on the Plan", () => {
  const params = (href: string): URLSearchParams => {
    const r = parseHash(href);
    if (r.kind !== "plan") throw new Error(href);
    return r.params;
  };
  test("Advanced task to Simple: the area row that holds it, with Advanced-only parameters dropped", () => {
    const to = params(planHrefFor(ctx, params(hrefs.plan({ sel: "t:01-alpha/A1-1", open: "e:W1:01-alpha/A1", by: null })), "advanced", "simple"));
    expect(to.get("sel")).toBe("a:W1:Alpha");
    expect(to.get("open")).toBeNull();
    expect(to.get("by")).toBeNull();
  });
  test("Advanced task group to Simple, and a Simple part to Advanced", () => {
    expect(params(planHrefFor(ctx, params(hrefs.plan({ sel: "e:W1:09-chain-data/C0" })), "advanced", "simple")).get("sel")).toBe("a:W1:Chain data and prices");
    expect(params(planHrefFor(ctx, params(hrefs.plan({ sel: "s:W2" })), "simple", "advanced")).get("sel")).toBe("s:W2");
  });
  test("a Simple area to Advanced selects the task group of its first task", () => {
    const sel = params(planHrefFor(ctx, params(hrefs.plan({ sel: "a:W1:Alpha" })), "simple", "advanced")).get("sel") ?? "";
    expect(sel.startsWith("e:W1:01-alpha/")).toBe(true);
  });
});
