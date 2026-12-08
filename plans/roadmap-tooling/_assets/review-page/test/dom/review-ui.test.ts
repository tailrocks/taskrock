// The review controls that need a real page: the group line of a part, and the drawer that opens on a task.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CHROME, domPage, type DomPage } from "./harness";

let page: DomPage;
beforeAll(async () => {
  if (CHROME) page = await domPage();
});
afterAll(async () => {
  if (CHROME) await page.close();
});

describe.skipIf(!CHROME)("review controls", () => {
  test("the review drawer module loads in a page and its dialog can be opened and closed with the keyboard", async () => {
    const r = await page.run<{ opened: boolean; closed: boolean }>(
      'import { closeDrawer, DRAWER, wireDrawer } from "SRC/review-ui";',
      `document.body.innerHTML = DRAWER.value; wireDrawer(); const d = document.getElementById("pdrawer"); d.showModal(); const opened = d.open; closeDrawer(); return { opened, closed: !d.open };`,
    );
    expect(r).toEqual({ opened: true, closed: true });
  });

  test("R-1: after a failed bulk approve, the banner holds no request data; a tampered retry button sends nothing of its own", async () => {
    const r = await page.run<{ html: string; calls: { ids: string[]; opId: string }[]; tamperedFresh: number }>(
      'import { approveIssues, reviewAction } from "SRC/review-ui"; import { BulkError } from "SRC/reviews";',
      `document.body.innerHTML = '<div id="undo" popover="manual" hidden></div>';
       if (!crypto.randomUUID) crypto.randomUUID = () => "op-" + Math.random().toString(16).slice(2); // an about:blank page is not a secure context
       const calls = []; let fail = true;
       const ctx = { reviews: { online: true, isBulkBusy: () => false, askLookup: () => null,
         approve: async (ids, opId) => { calls.push({ ids: [...ids], opId }); if (fail) throw new BulkError("The review server did not answer.", "unknown", "op-1"); return { ids, opId, undo: "u", created: 1, already: 0, replacedChange: 0, replacedQuestion: 0, replacedStale: 0, skipped: {} }; } } };
       const beta = (act) => { const b = document.createElement("button"); b.dataset.act = act; b.dataset.ids = "evil/1 evil/2"; b.dataset.op = "evil-op"; b.dataset.name = "Evil"; document.body.append(b); return b; };
       // No failed request yet: a tampered retry button has nothing to retry.
       reviewAction(ctx, "r-approve-again", beta("r-approve-again"));
       const tamperedFresh = calls.length;
       await approveIssues(ctx, "Alpha", ["p/a", "p/b"], "wave/1");
       const html = document.getElementById("undo").innerHTML;
       const retry = document.querySelector("#undo [data-act=r-approve-again]");
       fail = false;
       reviewAction(ctx, "r-approve-again", beta("r-approve-again"));
       await Promise.resolve(); await new Promise((r) => setTimeout(r, 20));
       return { html, calls: calls.slice(1), tamperedFresh, hasRetry: !!retry };`,
    );
    expect(r.html).toContain("r-approve-again");
    for (const attr of ["data-ids", "data-op", "data-name"]) expect(r.html).not.toContain(attr);
    expect(r.tamperedFresh).toBe(0);
    // The retry that goes out is the owner's own request, with its own operation id, whatever the tampered element says.
    expect(r.calls).toEqual([{ ids: ["p/a", "p/b"], opId: "op-1" }]);
  });

});

// The banner and the comment box, on a real store whose network is a script.
const IMPORTS = 'import { approveIssues, commentBox, DRAWER, onCommentInput, openReview, patchReview, reviewAction, wireDrawer } from "SRC/review-ui"; import { ReviewStore } from "SRC/reviews";';
const SETUP = `
  if (!crypto.randomUUID) crypto.randomUUID = () => "op-" + Math.random().toString(16).slice(2);
  document.body.innerHTML = '<button id="opener" type="button">open</button><div id="host"></div><div id="undo" popover="manual" hidden></div>' + DRAWER.value;
  wireDrawer();
  const HASH = "sha256:" + "a".repeat(32);
  const markOf = () => ({ status: "approved", comment: "", updatedAt: 1, contentHash: HASH, outdated: false, orphan: false, reply: null, hasSeen: false });
  const net = { prior: null, undoStatus: 200 };
  const fetchImpl = async (url, init) => {
    if ((init?.method ?? "GET") === "GET") return Response.json({ marks: {}, asks: {} });
    const body = JSON.parse(init.body);
    if (body.op === "restore") return net.undoStatus === 200 ? Response.json({ marks: {}, skipped: [] }) : Response.json({ error: "this undo has expired" }, { status: net.undoStatus });
    const ids = Object.keys(body.seen);
    return Response.json({ marks: Object.fromEntries(ids.map((i) => [i, markOf()])), skipped: {}, previous: Object.fromEntries(ids.map((i) => [i, net.prior])), unchanged: net.prior ? ids.length : 0, undo: "tok" });
  };
  const reviews = new ReviewStore("ds", { fetch: fetchImpl, hashOf: () => HASH, delay: 5 });
  await reviews.init();
  const ctx = { reviews };
  const banner = () => document.getElementById("undo");
  const opener = document.getElementById("opener");
`;

describe.skipIf(!CHROME)("the approval banner", () => {
  test("R-5: marking leaves focus where it was; a result that changed nothing offers no Undo", async () => {
    const r = await page.run<{ focus: string; undoAfterMark: number; textAfterNoop: string; undoAfterNoop: number }>(
      IMPORTS,
      `${SETUP}
       opener.focus();
       await approveIssues(ctx, "Alpha", ["p/a"]);
       const focus = document.activeElement?.id ?? "";
       const undoAfterMark = banner().querySelectorAll("[data-act=r-undo]").length;
       net.prior = { status: "approved", outdated: false };
       await approveIssues(ctx, "Alpha", ["p/a", "p/b"], "wave/1");
       return { focus, undoAfterMark, textAfterNoop: banner().textContent, undoAfterNoop: banner().querySelectorAll("[data-act=r-undo]").length };`,
    );
    expect(r.focus).toBe("opener");
    expect(r.undoAfterMark).toBe(1);
    expect(r.textAfterNoop).toContain("Nothing changed");
    expect(r.undoAfterNoop).toBe(0);
  });

  test("R-5: Undo after the server forgot the token says the marks stay approved and offers no Try again", async () => {
    const r = await page.run<{ text: string; again: number; undo: number }>(
      IMPORTS,
      `${SETUP}
       await approveIssues(ctx, "Alpha", ["p/a"]);
       net.undoStatus = 410;
       reviewAction(ctx, "r-undo", banner().querySelector("[data-act=r-undo]"));
       await new Promise((r) => setTimeout(r, 30));
       return { text: banner().textContent, again: [...banner().querySelectorAll("button")].filter((b) => /Try again/.test(b.textContent)).length, undo: banner().querySelectorAll("[data-act=r-undo]").length };`,
    );
    expect(r.text).toContain("The marks stay as approved");
    expect(r.again).toBe(0);
    expect(r.undo).toBe(0);
  });

  test("R-5: the success banner closes by itself after 8 seconds, but not while the pointer or focus is on it", async () => {
    const r = await page.run<{ closed: boolean; heldOpen: boolean; closedAfterLeave: boolean }>(
      IMPORTS,
      `${SETUP}
       const timers = []; const real = window.setTimeout;
       window.setTimeout = (fn, ms, ...a) => { if (ms === 8000 || ms === 2000) { timers.push(fn); return timers.length; } return real(fn, ms, ...a); };
       await approveIssues(ctx, "Alpha", ["p/a"]);
       timers.at(-1)();
       const closed = banner().hidden;
       await approveIssues(ctx, "Alpha", ["p/b"]);
       banner().dispatchEvent(new MouseEvent("mouseenter"));
       timers.at(-1)();
       const heldOpen = !banner().hidden;
       banner().dispatchEvent(new MouseEvent("mouseleave"));
       timers.at(-1)();
       return { closed, heldOpen, closedAfterLeave: banner().hidden };`,
    );
    expect(r).toEqual({ closed: true, heldOpen: true, closedAfterLeave: true });
  });

  test("R-5: Escape from the drawer returns focus to the control that opened it, even one with no key", async () => {
    const r = await page.run<{ back: string }>(
      IMPORTS,
      `${SETUP}
       opener.focus();
       openReview(ctx, "mark", "p/a", "Task A");
       const d = document.getElementById("pdrawer");
       const inside = d.contains(document.activeElement);
       d.close();
       return { back: (document.activeElement?.id ?? "body") + (inside ? "" : "!") };`,
    );
    expect(r.back).toBe("opener");
  });
});

describe.skipIf(!CHROME)("the comment box", () => {
  test("R-6: the counter counts characters as a person does (an emoji is one), reads left to right or right to left by its text, and the word is true", async () => {
    const r = await page.run<{ count: string; hint: string; dir: string | null }>(
      IMPORTS,
      `${SETUP}
       document.getElementById("host").innerHTML = commentBox(ctx, "mark", "p/a", { label: "Your words", preview: false }).value;
       const ta = document.querySelector("textarea.rv-comment");
       ta.value = "\u{1F600}".repeat(5001);
       onCommentInput(ctx, ta);
       return { count: document.querySelector("[data-count-for]").textContent, hint: document.getElementById("rc-n-p/a").textContent, dir: ta.getAttribute("dir") };`,
    );
    expect(r.count).toBe("5,001");
    expect(r.hint).toContain("5,001 of 10,000 characters");
    expect(r.dir).toBe("auto");
  });

  test("R-6: an empty request marks the box invalid and ties the reason to it; typing words clears both", async () => {
    const r = await page.run<{ invalid: string | null; reason: string; invalidAfter: string | null; reasonAfter: string }>(
      IMPORTS,
      `${SETUP}
       reviews.setVerdict("p/a", "change");
       document.getElementById("host").innerHTML = commentBox(ctx, "mark", "p/a", { label: "What should change?", preview: false }).value;
       const ta = document.querySelector("textarea.rv-comment");
       const said = () => ta.getAttribute("aria-describedby").split(" ").map((id) => document.getElementById(id)?.textContent ?? "MISSING:" + id).join(" | ");
       const invalid = ta.getAttribute("aria-invalid"); const reason = said();
       reviews.setComment("p/a", "split it"); patchReview(ctx, "p/a");
       return { invalid, reason, invalidAfter: ta.getAttribute("aria-invalid"), reasonAfter: said() };`,
    );
    expect(r.invalid).toBe("true");
    expect(r.reason).toContain("Write what should change to send it");
    expect(r.reason).not.toContain("MISSING");
    expect(r.invalidAfter).toBeNull();
    expect(r.reasonAfter).not.toContain("Write what should change");
  });

  test("R-4: Use theirs empties the box that nothing holds any more", async () => {
    const r = await page.run<{ before: string; after: string; count: string }>(
      IMPORTS,
      `${SETUP}
       document.getElementById("host").innerHTML = commentBox(ctx, "mark", "p/a", { label: "x", preview: false }).value;
       const ta = document.querySelector("textarea.rv-comment");
       ta.value = "words nobody holds"; onCommentInput(ctx, ta);
       const before = ta.value;
       const b = document.createElement("button"); b.dataset.id = "p/a";
       reviewAction(ctx, "r-discard", b);
       return { before, after: ta.value, count: document.querySelector("[data-count-for]").textContent };`,
    );
    expect(r.before).toBe("words nobody holds");
    expect(r.after).toBe("");
    expect(r.count).toBe("0");
  });
});

describe.skipIf(!CHROME)("a part with an open request (R5-23) and the Send request button (R5-31)", () => {
  /** The same page as above, but the server already holds a request on `wave/W1`, and the store's pause before a save is a minute. */
  const HELD = `
    ${SETUP.replace('Response.json({ marks: {}, asks: {} })', 'Response.json({ marks: {}, asks: net.asks })').replace("const net = { prior: null, undoStatus: 200 };", "const net = { prior: null, undoStatus: 200, asks: { 'wave/W1': { status: 'change', comment: 'Move this after Alpha.', updatedAt: 4, reply: null } } };").replace('delay: 5', 'delay: 60000')}
  `;
  test("an Approve of that part says to resolve the request first, sends nothing, and offers no Try again", async () => {
    const r = await page.run<{ text: string; posts: number; again: number; undo: number }>(
      IMPORTS,
      `${HELD}
       const seen = fetchImpl; let posts = 0;
       const counting = new ReviewStore("ds", { fetch: async (u, i) => { if (i?.method === "POST") posts++; return seen(u, i); }, hashOf: () => HASH, delay: 5 });
       await counting.init();
       await approveIssues({ reviews: counting }, "Alpha", ["p/a", "p/b"], "wave/W1");
       return { text: banner().textContent, posts, again: [...banner().querySelectorAll("button")].filter((b) => /Try again/.test(b.textContent)).length, undo: banner().querySelectorAll("[data-act=r-undo]").length };`,
    );
    expect(r.text).toContain("Resolve your request first.");
    expect(r.posts).toBe(0);
    expect(r.again).toBe(0);
    expect(r.undo).toBe(0);
  });

  test("the drawer has a Send request button from the start, off until there are words; Send saves them now and closes the drawer", async () => {
    const r = await page.run<{ label: string; offAtStart: boolean; onWithWords: boolean; putsBefore: number; putsAfter: number; open: boolean }>(
      IMPORTS,
      `${SETUP.replace('delay: 5', 'delay: 60000').replace('if ((init?.method ?? "GET") === "GET")', 'if (init?.method === "PUT") { puts.push(JSON.parse(init.body)); return Response.json(markOf()); }\n    if ((init?.method ?? "GET") === "GET")').replace("const net =", "const puts = []; const net =")}
       reviews.setVerdict("p/a", "change");
       openReview(ctx, "mark", "p/a", "Task A");
       const send = () => document.querySelector('#pdrawer [data-act=r-send]');
       const label = send().textContent.trim(); const offAtStart = send().disabled;
       const ta = document.querySelector("#pdrawer textarea.rv-comment");
       ta.value = "split this task"; onCommentInput(ctx, ta); patchReview(ctx, "p/a");
       const onWithWords = !send().disabled;
       const putsBefore = puts.length;
       reviewAction(ctx, "r-send", send());
       await new Promise((r) => setTimeout(r, 30));
       return { label, offAtStart, onWithWords, putsBefore, putsAfter: puts.length, open: document.getElementById("pdrawer").open };`,
    );
    expect(r.label).toBe("Send request");
    expect(r.offAtStart).toBe(true);
    expect(r.onWithWords).toBe(true);
    expect(r.putsBefore).toBe(0);
    // The pause before a save is a minute here: only Send can have sent it.
    expect(r.putsAfter).toBe(1);
    expect(r.open).toBe(false);
  });
});
