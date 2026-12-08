// The save state table: every pair of state and event is listed or throws, and what is listed is what the store does.
import { describe, expect, test } from "bun:test";
import { SAVE_EVENTS, SAVE_STATES, SAVE_TABLE, transition } from "../src/save-state";

describe("the save state table", () => {
  test("every state and event pair is either in the table or throws", () => {
    for (const s of SAVE_STATES) {
      for (const e of SAVE_EVENTS) {
        const listed = SAVE_TABLE[s][e];
        if (listed === undefined) expect(() => transition(s, e)).toThrow(`from "${s}" on "${e}"`);
        else expect(transition(s, e)).toBe(listed);
      }
    }
  });
  test("a save goes typing, queued, saving, saved; the network failing is retried, a refusal is not", () => {
    expect(transition(transition(transition("typing", "flush"), "send"), "landed")).toBe("saved");
    expect(transition("saving", "network-failed")).toBe("failed");
    expect(transition("failed", "retry")).toBe("queued");
    expect(transition("saving", "refused")).toBe("rejected");
    expect(() => transition("rejected", "retry")).toThrow();
    expect(transition("saving", "conflicted")).toBe("conflict");
    expect(transition("conflict", "retry")).toBe("queued");
  });
  test("nothing leaves saved or idle, and nothing goes back to typing", () => {
    for (const e of SAVE_EVENTS) {
      expect(SAVE_TABLE.saved[e]).toBeUndefined();
      expect(SAVE_TABLE.idle[e]).toBeUndefined();
      for (const s of SAVE_STATES) expect(SAVE_TABLE[s][e]).not.toBe("typing");
    }
  });
});
