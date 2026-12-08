// The shell and the lists around it: counters that follow the marks, navigation inside a list, the header, boot errors.
import { beforeEach, expect, test } from "bun:test";
import { journeys, suite, type App } from "../journey";

/** The address of the first milestone with `min` to `max` issues, found on the Milestones page. */
async function smallMilestone(a: App, min: number, max: number): Promise<string> {
  await a.go("#/milestones", "advanced");
  const href = await a.str(`(() => { for (const r of document.querySelectorAll(".ms-row")) { const n = Number((/(\\d+) issues?/.exec(r.querySelector("p").textContent) || [])[1]); if (n >= ${min} && n <= ${max}) return r.querySelector("h3 a").getAttribute("href"); } return ""; })()`);
  expect(href).toMatch(/^#\/milestones\//);
  return href;
}
const rowIds = (a: App): Promise<string> => a.str(`JSON.stringify([...document.querySelectorAll("#list [data-issue]")].map((e) => e.dataset.issue))`);
const reviewedLine = `(document.querySelector(".ms-bars .muted")?.textContent ?? "")`;

journeys("shell journeys", () => {
  const app = suite();
  beforeEach(async () => {
    await app().width(1280, "light", 900);
    await app().reset();
  });

  test("a milestone shows the marks on a direct load and follows a new mark without a navigation", async () => {
    const a = app();
    const href = await smallMilestone(a, 4, 12);
    await a.go(href, "advanced");
    const ids: string[] = JSON.parse(await rowIds(a));
    const n = ids.length;
    for (const id of ids.slice(1)) await a.serverMark(id, "approved", "");
    await a.go(href, "advanced");
    await a.waitFor(`${reviewedLine}.startsWith("Reviewed ${n - 1}/${n}")`, "the milestone line after a direct load");
    // One more mark by key (j, then a): the line moves by itself, on the same address.
    const entries = await a.num("history.length");
    const key = (k: string): Promise<unknown> => a.browser.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "${k}", bubbles: true }))`);
    await key("j");
    await key("a");
    await a.waitFor(`${reviewedLine}.startsWith("Reviewed ${n}/${n}")`, "the line to follow the mark");
    expect(await a.str("location.hash")).toBe(href);
    expect(await a.num("history.length")).toBe(entries);
  }, 60_000);

  test("the Milestones page counts follow the marks: on a direct load and when another tab marks", async () => {
    const a = app();
    const href = await smallMilestone(a, 4, 12);
    await a.go(href, "advanced");
    const ids: string[] = JSON.parse(await rowIds(a));
    const row = `[...document.querySelectorAll(".ms-row")].find((r) => r.querySelector("h3 a").getAttribute("href") === ${JSON.stringify(href)}).querySelector(".ms-nums > span:last-child").textContent`;
    await a.go("#/milestones", "advanced");
    expect(await a.str(row)).toBe(`0/${ids.length} reviewed`);
    for (const id of ids) await a.serverMark(id, "approved", "");
    await a.browser.evaluate(`window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))`);
    await a.waitFor(`${row} === "${ids.length}/${ids.length} reviewed"`, "the row to follow the marks");
    await a.go("#/milestones", "advanced");
    expect(await a.str(row)).toBe(`${ids.length}/${ids.length} reviewed`);
  }, 60_000);

  /** A key press the way the page hears it, then wait until the page has settled on `until`. */
  const press = async (a: App, k: string, until?: string): Promise<void> => {
    await a.browser.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "${k}", bubbles: true }))`);
    if (until) await a.waitFor(until, `${until} after ${k}`);
    else await Bun.sleep(40);
  };

  test("j walks a list: it crosses the page edge with the first row focused, and on an issue page it walks the milestone without history entries", async () => {
    const a = app();
    const href = await smallMilestone(a, 30, 500);
    await a.go(href, "advanced");
    const order: string[] = JSON.parse(await rowIds(a));
    expect(order.length).toBe(25);
    for (let n = 0; n < 25; n++) await press(a, "j");
    expect(await a.str(`document.querySelector(".kbd-focus")?.dataset.issue ?? ""`)).toBe(order[24] ?? "?");
    // The 26th press is the next page, first row focused; five presses in all land on its fifth row.
    await press(a, "j", `location.hash.includes("page=2") && !!document.querySelector("#list .kbd-focus")`);
    expect(await a.num(`[...document.querySelectorAll("#list [data-issue]")].findIndex((r) => r.classList.contains("kbd-focus"))`)).toBe(0);
    for (let n = 0; n < 4; n++) await press(a, "j");
    expect(await a.num(`[...document.querySelectorAll("#list [data-issue]")].findIndex((r) => r.classList.contains("kbd-focus"))`)).toBe(4);
    // On an issue page j and k replace the entry: twenty presses, no new history entry, and the issue is the twenty-first of the milestone.
    await a.go(`#/issue/${order[0]}`, "advanced");
    const entries = await a.num("history.length");
    for (let n = 1; n <= 20; n++) await press(a, "j", `location.hash === "#/issue/${order[n]}" && !!document.querySelector(".issue-page")`);
    expect(await a.num("history.length")).toBe(entries);
    await press(a, "k", `location.hash === "#/issue/${order[19]}" && !!document.querySelector(".issue-page")`);
    expect(await a.num("history.length")).toBe(entries);
  }, 120_000);

  test("n goes to the next issue with no mark or an out-of-date one, and the end of a list is said", async () => {
    const a = app();
    const href = await smallMilestone(a, 6, 12);
    await a.go(href, "advanced");
    const ids: string[] = JSON.parse(await rowIds(a));
    for (const id of ids.slice(0, 3)) await a.serverMark(id, "approved", "");
    await a.serverMark(ids[3] ?? "", "change", "fix this");
    await a.go(`#/issue/${ids[0]}`, "advanced");
    await press(a, "n", `location.hash === "#/issue/${ids[4]}"`);
    // The last issue: j has nowhere to go and says so.
    await a.go(`#/issue/${ids.at(-1)}`, "advanced");
    await press(a, "j");
    expect(await a.str(`document.getElementById("live")?.textContent ?? ""`)).toContain("End of the list");
    expect(await a.str("location.hash")).toBe(`#/issue/${ids.at(-1)}`);
  }, 60_000);

  test("one out-of-date approval does not make the header taller, and the Review tab keeps its word at 400 px", async () => {
    const a = app();
    const A = "00-workspace-foundation/F0-9";
    const header = `document.querySelector(".gh-header").getBoundingClientRect().height`;
    await a.go("#/", "advanced");
    const plain = await a.num(header);
    await a.serverMark(A, "approved", "");
    await a.edit("review.next.json", (text) => {
      const plan: { issues: { title: string; plan: string; key: string }[] } = JSON.parse(text);
      const task = plan.issues.find((i) => `${i.plan}/${i.key}` === A);
      if (!task) throw new Error("no task");
      task.title += " (edited)";
      return JSON.stringify(plan);
    });
    await a.go("#/", "advanced");
    await a.waitFor(`document.getElementById("rv-stale") && !document.getElementById("rv-stale").hidden`, "the chip");
    expect(await a.num(header)).toBe(plain);
    // The chip is part of the Review tab: one link, not a second one beside it.
    expect(await a.num(`document.querySelectorAll('.hdr-nav a[href="#/review"]').length`)).toBe(1);
    expect(await a.bool(`!!document.querySelector('.hdr-review #rv-stale')`)).toBe(true);
    // At 400 px the tab still says Review, in a width a reader can see.
    await a.width(400, "light", 800);
    await a.go("#/", "advanced");
    expect(await a.num(`document.querySelector(".hdr-review .rv-word").getBoundingClientRect().width`)).toBeGreaterThan(20);
    expect(await a.num("document.documentElement.scrollWidth")).toBe(400);
  }, 60_000);

  test("the plan selector shows the whole name of the plan under review at 1280 px, whichever plan it is (R5-30)", async () => {
    const a = app();
    await a.width(1280, "light", 800);
    // A select cuts its text without a scroll width to read, so the name is measured in the select's own font against the room inside it.
    const fits = (id: string): string => `(() => { const s = document.getElementById("ds"); s.value = ${JSON.stringify(id)}; const cs = getComputedStyle(s); const c = document.createElement("canvas").getContext("2d"); c.font = cs.font; const need = c.measureText(s.selectedOptions[0].textContent).width; const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); return JSON.stringify({ name: s.selectedOptions[0].textContent, need: Math.ceil(need), room: Math.floor(room) }); })()`;
    await a.go("#/", "simple");
    for (const id of ["demo", "taskrock"]) {
      const r: { name: string; need: number; room: number } = JSON.parse(await a.str(fits(id)));
      expect([r.name, r.need <= r.room]).toEqual([r.name, true]);
    }
    expect(await a.num("document.documentElement.scrollWidth")).toBe(1280);
    // The longer name does not push the header onto a second row.
    expect(await a.num(`document.querySelector(".gh-header").getBoundingClientRect().height`)).toBeLessThan(80);
  }, 60_000);

  test("'Walk me through it' is a secondary button; the two other entries stay links and nothing opens the tour by itself (R5-40)", async () => {
    const a = app();
    await a.go("#/", "simple");
    expect(await a.str(`document.querySelector('[data-key="tour-start"]').tagName`)).toBe("BUTTON");
    expect(await a.str(`document.querySelector('[data-key="tour-start"]').className`)).toBe("btn");
    expect(await a.bool(`document.getElementById("tour").open`)).toBe(false);
    expect(await a.num(`document.querySelectorAll(".st-cta .btn-primary").length`)).toBe(1);
    expect(await a.num(`document.querySelectorAll(".st-cta .btn-link").length`)).toBe(2);
    await a.click(`[data-key="tour-start"]`);
    await a.waitFor(`document.getElementById("tour").open`, "the tour after a click");
    expect(await a.str("location.hash")).toBe("#/?tour=1");
  }, 60_000);

  const F04 = "00-workspace-foundation/F0-4";
  const issueBox = `textarea.rv-comment[data-id="${F04}"]`;

  test("the save toast offers Retry only for what Retry can send; for a mark changed elsewhere it offers Open it", async () => {
    const a = app();
    a.allow(/409|Failed to load resource|Failed to fetch|ERR_INTERNET_DISCONNECTED/);
    await a.go(`#/issue/${F04}`, "advanced");
    // Another tab marks the issue after this page loaded: this page's next save is a conflict, which Retry cannot cure.
    await a.serverMark(F04, "approved", "");
    await a.click(`[data-act="r-verdict"][data-id="${F04}"][data-status="change"]`);
    await a.type(issueBox, "please change this");
    await a.waitFor(`!document.getElementById("toast").hidden && /not saved/.test(document.getElementById("toast").textContent)`, "the toast");
    expect(await a.num(`document.querySelectorAll('#toast [data-act="retry-all"]').length`)).toBe(0);
    expect(await a.str(`document.querySelector("#toast a")?.getAttribute("href") ?? ""`)).toBe(`#/issue/${F04}`);
    expect(await a.str(`document.querySelector("#toast a").textContent`)).toBe("Open it");
  }, 60_000);

  test("a failed save over a dead network keeps Retry on the toast", async () => {
    const a = app();
    a.allow(/409|Failed to load resource|Failed to fetch|ERR_INTERNET_DISCONNECTED/);
    await a.go(`#/issue/${F04}`, "advanced");
    await a.offline(true);
    await a.click(`[data-act="r-verdict"][data-id="${F04}"][data-status="question"]`);
    await a.type(issueBox, "a question");
    await a.waitFor(`document.querySelectorAll('#toast [data-act="retry-all"]').length === 1`, "Retry on the toast");
    await a.offline(false);
    await a.click(`#toast [data-act="retry-all"]`);
    await a.waitFor(`document.getElementById("toast").hidden`, "the toast to go once saved");
  }, 60_000);

  test("Escape from Help gives focus back, never to the page body", async () => {
    const a = app();
    await a.go("#/milestones", "advanced");
    await a.click("#help-btn");
    await a.waitFor(`document.getElementById("help").open`, "Help open");
    await a.browser.press("Escape");
    await a.waitFor(`!document.getElementById("help").open`, "Help closed");
    await Bun.sleep(200);
    expect(await a.bool(`document.activeElement !== document.body`)).toBe(true);
    await a.browser.evaluate(`document.getElementById("ms-all").focus()`);
    await a.browser.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }))`);
    await a.waitFor(`document.getElementById("help").open`, "Help open by key");
    await a.browser.press("Escape");
    await a.waitFor(`!document.getElementById("help").open`, "Help closed again");
    await Bun.sleep(200);
    expect(await a.str(`document.activeElement.id`)).toBe("ms-all");
  }, 60_000);

  test("the row under the keyboard is never behind the Undo toast, at 400 px", async () => {
    const a = app();
    await a.width(400, "light", 700);
    const href = await smallMilestone(a, 30, 500);
    await a.go(href, "advanced");
    const press = (k: string): Promise<unknown> => a.browser.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "${k}", bubbles: true }))`);
    await press("j");
    await press("a");
    await a.waitFor(`/^Approved/.test(document.querySelector("#undo .undo-text")?.textContent ?? "")`, "the Undo toast, settled");
    const covered: string[] = [];
    for (let n = 0; n < 14; n++) {
      await press("j");
      await Bun.sleep(300);
      const gap = await a.num(`(() => { const r = document.querySelector(".kbd-focus").getBoundingClientRect(); const u = document.getElementById("undo"); return u.hidden ? 999 : u.getBoundingClientRect().top - r.bottom; })()`);
      if (gap < 0) covered.push(`row ${n + 2}: ${gap}px`);
    }
    expect(covered).toEqual([]);
  }, 60_000);

  test("a plan that changes while an Ask for change box is open shows the bar and does not reload the page", async () => {
    const a = app();
    await a.go(`#/issue/${F04}`, "advanced");
    await a.browser.evaluate(`window.__stay = 1`);
    await a.click(`[data-act="r-verdict"][data-id="${F04}"][data-status="change"]`);
    await a.edit("review.next.json", (text) => {
      const plan: { issues: { title: string; plan: string; key: string }[] } = JSON.parse(text);
      const t = plan.issues.find((i) => `${i.plan}/${i.key}` === F04);
      if (!t) throw new Error("no task");
      t.title += " (moved)";
      return JSON.stringify(plan);
    });
    await a.browser.evaluate(`window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }))`);
    await a.waitFor(`!document.getElementById("plan-new").hidden`, "the bar");
    await Bun.sleep(400);
    expect(await a.num("window.__stay")).toBe(1);
    expect(await a.str(`document.getElementById("plan-new").textContent`)).not.toContain("still being saved");
  }, 60_000);
});

journeys("boot errors", () => {
  const app = suite();
  const main = `(document.getElementById("main")?.textContent ?? "")`;
  const open = async (a: App): Promise<void> => {
    await a.browser.send("Page.navigate", { url: `${a.base}?mode=advanced&r=${Math.random()}#/` });
  };
  type Plan = { issues: { key: string; plan: string; blocked_by: string[] }[] };
  const change = (a: App, fn: (p: Plan) => void): Promise<void> =>
    a.edit("review.next.json", (text) => {
      const plan: Plan = JSON.parse(text);
      fn(plan);
      return JSON.stringify(plan);
    });

  test("a plan the server refuses says why in the server's own words, and the page draws the plan once it is fixed", async () => {
    const a = app();
    a.allow(/503|Failed to load resource/);
    await change(a, (p) => void p.issues.push(structuredClone(p.issues[0] as Plan["issues"][number])));
    await open(a);
    await a.waitFor(`${main}.includes("is used twice")`, "the server's reason");
    expect(await a.str(main)).toContain("The plan did not load");
    expect(await a.num(`document.querySelectorAll("#reload-btn").length`)).toBe(1);
    expect(await a.str(main)).not.toContain("HTTP 503");
    // The page tries again by itself: the plan is repaired, and it appears without a reload by hand.
    await change(a, (p) => void p.issues.pop());
    await a.waitFor(`!!document.querySelector(".st-hero")`, "the plan after a retry");
  }, 60_000);

  test("a blocker that points at nothing is an error with a Reload button, not Loading for ever", async () => {
    const a = app();
    a.allow(/503|Failed to load resource/);
    await change(a, (p) => void (p.issues[2] as Plan["issues"][number]).blocked_by.push("NOPE"));
    await open(a);
    await a.waitFor(`${main}.includes("NOPE")`, "the dangling blocker named");
    expect(await a.str(main)).toContain("which is not in this plan");
    expect(await a.str(main)).not.toContain("Loading the plan");
    expect(await a.num(`document.querySelectorAll("#reload-btn").length`)).toBe(1);
    await change(a, (p) => void (p.issues[2] as Plan["issues"][number]).blocked_by.pop());
    await a.waitFor(`!!document.querySelector(".st-hero")`, "the plan after a retry");
  }, 60_000);
});
