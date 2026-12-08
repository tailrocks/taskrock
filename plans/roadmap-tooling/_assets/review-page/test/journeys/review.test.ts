// The review flow in a browser: per-issue marks, derived part state, one progress model, Undo, failures.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite, type App } from "../journey";

const A = "01-alpha/A1-1";
const num = (s: string): number => Number(s.replace(/[^0-9]/g, ""));
const bannerText = `document.querySelector("#undo .undo-text")?.textContent ?? ""`;

/** Click a part's Approve button and wait for the banner to say it is done. */
async function approvePart(a: App, partId: string): Promise<void> {
  await a.browser.evaluate(`document.querySelector('[data-act="r-approve-group"][data-id="${partId}"]').click()`);
  await a.waitFor(`/^(Approved|Nothing changed)/.test(${bannerText})`, `banner for ${partId}`);
}

journeys("review journeys", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
    await app().reset();
  });

  test("Simple: Approve on a part names its scope, writes that many issue marks, and Simple and Advanced read the same numbers", async () => {
    const a = app();
    await a.go("#/outcome/W2");
    const label = await a.str(`document.querySelector('.st-verdict [data-act="r-approve-group"]').textContent.trim()`);
    expect(label).toMatch(/^Approve .+: [\d,]+ issues$/);
    const n = num(label.split(":")[1] ?? "");
    await a.click(`.st-verdict [data-act="r-approve-group"]`);
    await a.waitFor(`/^Approved/.test(${bannerText})`, "approved banner");
    const marks = await a.marks();
    expect(Object.keys(marks).length).toBe(n);
    expect(Object.values(marks).every((m) => m.status === "approved")).toBe(true);
    // None of the old part or group targets exist in the store.
    expect(Object.keys(marks).some((k) => k.startsWith("wave/") || k.startsWith("slice/") || k.startsWith("group/"))).toBe(false);
    const read: string[] = [];
    for (const mode of ["simple", "advanced"] as const) {
      await a.go("#/review", mode);
      read.push(await a.str(`document.querySelector(".rv-big").textContent.replace(/\\s+/g, " ").trim()`));
      read.push(await a.str(`document.querySelector("#rv-count").textContent`));
    }
    expect(read[0]).toBe(`${n.toLocaleString("en-US")} of 859 issues approved`);
    expect(read[2]).toBe(read[0]);
    expect(read[3]).toBe(read[1]);
  }, 60_000);

  test("approve a part, then ask a question on it: one status everywhere, and the list agrees", async () => {
    const a = app();
    await a.go("#/outcome/W2");
    await a.click(`.st-verdict [data-act="r-approve-group"]`);
    await a.waitFor(`/^Approved/.test(${bannerText})`, "approved");
    await a.click(`.st-verdict [data-act="r-ask"][data-status="question"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    await a.type(`#pdrawer textarea.rv-comment`, "why is this ahead of Alpha?");
    await a.waitFor(`document.querySelector("#pdrawer .save-line")?.textContent.includes("Saved")`, "saved");
    expect((await a.asks())["wave/W2"]).toMatchObject({ status: "question", comment: "why is this ahead of Alpha?" });
    const pill = (sel: string): string => `(document.querySelector(${JSON.stringify(sel)})?.textContent ?? "").trim()`;
    await a.go("#/outcome/W2");
    expect(await a.str(pill(`.st-verdict .rv-state .rv-pill`))).toContain("Question asked");
    expect(await a.str(`document.querySelector(".st-verdict .rv-state").textContent`)).not.toContain("Approved");
    await a.go("#/");
    expect(await a.str(pill(`.st-prow[data-w] .rv-slot[data-group="wave/W2"] .rv-pill`))).toContain("Question asked");
    await a.go("#/map/W2", "advanced");
    expect(await a.str(pill(`.mp-head-rv .rv-state .rv-pill`))).toContain("Question asked");
    await a.go("#/review", "simple");
    expect(await a.str(pill(`.rv-wave[data-part="W2"] .rv-slot .rv-pill`))).toContain("Question asked");
    expect(await a.num(`document.querySelectorAll(".stat").length`)).toBe(0);
    expect(await a.str(`document.querySelectorAll("#rv-attention > li").length + ":" + document.querySelector("#rv-attention .row-link").textContent`)).toMatch(/^1:/);
    // The same on the Advanced Review page, with the same words.
    await a.go("#/review", "advanced");
    expect(await a.str(pill(`.rv-wave[data-part="W2"] .rv-slot .rv-pill`))).toContain("Question asked");
  }, 60_000);

  test("approve everything, edit one task in the plan, reload: exactly one issue is out of date, in its group and its part, and the plan is not ready", async () => {
    const a = app();
    await a.go("#/review");
    const ids = await a.str(`[...document.querySelectorAll('[data-act="r-approve-group"]')].map((e) => e.dataset.id).join("|")`);
    for (const id of ids.split("|")) await approvePart(a, id);
    expect(await a.str(`document.querySelector("#rv-count").textContent`)).toBe("7 of 7 parts");
    expect(await a.str(`document.querySelector(".rv-ready h2").textContent`)).toBe("Review complete");
    await a.edit("review.next.json", (text) => {
      const plan: { issues: { type: string; title: string; plan: string; key: string }[] } = JSON.parse(text);
      const task = plan.issues.find((i) => `${i.plan}/${i.key}` === A);
      if (!task) throw new Error("no task");
      task.title += " (edited)";
      return JSON.stringify(plan);
    });
    await a.go("#/review");
    expect(await a.str(`document.querySelector("#rv-stale").textContent`)).toBe("1 out of date");
    expect(await a.str(`document.querySelector("#rv-count").textContent`)).toBe("6 of 7 parts");
    expect(await a.str(`document.querySelector(".rv-ready h2").textContent`)).toBe("Not complete yet");
    const row = await a.str(`document.querySelector('.rv-wave[data-part="W1"] .rv-slot').textContent`);
    expect(row).toContain("Out of date (1)");
    expect(await a.str(`document.querySelectorAll("#rv-stale-list > li").length`)).toBe("1");
    expect(await a.num(`document.querySelectorAll("#rv-attention").length`)).toBe(0);
    await a.go("#/map/W1/01-alpha/A1", "advanced");
    expect(await a.str(`document.querySelector(".mp-head-rv .rv-state").textContent`)).toContain("Out of date (1)");
  }, 120_000);

  test("a part's Approve leaves an open change request and an out-of-date approval alone, says so, and never overwrites them", async () => {
    const a = app();
    await a.serverMark(A, "change", "Split this task in two.");
    await a.go("#/outcome/W1");
    await a.click(`.st-verdict [data-act="r-approve-group"]`);
    await a.waitFor(`/^Approved/.test(${bannerText})`, "approved banner");
    const text = await a.str(bannerText);
    expect(text).toMatch(/1 issue was left for you to look at first: 1 change request/);
    expect(await a.str(`document.querySelector("#undo a[href='#/review']").textContent`)).toBe("Look at them");
    expect((await a.marks())[A]).toMatchObject({ status: "change", comment: "Split this task in two." });
    // Everything else in the part is approved; the part is not, because one request is open.
    const marks = await a.marks();
    expect(Object.values(marks).filter((m) => m.status === "approved").length).toBeGreaterThan(300);
    await a.go("#/review", "simple");
    expect(await a.str(`document.querySelector('.rv-wave[data-part="W1"] .rv-slot').textContent`)).toContain("Change asked");
    expect(await a.str(`document.querySelector("#rv-attention").textContent`)).toContain("Split this task in two.");
  }, 60_000);

  test("R5-23: with a request open the part's Approve is off and says why, a press stores nothing, and taking the request back leaves the part at 0 approved", async () => {
    const a = app();
    await a.go("#/outcome/W2");
    await a.click(`.st-verdict [data-act="r-ask"][data-status="change"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    await a.type(`#pdrawer textarea.rv-comment`, "Move this after Alpha.");
    await a.until(async () => (await a.asks())["wave/W2"]?.status === "change", "the request to be saved");
    const approve = `document.querySelector('.st-verdict [data-act="r-approve-group"]')`;
    expect(await a.bool(`${approve}.disabled`)).toBe(true);
    expect(await a.str(`${approve}.title`)).toBe("Resolve your request first.");
    expect(await a.str(`document.querySelector(".st-verdict .rv-state").textContent`)).toContain("Resolve your request first.");
    // A press (even one sent by a script) writes nothing.
    await a.browser.evaluate(`${approve}.click()`);
    await Bun.sleep(600);
    expect(Object.keys(await a.marks())).toEqual([]);
    // Taking the request back is the owner's act, and it creates no approval.
    await a.click(`#pdrawer [data-act="r-clear"]`);
    await a.waitFor(`/^Removed your change request on /.test(${bannerText})`, "removed banner");
    expect(await a.str(bannerText)).not.toContain("wave/");
    await a.until(async () => (await a.asks())["wave/W2"] === undefined, "the request to be taken back");
    expect(Object.keys(await a.marks())).toEqual([]);
    expect(await a.bool(`${approve}.disabled`)).toBe(false);
    await a.go("#/review", "simple");
    expect(await a.str(`document.querySelector(".rv-big").textContent.replace(/\\s+/g, " ").trim()`)).toBe("0 of 859 issues approved");
  }, 60_000);

  test("R5-31: the three verdict controls of a part are one shape on the part page and on the Review page, and the drawer shows a Send request that waits for words", async () => {
    const a = app();
    const shape = (sel: string): string => `JSON.stringify((() => { const t = document.querySelector(${JSON.stringify(sel)}); return t ? { tag: t.localName, cells: [...t.children].filter((c) => !c.hidden).map((c) => c.dataset.act + ":" + (c.dataset.status ?? "")) } : null; })())`;
    await a.go("#/outcome/W2");
    const onPart = await a.str(shape(".st-verdict .rv-trio"));
    await a.go("#/review", "simple");
    const onReview = await a.str(shape('.rv-wave[data-part="W2"] .rv-trio'));
    expect(JSON.parse(onPart)).toEqual({ tag: "div", cells: ["r-approve-group:", "r-ask:change", "r-ask:question"] });
    expect(onReview).toBe(onPart);
    await a.go("#/outcome/W2");
    await a.click(`.st-verdict [data-act="r-ask"][data-status="question"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    const send = `document.querySelector('#pdrawer [data-act="r-send"]')`;
    expect(await a.str(`${send}.textContent.trim()`)).toBe("Send request");
    expect(await a.bool(`${send}.disabled`)).toBe(true);
    await a.type(`#pdrawer textarea.rv-comment`, "why is this ahead of Alpha?");
    await a.waitFor(`!${send}.disabled`, "Send to turn on");
    await a.click(`#pdrawer [data-act="r-send"]`);
    await a.waitFor(`!document.getElementById("pdrawer").open`, "the drawer to close");
    await a.until(async () => (await a.asks())["wave/W2"]?.status === "question", "the question to be saved");
  }, 60_000);

  test("Ask for change and Ask a question save nothing until there are words: an empty request is never created, and clearing the words takes it back", async () => {
    const a = app();
    await a.go("#/outcome/W2");
    await a.click(`.st-verdict [data-act="r-ask"][data-status="change"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    await Bun.sleep(1200);
    expect(await a.str(`document.querySelector("#pdrawer .rv-state").textContent`)).toContain("Nothing is saved until you do");
    expect(await a.str(`document.querySelector("#pdrawer .save-line").textContent.trim()`)).toBe("");
    expect(Object.keys(await a.asks())).toEqual([]);
    expect(await a.str(`document.querySelector('#pdrawer [data-act="r-ask"][data-status="change"]').getAttribute("aria-pressed")`)).toBe("true");
    await a.type(`#pdrawer textarea.rv-comment`, "Move this after Alpha.");
    await a.until(async () => (await a.asks())["wave/W2"]?.status === "change", "the request to be saved");
    expect((await a.asks())["wave/W2"]).toMatchObject({ status: "change", comment: "Move this after Alpha." });
    await a.type(`#pdrawer textarea.rv-comment`, "");
    await a.until(async () => (await a.asks())["wave/W2"] === undefined, "the emptied request to be taken back");
    // The export has nothing to send.
    await a.go("#/review", "simple");
    expect(await a.num(`document.querySelectorAll('[data-act="r-export"]').length`)).toBe(0);
  }, 60_000);

  test("the drawer closes when the route changes, and Remove review is undone with its verdict and its words", async () => {
    const a = app();
    await a.go(`#/map/W1/01-alpha/A1?t=${encodeURIComponent(A)}`, "advanced");
    await a.click(`.mp-card [data-status="change"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    await a.type(`#pdrawer textarea.rv-comment`, "split this task");
    await a.waitFor(`document.querySelector("#pdrawer .save-line")?.textContent.includes("Saved")`, "saved");
    await a.browser.evaluate(`location.hash = "#/review"`);
    await a.waitFor(`!document.getElementById("pdrawer").open`, "drawer closed");
    await a.go(`#/map/W1/01-alpha/A1?t=${encodeURIComponent(A)}`, "advanced");
    await a.click(`.mp-card [data-act="r-comment"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    await a.click(`#pdrawer [data-act="r-clear"]`);
    await a.waitFor(`/^Removed/.test(${bannerText})`, "removed banner");
    await a.until(async () => (await a.marks())[A] === undefined, "the mark to be removed");
    await a.click(`#undo [data-act="r-undo"]`);
    await a.waitFor(`/^Undone/.test(${bannerText})`, "undone");
    await a.until(async () => (await a.marks())[A]?.status === "change", "the mark to come back");
    expect((await a.marks())[A]).toMatchObject({ status: "change", comment: "split this task" });
  }, 60_000);

  test("a comment of 10,001 characters is refused with one sentence and no Retry; the words stay", async () => {
    const a = app();
    a.allow(/status of 400/);
    await a.go(`#/map/W1/01-alpha/A1?t=${encodeURIComponent(A)}`, "advanced");
    await a.click(`.mp-card [data-status="question"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    // The box stops at twice the limit (an emoji is two units of the browser's count and one character of the server's); the counter and the refusal speak in characters.
    expect(await a.str(`document.querySelector("#pdrawer textarea.rv-comment").maxLength`)).toBe("20000");
    await a.type(`#pdrawer textarea.rv-comment`, "x".repeat(10_001));
    await a.waitFor(`document.querySelector("#pdrawer .save-line")?.textContent.includes("too long")`, "refusal");
    expect(await a.str(`document.querySelector("#pdrawer .save-line").textContent`)).toBe("This comment is too long (limit 10,000).");
    expect(await a.num(`document.querySelectorAll('#pdrawer [data-act="r-retry"]').length`)).toBe(0);
    expect(await a.str(`document.querySelector("#pdrawer .rc-count").textContent`)).toBe("10,001");
    // Nothing is saved for a question with no words, and these words were refused: there is no mark.
    expect((await a.marks())[A]).toBeUndefined();
  }, 60_000);

  test("the server unreachable during a save and during Approve: Retry works and the words are kept", async () => {
    const a = app();
    a.allow(/ERR_INTERNET_DISCONNECTED/);
    await a.go(`#/map/W1/01-alpha/A1?t=${encodeURIComponent(A)}`, "advanced");
    await a.click(`.mp-card [data-status="change"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    await a.offline(true);
    await a.type(`#pdrawer textarea.rv-comment`, "my important words");
    await a.waitFor(`!!document.querySelector('#pdrawer [data-act="r-retry"]')`, "retry button");
    expect(await a.str(`document.querySelector("#pdrawer textarea.rv-comment").value`)).toBe("my important words");
    await a.offline(false);
    await a.click(`#pdrawer [data-act="r-retry"]`);
    await a.waitFor(`document.querySelector("#pdrawer .save-line")?.textContent.includes("Saved")`, "saved after retry");
    expect((await a.marks())[A]).toMatchObject({ comment: "my important words" });
    await a.browser.evaluate(`document.getElementById("pdrawer").close()`);
    await a.go("#/outcome/W2");
    await a.offline(true);
    await a.click(`.st-verdict [data-act="r-approve-group"]`);
    await a.waitFor(`/may not have been saved/.test(${bannerText})`, "bulk failure");
    expect(await a.num(`document.querySelectorAll('#undo [data-act="r-approve-again"]').length`)).toBe(1);
    await a.offline(false);
    await a.click(`#undo [data-act="r-approve-again"]`);
    await a.waitFor(`/^Approved/.test(${bannerText})`, "approved after retry");
    expect(Object.keys(await a.marks()).length).toBeGreaterThan(100);
  }, 90_000);

  test("two tabs: a verdict saved elsewhere shows up as a conflict, with the owner's words kept until they choose", async () => {
    const a = app();
    a.allow(/status of 409/);
    await a.go(`#/map/W1/01-alpha/A1?t=${encodeURIComponent(A)}`, "advanced");
    await a.click(`.mp-card [data-act="r-comment"]`);
    await a.waitFor(`document.getElementById("pdrawer").open`, "drawer");
    await a.serverMark(A, "approved", "");
    await a.type(`#pdrawer textarea.rv-comment`, "my doubt");
    await a.waitFor(`document.querySelector("#pdrawer .save-line")?.textContent.includes("somewhere else")`, "conflict message");
    expect(await a.str(`document.querySelector("#pdrawer textarea.rv-comment").value`)).toBe("my doubt");
    expect((await a.marks())[A]).toMatchObject({ status: "approved", comment: "" });
    // More typing does not overwrite the other version by itself.
    await a.type(`#pdrawer textarea.rv-comment`, "my doubt, in full");
    await Bun.sleep(1000);
    expect((await a.marks())[A]).toMatchObject({ status: "approved", comment: "" });
    expect(await a.str(`document.querySelector("#pdrawer .rv-state").textContent`)).toContain("somewhere else");
    await a.click(`#pdrawer [data-key$="|keep"]`);
    await a.waitFor(`document.querySelector("#pdrawer .save-line")?.textContent.includes("Saved")`, "kept mine");
    expect((await a.marks())[A]).toMatchObject({ status: "question", comment: "my doubt, in full" });
  }, 60_000);

  test("keyboard approve in Advanced shows the Undo banner", async () => {
    const a = app();
    await a.go("#/issue/00-workspace-foundation/F0-1", "advanced");
    await a.browser.evaluate(`document.body.focus(); document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }))`);
    await a.waitFor(`/^Approved/.test(${bannerText})`, "banner");
    expect(await a.num(`document.querySelectorAll('#undo [data-act="r-undo"]').length`)).toBe(1);
  });

  test("R-5: an approved part shows \"Approved.\" in place of its Approve button, with Undo while the banner can still undo it, and no Undo for a second press", async () => {
    const a = app();
    await a.go("#/outcome/W2");
    const visible = (sel: string): string => `[...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => !e.hidden && e.offsetParent !== null).length`;
    expect(await a.num(visible(`.st-verdict [data-act="r-approve-group"]`))).toBe(1);
    expect(await a.num(visible(`.st-verdict [data-done-for]`))).toBe(0);
    await a.click(`.st-verdict [data-act="r-approve-group"]`);
    await a.waitFor(`/^Approved/.test(${bannerText})`, "approved banner");
    expect(await a.num(visible(`.st-verdict [data-act="r-approve-group"]`))).toBe(0);
    expect(await a.str(`document.querySelector(".st-verdict [data-done-for]").innerText.replace(/\\s+/g, " ").trim()`)).toBe("Approved. Undo");
    // The banner's Undo and the row's Undo are the same Undo.
    await a.click(`.st-verdict [data-done-for] [data-act="r-undo"]`);
    await a.waitFor(`/^Undone/.test(${bannerText})`, "undone");
    expect(await a.num(visible(`.st-verdict [data-act="r-approve-group"]`))).toBe(1);
    expect(await a.num(visible(`.st-verdict [data-done-for]`))).toBe(0);
    // Approved again, and again from another tab's copy of the button: nothing changed, so no Undo.
    await a.click(`.st-verdict [data-act="r-approve-group"]`);
    await a.waitFor(`/^Approved/.test(${bannerText})`, "approved banner");
    await a.go("#/outcome/W2");
    expect(await a.str(`document.querySelector(".st-verdict [data-done-for]").innerText.replace(/\\s+/g, " ").trim()`)).toBe("Approved.");
  }, 60_000);
});
