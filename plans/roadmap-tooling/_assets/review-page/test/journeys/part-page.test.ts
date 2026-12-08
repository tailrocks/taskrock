// A part page names what its Approve button approves and lists it (round 4, R4-08): the owner is never asked for a verdict on issues he is not shown.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite } from "../journey";

const BUTTON = `document.querySelector('.st-verdict [data-act="r-approve-group"]').textContent.trim()`;

journeys("the part page lists what Approve approves", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
  });

  test("Simple #/outcome/W0: one row for each issue the button names, the owner tasks first, each row a link to its issue page", async () => {
    const a = app();
    await a.go("#/outcome/W0", "simple");
    const n = Number((await a.str(BUTTON)).split(":")[1]?.replace(/[^0-9]/g, ""));
    expect(n).toBe(13);
    expect(await a.num(`document.querySelectorAll("#st-covers [data-row]").length`)).toBe(n);
    expect(await a.num(`document.querySelectorAll('#st-covers [data-row="owner"]').length`)).toBe(2);
    expect(await a.num(`[...document.querySelectorAll("#st-covers [data-row] a")].filter((e) => !e.getAttribute("href").startsWith("#/issue/")).length`)).toBe(0);
    expect(await a.str(`document.querySelector("#main").textContent`)).not.toContain("listed below");
    // The first owner task opens its own page.
    await a.click(`#st-covers [data-row="owner"] a`);
    await a.waitFor(`location.hash.startsWith("#/issue/")`, "the issue page");
  });

  test("a long part: each task group shows its first two titles closed, Expand all opens every group, Collapse all closes them, and the verdict is there again after the list (R5-16)", async () => {
    const a = app();
    await a.go("#/outcome/W1", "simple");
    const groups = `document.querySelectorAll("#st-covers details.st-fold")`;
    const n = await a.num(`${groups}.length`);
    expect(n).toBeGreaterThan(3);
    // Closed to begin with (more than 40 rows), and every summary says what is inside: the titles of its first two issues, not only a count.
    expect(await a.num(`[...${groups}].filter((d) => d.open).length`)).toBe(0);
    expect(await a.num(`[...${groups}].filter((d) => d.querySelectorAll("summary .st-peek").length === 1 && d.querySelector("summary .st-peek").textContent.trim().length > 10).length`)).toBe(n);
    const peek = await a.str(`${groups}[0].querySelector("summary .st-peek").textContent`);
    const rows = JSON.parse(await a.str(`JSON.stringify([...${groups}[0].querySelectorAll("[data-row] a")].map((e) => e.textContent.trim()))`));
    expect(rows.length).toBeGreaterThan(1);
    expect(peek).toContain(rows[0].slice(0, 20));
    expect(peek).toContain(rows[1].slice(0, 20));
    // Groups sit under the heading of their area.
    expect(await a.num(`document.querySelectorAll("#st-covers h3.st-area").length`)).toBeGreaterThan(0);
    expect(await a.num(`[...document.querySelectorAll("#st-covers h3.st-area")].filter((h) => h.nextElementSibling?.matches("details.st-fold")).length`)).toBe(await a.num(`document.querySelectorAll("#st-covers h3.st-area").length`));
    await a.click(`#st-covers [data-act="fold-all"][data-open="1"]`);
    expect(await a.num(`[...${groups}].filter((d) => d.open).length`)).toBe(n);
    await a.click(`#st-covers [data-act="fold-all"][data-open="0"]`);
    expect(await a.num(`[...${groups}].filter((d) => d.open).length`)).toBe(0);
    // The verdict again, below the list, with the same button and number.
    const top = await a.str(BUTTON);
    expect(await a.str(`document.querySelector('.st-verdict-end [data-act="r-approve-group"]').textContent.trim()`)).toBe(top);
    expect(await a.bool(`!!(document.querySelector(".st-verdict-end").compareDocumentPosition(document.getElementById("st-covers")) & Node.DOCUMENT_POSITION_PRECEDING)`)).toBe(true);
  }, 60_000);

  test("every part of both plans: the rows equal the number on the button", async () => {
    const a = app();
    for (const [ds, ids] of [[undefined, ["W1", "W2", "W6"]], ["taskrock", ["v0.6.0"]]] as const) {
      for (const id of ids) {
        await a.go(`#/outcome/${id}`, "simple", ds);
        const n = Number((await a.str(BUTTON)).split(":")[1]?.replace(/[^0-9]/g, ""));
        expect([id, await a.num(`document.querySelectorAll("#st-covers [data-row]").length`)]).toEqual([id, n]);
      }
    }
  }, 60_000);
});
