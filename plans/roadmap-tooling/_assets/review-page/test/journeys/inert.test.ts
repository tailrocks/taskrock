// Text that came from the plan or from an agent never acts: a button that ends up inside it (injected markup, a hostile plan) does nothing,
// while a plain link in it still navigates. The proof is the review store file, which stays as it was.
import { beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { journeys, suite } from "../journey";

const ISSUE = "00-workspace-foundation/F0-1";
const ID = ISSUE;

/** Put `markup` at the end of the first element that matches `host`, click the first element of the markup that matches `target`. */
const inject = (host: string, markup: string): string => `(() => { const h = document.querySelector(${JSON.stringify(host)}); h.insertAdjacentHTML("beforeend", ${JSON.stringify(markup)}); return !!h; })()`;
const verdict = (extra = ""): string => `<button type="button" id="evil" ${extra} data-act="r-verdict" data-id="${ID}" data-status="approved" data-what="x">x</button>`;

journeys("inert text", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
    await app().reset();
  });

  test("a data-act control inside plan text, an agent reply or the raw-text box does nothing; the store is byte-identical", async () => {
    const a = app();
    await a.go(`#/issue/${ISSUE}`, "advanced");
    const before = (): string => {
      try {
        return readFileSync(a.store(), "utf8");
      } catch {
        return "";
      }
    };
    const start = before();
    const zones: [string, string][] = [
      ["plan text", inject(".markdown[data-text-for]", verdict())],
      ["agent reply", inject("main", `<div data-reply>${verdict()}</div>`)],
      ["raw text", inject("main", `<pre class="hidden-raw">${verdict()}</pre>`)],
    ];
    for (const [name, put] of zones) {
      await a.browser.evaluate(`document.getElementById("evil")?.remove()`);
      expect([name, await a.bool(put)]).toEqual([name, true]);
      await a.click("#evil");
      await Bun.sleep(500);
      expect([name, before()]).toEqual([name, start]);
      expect([name, Object.keys(await a.marks()).length]).toEqual([name, 0]);
    }
    // The same control outside every zone is a real control: the test can tell "ignored" from "never clicked".
    await a.browser.evaluate(`document.getElementById("evil")?.remove()`);
    await a.bool(inject("main", verdict()));
    await a.click("#evil");
    await a.until(async () => Object.keys(await a.marks()).length === 1, "the control outside a zone to act");
  }, 60_000);

  test("a plain link inside plan text still navigates", async () => {
    const a = app();
    await a.go(`#/issue/${ISSUE}`, "advanced");
    await a.bool(inject(".markdown[data-text-for]", `<a id="plain" href="#/review">go</a>`));
    await a.click("#plain");
    await a.waitFor(`location.hash.startsWith("#/review")`, "the link to navigate");
  }, 60_000);
});
