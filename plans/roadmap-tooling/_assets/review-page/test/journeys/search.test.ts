// Finding an issue by its title or its key from the Milestones page, and the / key that gets you there.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite, type App } from "../journey";

const F04 = "00-workspace-foundation/F0-4";
const press = (a: App, k: string): Promise<unknown> => a.browser.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true }))`);

journeys("search journeys", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
    await app().reset();
  });

  test("the filter on the Milestones page finds an issue by words of its title and by its key, with its mark", async () => {
    const a = app();
    await a.serverMark(F04, "approved", "");
    await a.go("#/milestones", "advanced");
    await a.type("#ms-filter", "Ory pin");
    await a.waitFor(`!!document.querySelector('#ms-hits [data-issue="${F04}"]')`, "the task to be listed");
    expect(await a.str(`document.querySelector('#ms-hits [data-issue="${F04}"] .rv-pill')?.textContent ?? ""`)).toContain("Approved");
    await a.type("#ms-filter", "F0.4");
    await a.waitFor(`!!document.querySelector('#ms-hits [data-issue="${F04}"]')`, "the key to find it");
    // Words that match nothing list nothing, and say so.
    await a.type("#ms-filter", "no such words anywhere");
    await a.waitFor(`document.querySelectorAll("#ms-hits [data-issue]").length === 0 && document.getElementById("ms-count").textContent.includes("No ")`, "an empty result");
    // Clearing the box clears the list.
    await a.type("#ms-filter", "");
    await a.waitFor(`document.querySelectorAll("#ms-hits [data-issue]").length === 0 && document.getElementById("ms-count").textContent === ""`, "a clear list");
  }, 60_000);

  test("/ opens the filter: from an issue page it goes to the Milestones page first; on that page it only focuses", async () => {
    const a = app();
    await a.go(`#/issue/${F04}`, "advanced");
    await press(a, "/");
    await a.waitFor(`location.hash === "#/milestones" && document.activeElement && document.activeElement.id === "ms-filter"`, "the filter to have focus");
    await a.browser.evaluate(`document.activeElement.blur()`);
    await press(a, "/");
    await a.waitFor(`document.activeElement.id === "ms-filter"`, "focus on the same page");
    expect(await a.str(`document.getElementById("ms-filter").value`)).toBe("");
  }, 60_000);
});
