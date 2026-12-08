// Tests of the reference scanner of the hidden-text contract. Run: bun test plans/roadmap-tooling/_spec
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FIELDS, ROWS, build, render, scan, type Row } from "./hidden-text-ref";

const file = readFileSync(resolve(import.meta.dir, "hidden-text-vectors.json"), "utf8");
const rows = (JSON.parse(file) as { rows: Row[] }).rows;
const byName = (name: string): Row => {
  const found = rows.find((r) => r.name === name);
  if (!found) throw new Error(`no vector row ${name}`);
  return found;
};

test("vectors_regenerate_identically", () => {
  expect(render()).toBe(file);
  expect(JSON.parse(file)).toEqual(JSON.parse(JSON.stringify(build())));
});

test("the_scanner_gives_the_expected_hits_for_every_row", () => {
  expect(rows.length).toBeGreaterThanOrEqual(150);
  for (const r of rows) expect({ name: r.name, hits: scan(r.field, r.text) }).toEqual({ name: r.name, hits: r.hits });
});

test("row_names_are_unique_and_fields_are_known", () => {
  expect(new Set(ROWS.map((r) => r.name)).size).toBe(ROWS.length);
  for (const r of ROWS) expect(FIELDS).toContain(r.field);
});

test("the_file_is_ascii_so_an_invisible_character_shows_in_a_diff", () => {
  expect(/[^\x20-\x7e\n]/.test(file)).toBe(false);
});

test("every_hit_is_on_a_line_of_its_text", () => {
  for (const r of rows) for (const h of r.hits) expect(h.line).toBeLessThanOrEqual(r.text.split(/\r\n|\n|\r/).length);
});

const probe = (name: string, cls: string): void => {
  const r = byName(name);
  expect(r.hits.map((h) => h.class)).toEqual([cls]);
};

test("the_reviewers_probes_are_present_with_the_expected_class", () => {
  // data.md D-01: 16 inputs. B4-02, B4-03, B4-04, D-02 and D-03 rows.
  for (const n of ["comment-unclosed", "comment-bogus-bang", "comment-processing-instruction", "comment-cdata"]) probe(n, "html-comment");
  for (const n of ["soft-hyphen", "combining-grapheme-joiner", "arabic-letter-mark", "hangul-choseong-filler", "mongolian-vowel-separator", "left-to-right-mark", "right-to-left-mark", "invisible-times", "hangul-filler", "variation-selector-1", "variation-selector-16", "variation-selector-17"]) probe(`char-${n}-in-body`, "invisible-character");
  for (const n of ["function-application", "invisible-separator", "invisible-plus", "nominal-digit-shapes", "hangul-jungseong-filler", "khmer-inherent-vowel-aq", "mongolian-variation-selector-1", "halfwidth-hangul-filler", "variation-selector-256"]) probe(`char-${n}-in-body`, "invisible-character");
  probe("definition-comment-style", "link-reference-definition");
  for (const n of ["comment-php", "comment-doctype", "comment-cdata"]) probe(n, "html-comment");
  for (const n of ["script", "style", "template", "dialog", "video", "audio", "canvas", "noscript", "input-hidden", "popover", "map-area", "title-attribute"]) expect(byName(`html-${n}-is-text`).hits).toEqual([]);
  for (const n of ["title-bidi-override", "title-zero-width-and-tags", "title-rtl-isolate-zero-width-tag"]) probe(n, "invisible-character");
  expect(byName("title-bidi-override").hits[0]!.what).toBe("U+202E bidirectional control");
  expect(byName("char-tag-latin-a-in-body").hits[0]!.what).toBe("U+E0041 Unicode tag character");
  expect(byName("char-zero-width-space-in-body").hits[0]!.what).toBe("U+200B zero-width character");
  expect(byName("char-soft-hyphen-in-body").hits[0]!.what).toBe("U+00AD invisible character");
  expect(byName("milestone-zero-width").field).toBe("milestone");
});

test("the_cases_the_spec_names_are_present", () => {
  expect(byName("comment-the-quality-sentence-in-backticks").hits).toEqual([]);
  expect(byName("comment-the-quality-sentence-with-a-zero-width-space-in-a-span").hits.length).toBe(1);
  expect(byName("zwj-between-emoji").hits.length).toBe(1);
  expect(byName("comment-the-apply-marker").hits).toEqual([]);
  expect(byName("comment-in-fence").hits).toEqual([]);
  for (const n of ["clean-accent", "clean-arrow", "clean-warning-sign-without-selector"]) expect(byName(n).hits).toEqual([]);
});

test("a_scanner_that_ignores_the_unclosed_comment_or_the_emoji_exemption_would_fail", () => {
  const closedOnly = (t: string): number => (/<!--[\s\S]*?-->/.test(t) ? 1 : 0);
  expect(closedOnly(byName("comment-unclosed").text)).toBe(0);
  expect(byName("comment-unclosed").hits.length).toBe(1);
  expect(scan("body", "\u{1F468}‍\u{1F4BB}").length).toBe(1);
});

test("an_empty_vectors_file_fails", () => {
  expect(rows.length).toBeGreaterThan(0);
  expect(file.trim()).not.toBe("");
});

test("the_cf_only_rows_and_the_named_non_flags_are_present", () => {
  // R5-33: a scanner without the Cf class, or with a dead exception list, must fail a row.
  const cfOnly = ["arabic-number-sign", "arabic-end-of-ayah", "syriac-abbreviation-mark", "interlinear-annotation-anchor", "kaithi-number-sign", "egyptian-hieroglyph-vertical-joiner"];
  const withoutCf = /[\p{Default_Ignorable_Code_Point}\p{Cc}]/u;
  for (const n of cfOnly) {
    const r = byName(`char-${n}-in-body`);
    expect(r.hits.length).toBe(1);
    const ch = String.fromCodePoint(Number.parseInt(r.hits[0]!.what.slice(2).split(" ")[0]!, 16));
    expect({ n, cf: /\p{Cf}/u.test(ch), di: /\p{Default_Ignorable_Code_Point}/u.test(ch) }).toEqual({ n, cf: true, di: false });
    expect(withoutCf.test(ch)).toBe(false);
  }
  expect(byName("char-arabic-number-sign-in-body").hits).toEqual([{ class: "invisible-character", what: "U+0600 invisible character", line: 1 }]);
  expect(byName("title-arabic-number-sign").hits.length).toBe(1);
  // U+2800 and U+FFFC are in none of the three sets, so no exception list is needed for them.
  for (const cp of [0x2800, 0xfffc]) expect(/[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/u.test(String.fromCodePoint(cp))).toBe(false);
  for (const n of ["clean-braille-blank", "clean-object-replacement", "clean-braille-blank-between-words", "clean-object-replacement-between-words", "title-braille-blank-is-clean", "title-object-replacement-is-clean"]) expect(byName(n).hits).toEqual([]);
});
