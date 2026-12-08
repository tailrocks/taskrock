// Keyboard focus survives a redraw: a control is found again by its data-key, and a control in a menu that has closed hands focus to the menu's button.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CHROME, domPage, type DomPage } from "./harness";

let page: DomPage;
beforeAll(async () => {
  if (CHROME) page = await domPage();
});
afterAll(async () => {
  if (CHROME) await page.close();
});

describe.skipIf(!CHROME)("focus", () => {
  test("focusKeyOf names the focused control by its data-key, and a control with no key by nothing", async () => {
    const r = await page.run<{ keyed: unknown; plain: unknown; none: unknown }>(
      'import { focusKeyOf } from "SRC/focus";',
      `document.body.innerHTML = '<button id="a" data-act="x" data-key="k1">a</button><button id="b">b</button>'; const a = document.getElementById("a"); const b = document.getElementById("b"); return { keyed: focusKeyOf(a), plain: focusKeyOf(b), none: focusKeyOf(null) };`,
    );
    expect(r).toEqual({ keyed: { act: "x", key: "k1" }, plain: null, none: null });
  });
  test("replaceKeepingFocus redraws a region and the same control, found by its key, has focus again", async () => {
    const r = await page.run<{ before: string; after: string; same: boolean }>(
      'import { replaceKeepingFocus } from "SRC/focus";',
      `document.body.innerHTML = '<div id="r"><button data-act="go" data-key="k2">old</button></div>'; const region = document.getElementById("r"); const old = region.querySelector("button"); old.focus(); replaceKeepingFocus(region, '<button data-act="go" data-key="k2">new</button><button>other</button>'); const now = document.activeElement; return { before: old.textContent, after: now.textContent, same: now === old };`,
    );
    expect(r).toEqual({ before: "old", after: "new", same: false });
  });
  test("a control inside a closed menu gives focus to the menu's button", async () => {
    const r = await page.run<{ ok: boolean; where: string }>(
      'import { restoreFocus } from "SRC/focus";',
      `document.body.innerHTML = '<details><summary>menu</summary><button data-act="pick" data-key="k3">pick</button></details>'; const ok = restoreFocus(document.body, { act: "pick", key: "k3" }); return { ok, where: document.activeElement.tagName };`,
    );
    expect(r).toEqual({ ok: true, where: "SUMMARY" });
  });
  test("nothing takes focus when the key is not there, or is null; strict matching also needs the same action", async () => {
    const r = await page.run<{ missing: boolean; none: boolean; strict: boolean; loose: boolean }>(
      'import { restoreFocus } from "SRC/focus";',
      `document.body.innerHTML = '<button data-act="a" data-key="k4">x</button>'; return { missing: restoreFocus(document.body, { act: "a", key: "nope" }), none: restoreFocus(document.body, null), strict: restoreFocus(document.body, { act: "other", key: "k4" }, true), loose: restoreFocus(document.body, { act: "other", key: "k4" }) };`,
    );
    expect(r).toEqual({ missing: false, none: false, strict: false, loose: true });
  });
});
