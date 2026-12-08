// What the owner's words survive: the plan moving under them, a dead server, a reload.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite } from "../journey";

const A = "01-alpha/A1-1";
const WORDS = "Split this task in two, one for the schema and one for the migration. ".repeat(7).slice(0, 438);
const where = `#/map/W1/01-alpha/A1?t=${encodeURIComponent(A)}`;

journeys("the owner's words under failure", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
    await app().reset();
  });

  test("R-4: the plan file moves while a change request is being typed: all 438 characters are saved and are still there after a reload", async () => {
    const a = app();
    a.allow(/status of 409/);
    await a.go(where, "advanced");
    await a.click(`.mp-card [data-status="change"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    // An agent revises the plan while the owner is writing.
    await a.edit("review.next.json", (text) => {
      const plan: { issues: { title: string; plan: string; key: string }[] } = JSON.parse(text);
      const task = plan.issues.find((i) => `${i.plan}/${i.key}` === A);
      if (!task) throw new Error("no task");
      task.title += " (revised by an agent)";
      return JSON.stringify(plan);
    });
    expect(WORDS.length).toBe(438);
    await a.type(`#pdrawer textarea.rv-comment`, WORDS);
    await a.until(async () => (await a.marks())[A]?.comment === WORDS, "the words to reach the store");
    expect((await a.marks())[A]).toMatchObject({ status: "change", comment: WORDS });
    expect(await a.str(`document.querySelector("#pdrawer .save-line")?.textContent ?? ""`)).not.toContain("Reload");
    // After a reload on the new plan the words are on the page.
    await a.go(where, "advanced");
    await a.click(`.mp-card [data-act="r-comment"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    expect(await a.num(`document.querySelector("#pdrawer textarea.rv-comment").value.length`)).toBe(438);
  }, 90_000);
});
