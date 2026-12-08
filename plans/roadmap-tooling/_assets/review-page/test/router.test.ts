// Addresses, escaping, and keeping your place when the detail level changes.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { planHrefFor } from "../src/gantt";
import { html } from "../src/html";
import { buildModel } from "../src/model";
import { hrefs, parseHash } from "../src/router";
import { ContentFile, ProposalFile, ReviewFile } from "../src/schema";
import { titleHtml } from "../src/ui";
import { ROOT } from "./fixture";

describe("routes", () => {
  test("every href parses back to its route", () => {
    expect(parseHash(hrefs.overview({ tour: "3" }))).toMatchObject({ kind: "overview" });
    expect(parseHash(hrefs.outcome("W1"))).toEqual({ kind: "outcome", part: "W1" });
    expect(parseHash(hrefs.map({ level: 2, wave: "W1", epic: "01-atlas/A1" }))).toMatchObject({ kind: "map", at: { level: 2, wave: "W1", epic: "01-atlas/A1" } });
    const r = parseHash(hrefs.plan({ sel: "e:W1:01-atlas/A1", open: "s:W1,s:W2" }));
    expect(r.kind).toBe("plan");
    if (r.kind === "plan") expect([r.params.get("sel"), r.params.get("open")]).toEqual(["e:W1:01-atlas/A1", "s:W1,s:W2"]);
    expect(parseHash("#/ChainArgos/platform/issues/12")).toEqual({ kind: "issue", org: "ChainArgos", repo: "platform", number: 12 });
    expect(parseHash("#/%E0%A4%A")).toMatchObject({ kind: "notfound" });
  });
  test("html escapes every value and titleHtml every segment", () => {
    expect(html`<p title="${'"><img src=x onerror=alert(1)>'}">${"<b>"}</p>`.value).toBe('<p title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">&lt;b&gt;</p>');
    expect(titleHtml("a `<i>` <b>", ["b"]).value).toBe("a <code>&lt;i&gt;</code> &lt;<mark>b</mark>&gt;");
  });
});

const issues = ReviewFile.parse(await Bun.file(join(ROOT, "review.next.json")).json()).issues.map(({ sections: _s, ...r }) => ({ ...r, summary: "", stage2: false }));
const content = ContentFile.parse(await Bun.file(join(ROOT, "content/chainargos.json")).json());
const ctx = { model: buildModel(issues, content.projects), proposal: ProposalFile.parse(await Bun.file(join(ROOT, "proposal.json")).json()), content, dataset: { id: "chainargos", name: "ChainArgos" } };
describe("the mode switch keeps your place on the Plan", () => {
  const params = (href: string): URLSearchParams => {
    const r = parseHash(href);
    if (r.kind !== "plan") throw new Error(href);
    return r.params;
  };
  test("Advanced task to Simple: the area row that holds it, with Advanced-only parameters dropped", () => {
    const to = params(planHrefFor(ctx, params(hrefs.plan({ sel: "t:01-atlas/A1-1", open: "e:W1:01-atlas/A1", by: null })), "advanced", "simple"));
    expect(to.get("sel")).toBe("a:W1:Atlas");
    expect(to.get("open")).toBeNull();
    expect(to.get("by")).toBeNull();
  });
  test("Advanced task group to Simple, and a Simple part to Advanced", () => {
    expect(params(planHrefFor(ctx, params(hrefs.plan({ sel: "e:W1:09-chain-data/C0" })), "advanced", "simple")).get("sel")).toBe("a:W1:Chain data and prices");
    expect(params(planHrefFor(ctx, params(hrefs.plan({ sel: "s:W2" })), "simple", "advanced")).get("sel")).toBe("s:W2");
  });
  test("a Simple area to Advanced selects the task group of its first task", () => {
    const sel = params(planHrefFor(ctx, params(hrefs.plan({ sel: "a:W1:Atlas" })), "simple", "advanced")).get("sel") ?? "";
    expect(sel.startsWith("e:W1:01-atlas/")).toBe(true);
  });
});
