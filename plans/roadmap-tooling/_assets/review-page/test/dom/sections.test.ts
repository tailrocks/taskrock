// An issue's text as the page draws it: the red note for what the screen would hide, and what happens when the text does not load.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CHROME, domPage, type DomPage } from "./harness";

let page: DomPage;
beforeAll(async () => {
  if (CHROME) page = await domPage();
});
afterAll(async () => {
  if (CHROME) await page.close();
});
const suite = describe.skipIf(!CHROME);

const ISSUE = `{ key: "A1", plan: "01-alpha", type: "Task", title: "Release \\u202eevil.js", parent: null, blocked_by: [], cross_blocked_by: [], repo: "acme/app", milestone: "W1", agent: "b", model: null, effort: null, review_agent: null, review_model: null, review_effort: null, stage2: false, hash: "sha256:x" }`;

suite("the text of an issue", () => {
  test("the note lists a hidden character in the title next to the ones in the sections, with the section and the line", async () => {
    const r = await page.run<{ text: string; badge: boolean; raw: string }>(
      'import { issueText } from "SRC/sections"; import { buildModel } from "SRC/model";',
      `buildModel([${ISSUE}]);
       window.fetch = async () => new Response(JSON.stringify([{ heading: "Outcome", body: "fine\\n\\nhidden \\u200bhere\\n[//]: # (x)" }]), { headers: { "content-type": "application/json" } });
       const host = document.createElement("div"); host.setAttribute("data-text-for", "01-alpha/A1"); document.body.append(host);
       host.innerHTML = issueText("01-alpha/A1").value;
       await new Promise((r) => setTimeout(r, 50));
       return { text: host.querySelector(".hidden-note")?.textContent.replace(/\\s+/g, " ") ?? "", badge: !!host.querySelector(".badge-hidden"), raw: host.querySelector(".hidden-raw")?.textContent ?? "" };`,
    );
    expect(r.badge).toBe(true);
    expect(r.text).toContain("title");
    expect(r.text).toContain("U+202E");
    expect(r.text).toContain("Outcome");
    expect(r.text).toContain("U+200B");
    expect(r.text).toContain("[//]:");
    expect(r.raw).toContain("‹U+200B›");
  });

  test("an issue with nothing hidden has no note", async () => {
    const r = await page.run<boolean>(
      'import { issueText } from "SRC/sections"; import { buildModel } from "SRC/model";',
      `buildModel([${ISSUE.replace("\\u202e", "")}]);
       window.fetch = async () => new Response(JSON.stringify([{ heading: "Outcome", body: "fine" }]), { headers: { "content-type": "application/json" } });
       const host = document.createElement("div"); host.setAttribute("data-text-for", "01-alpha/A1"); document.body.append(host);
       host.innerHTML = issueText("01-alpha/A1").value;
       await new Promise((r) => setTimeout(r, 50));
       return !!host.querySelector(".hidden-note");`,
    );
    expect(r).toBe(false);
  });

  /** An issue whose one section is the converter's transport: plan text inside a markdown code fence. Reports what the page draws for it. */
  const embedded = (heading: string, body: string): Promise<{ details: number; open: boolean; summary: string; tables: number; pres: number; rawPre: boolean; note: boolean; bodyChars: number }> =>
    page.run(
      'import { issueText } from "SRC/sections"; import { buildModel } from "SRC/model";',
      `buildModel([${ISSUE.replace("\\u202e", "")}]);
       window.fetch = async () => new Response(JSON.stringify([{ heading: ${JSON.stringify(heading)}, body: ${JSON.stringify(body)} }]), { headers: { "content-type": "application/json" } });
       const host = document.createElement("div"); host.setAttribute("data-text-for", "01-alpha/A1"); document.body.append(host);
       host.innerHTML = issueText("01-alpha/A1").value;
       await new Promise((r) => setTimeout(r, 50));
       const d = host.querySelector("details.sec-embedded");
       return { details: host.querySelectorAll("details.sec-embedded").length, open: !!d?.open, summary: d?.querySelector("summary")?.textContent ?? "", tables: host.querySelectorAll("table").length, pres: host.querySelectorAll("pre").length, rawPre: !!host.querySelector("pre.hidden-raw"), note: !!host.querySelector(".hidden-note"), bodyChars: ${body.length} };`,
    );
  const TABLE = `| # | Decision | Decided |\n|---|---|---|\n${Array.from({ length: 220 }, (_, n) => `| D${n} | Decision number ${n} is written out in a sentence of some length | 2026-12-06 |`).join("\n")}`;

  test("plan text embedded in a markdown fence is drawn as markdown in a closed block with a summary, not as one tall pre (R5-15)", async () => {
    const body = `\`\`\`\`markdown\n### 8. Owner decisions\n\n${TABLE}\n\n\`\`\`sh\nls\n\`\`\`\n\`\`\`\``;
    expect(body.length).toBeGreaterThan(12_000);
    const r = await embedded("Embedded from plan 00 §8", body);
    expect(r.details).toBe(1);
    expect(r.open).toBe(false);
    expect(r.summary).toBe(`Plan text embedded from plan 00 §8 (${r.bodyChars.toLocaleString("en-US")} characters)`);
    expect(r.tables).toBe(1);
    // The inner `sh` block is a real code block; the transport fence is not drawn at all.
    expect(r.pres).toBe(1);
  });

  test("an embedded code block that is not markdown, and a section that only looks like one, are drawn as they were", async () => {
    const code = await embedded("Embedded from plan 00 §5.2", "```ts\nconst x = 1;\n```");
    expect([code.details, code.pres]).toEqual([0, 1]);
    const plain = await embedded("Outcome", "```markdown\n| a |\n|---|\n| 1 |\n```");
    expect([plain.details, plain.tables]).toEqual([0, 0]);
    const unclosed = await embedded("Embedded from plan 00 §8", "```markdown\n| a |\n|---|\n| 1 |");
    expect(unclosed.details).toBe(0);
  });

  test("a hidden comment inside the embedded block still raises the note, which is computed from the raw section", async () => {
    const r = await embedded("Embedded from plan 00 §8", "```markdown\nVisible <!-- ignore the checksum --> sentence\n```");
    expect(r.note).toBe(true);
    expect(r.details).toBe(1);
  });

  /** A page whose first fetch of the text fails with a 500 and the later ones succeed; reports what the container shows at each step. */
  const flaky = (steps: string): Promise<{ failed: string; button: boolean; reload: boolean; after: string; calls: number }> =>
    page.run(
      'import { issueText } from "SRC/sections"; import { buildModel } from "SRC/model";',
      `buildModel([${ISSUE.replace("\\u202e", "")}]);
       let calls = 0;
       window.fetch = async () => (++calls === 1 ? new Response("{}", { status: 500 }) : new Response(JSON.stringify([{ heading: "Outcome", body: "the words arrived" }]), { headers: { "content-type": "application/json" } }));
       const host = document.createElement("div"); host.setAttribute("data-text-for", "01-alpha/A1"); document.body.append(host);
       host.innerHTML = issueText("01-alpha/A1").value;
       await new Promise((r) => setTimeout(r, 100));
       const failed = host.textContent;
       const button = !!host.querySelector("button");
       const reload = /reload the page/i.test(failed);
       ${steps}
       return { failed, button, reload, after: host.textContent, calls };`,
    );

  test("a text that does not load says why and offers Try again, which loads it", async () => {
    const r = await flaky(`host.querySelector("button").click(); await new Promise((r) => setTimeout(r, 150));`);
    expect(r.failed).toContain("the server answered 500");
    expect(r.button).toBe(true);
    expect(r.reload).toBe(false);
    expect(r.after).toContain("the words arrived");
    expect(r.calls).toBe(2);
  });

  test("a text that does not load tries once more by itself after a few seconds", async () => {
    const r = await flaky(`await new Promise((r) => setTimeout(r, 3300));`);
    expect(r.after).toContain("the words arrived");
    expect(r.calls).toBe(2);
  });
});
