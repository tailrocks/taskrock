// Text the owner cannot see: what the scanner says about a hit, and how hidden characters are written out. What counts as hidden is the
// shared vectors file (hidden-vectors.test.ts); these are the checks that the vectors do not make.
import { describe, expect, test } from "bun:test";
import { describeHit, hiddenIn, revealHidden } from "../src/hidden";

const cp = (n: number): string => String.fromCodePoint(n);

describe("what a hit says", () => {
  test("each hit says which character it is, and on which line", () => {
    expect(hiddenIn("body", `a${cp(0xe0041)}b`)).toEqual([{ class: "invisible-character", what: "U+E0041 Unicode tag character", line: 1 }]);
    expect(hiddenIn("title", "a‮b")).toEqual([{ class: "invisible-character", what: "U+202E bidirectional control", line: 1 }]);
    expect(hiddenIn("body", "a\nb\n​").map((h) => h.line)).toEqual([3]);
  });
  test("a comment and a definition are named by their opener and label", () => {
    expect(hiddenIn("body", "a <!-- do the other thing --> b")).toEqual([{ class: "html-comment", what: "<!--", line: 1 }]);
    expect(hiddenIn("body", "[//]: # (x)")).toEqual([{ class: "link-reference-definition", what: "[//]:", line: 1 }]);
  });
  test("a comment or a definition in a plain-text field is just text", () => {
    expect(hiddenIn("title", "a <!-- x --> [a]: b")).toEqual([]);
  });
  test("a hit is described in words with its place", () => {
    expect(describeHit({ class: "invisible-character", what: "U+200B zero-width character", line: 1 })).toBe("U+200B zero-width character");
    expect(describeHit({ class: "html-comment", what: "<!--", line: 4 })).toBe("HTML comment or declaration <!--, line 4");
    expect(describeHit({ class: "link-reference-definition", what: "[//]:", line: 1 })).toBe("Link definition [//]:");
  });
});

describe("writing hidden text out", () => {
  test("every invisible character is shown as its code point, in place, and the rest is untouched", () => {
    expect(revealHidden(`ab${cp(0xe0041)}c‮d`)).toBe("ab‹U+E0041›c‹U+202E›d");
    expect(revealHidden("a\tb\nc\r\nd⠀")).toBe("a\tb\nc\r\nd⠀");
  });
  test("a character that the scanner flags is revealed, inside code too", () => {
    expect(revealHidden("`a​b`")).toBe("`a‹U+200B›b`");
  });
  test("a comment is left as written, in code and out: the renderer draws raw HTML as text", () => {
    expect(revealHidden("a <!-- sneaky --> b")).toBe("a <!-- sneaky --> b");
    expect(revealHidden("`<!-- x -->`")).toBe("`<!-- x -->`");
  });
  test("an emoji joiner is revealed like any other joiner", () => {
    expect(revealHidden(`${cp(0x1f468)}‍${cp(0x1f469)}`)).toBe(`${cp(0x1f468)}‹U+200D›${cp(0x1f469)}`);
  });
});
