// The hidden-text contract (_spec/hidden-text.md): the review page and `taskrock check` must give the
// same hits for the same text. Both read one vectors file; a changed row changes both. This reads the copy in test/data.
import { describe, expect, test } from "bun:test";
import { hiddenIn, type Hit } from "../src/hidden";

interface Row {
  readonly name: string;
  readonly field: string;
  readonly text: string;
  readonly hits: readonly Hit[];
}
interface Vectors {
  readonly class_order: readonly string[];
  readonly fields: readonly string[];
  readonly rows: readonly Row[];
}

const vectors = (await Bun.file(new URL("./data/hidden-text-vectors.json", import.meta.url)).json()) as Vectors;

describe("the shared hidden-text vectors", () => {
  test("the file holds the rows the contract promises", () => {
    expect(vectors.rows.length).toBeGreaterThan(100);
    expect(vectors.class_order).toEqual(["invisible-character", "html-comment", "link-reference-definition"]);
  });
  for (const row of vectors.rows) {
    test(row.name, () => {
      expect(hiddenIn(row.field, row.text)).toEqual(row.hits as Hit[]);
    });
  }
  // R5-33: the format class `\p{Cf}` has members the first rows never reached (U+0600 ARABIC NUMBER SIGN), and two characters that draw a glyph box are not hidden.
  // A rule that drops `\p{Cf}` from the scanner must fail a row, so the rows are named here and cannot be dropped from the file unnoticed.
  const rowFor = (cp: number): Row | undefined => vectors.rows.find((r) => r.field === "body" && [...r.text].includes(String.fromCodePoint(cp)));
  test("the file has a row for a Cf character the first rows missed (U+0600: one hit), and for the two glyph-box characters (U+2800, U+FFFC: none)", () => {
    expect(rowFor(0x0600)?.hits.map((h) => h.class)).toEqual(["invisible-character"]);
    expect(rowFor(0x2800)?.hits).toEqual([]);
    expect(rowFor(0xfffc)?.hits).toEqual([]);
  });
  test("U+0600 is a hit in the scanner itself, whatever the file says", () => {
    expect(hiddenIn("body", `Number${String.fromCodePoint(0x0600)}1`).map((h) => h.what)).toEqual(["U+0600 invisible character"]);
  });
});
