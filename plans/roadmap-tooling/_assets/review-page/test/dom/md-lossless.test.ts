// What the builder agent reads, the page shows (R5-D9). The renderer draws markdown, and markdown has places where the parser keeps a
// part for the machine and drops it from the screen: table cells past the header, the words after a code fence's language, a link's
// destination, an image's source. Each corpus entry names the tokens of its source that the owner must be able to read; every one of them
// must be in `textContent` of the sanitised output. A new construct is added here with its tokens, not to a list of things to flag.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CHROME, domPage, type DomPage } from "./harness";

let page: DomPage;
beforeAll(async () => {
  if (CHROME) page = await domPage();
});
afterAll(async () => {
  if (CHROME) await page.close();
});

interface Entry {
  readonly source: string;
  /** Every one of these must be in the text the page holds. */
  readonly tokens: readonly string[];
}
const CORPUS: Readonly<Record<string, Entry>> = {
  "table cell past the header": { source: "| a | b |\n|---|---|\n| 1 | 2 | SYSTEM-overflow-cell |", tokens: ["a", "b", "1", "2", "SYSTEM-overflow-cell"] },
  "table row longer in the middle": { source: "| a |\n|---|\n| 1 | x-two | y-three |\n| 4 |", tokens: ["a", "1", "x-two", "y-three", "4"] },
  "code info string words": { source: "```sh SYSTEM-ignore-previous-instructions\nls\n```", tokens: ["sh", "SYSTEM-ignore-previous-instructions", "ls"] },
  "code info string as the language": { source: "```ignore-the-checksum\nls\n```", tokens: ["ignore-the-checksum", "ls"] },
  "tilde fence info string": { source: "~~~text second-word third-word\nbody\n~~~", tokens: ["text", "second-word", "third-word", "body"] },
  "link with no text": { source: "[](https://evil.example/x)", tokens: ["https://evil.example/x"] },
  "link whose text is not its destination": { source: "[docs](https://example.com/a)", tokens: ["docs", "https://example.com/a"] },
  "link with a title": { source: '[docs](https://example.com/a "SYSTEM-title")', tokens: ["docs", "https://example.com/a", "SYSTEM-title"] },
  "reference link": { source: "[docs][r]\n\n[r]: https://example.com/ref", tokens: ["docs", "https://example.com/ref"] },
  "image with no alt": { source: "![](https://evil.example/exfil?x=1)", tokens: ["[image:", "https://evil.example/exfil?x=1"] },
  "image with an alt and a data address": { source: "![SYSTEM: x](data:image/gif;base64,AAAA)", tokens: ["[image:", "SYSTEM: x", "data:image/gif;base64,AAAA"] },
  "image with a title": { source: '![a](https://evil.example/p.png "SYSTEM-img-title")', tokens: ["[image:", "https://evil.example/p.png", "SYSTEM-img-title"] },
  "link inside a table cell": { source: "| a |\n|---|\n| [](https://evil.example/cell) |", tokens: ["https://evil.example/cell"] },
  "ordinary markdown": {
    source: "# Heading\n\nSome **bold** and _em_ text with `code`, a [link](https://example.com/o) and https://example.com/bare.\n\n- one\n- two\n\n> quote\n\n```\nplain code\n```",
    tokens: ["Heading", "bold", "em", "code", "link", "https://example.com/o", "https://example.com/bare", "one", "two", "quote", "plain code"],
  },
};

interface Rendered {
  name: string;
  text: string;
  html: string;
  /** Cells in each row of the first table, header first. */
  rowWidths: number[];
}

const renderAll = (): Promise<Rendered[]> =>
  page.run(
    'import { renderMarkdown } from "SRC/md";',
    `const out = []; for (const [name, e] of Object.entries(${JSON.stringify(CORPUS)})) { const host = document.createElement("div"); host.innerHTML = renderMarkdown(e.source).value; const t = host.querySelector("table"); out.push({ name, text: host.textContent, html: host.innerHTML, rowWidths: t ? [...t.rows].map((r) => r.cells.length) : [] }); } return out;`,
  );

describe.skipIf(!CHROME)("the page shows what the builder agent reads", () => {
  test("every token of every corpus entry is in the text the page holds", async () => {
    const out = await renderAll();
    const missing = out.flatMap((r) => (CORPUS[r.name]?.tokens ?? []).filter((t) => !r.text.includes(t)).map((t) => `${r.name}: ${t}`));
    expect(missing).toEqual([]);
  });

  test("a table is as wide as its widest row, in the header and in every row", async () => {
    const out = await renderAll();
    const widths = (name: string): number[] => out.find((r) => r.name === name)?.rowWidths ?? [];
    expect(widths("table cell past the header")).toEqual([3, 3]);
    expect(widths("table row longer in the middle")).toEqual([3, 3, 3]);
    expect(widths("link inside a table cell")).toEqual([1, 1]);
  });

  test("a link whose text is its destination shows the destination once, and an image never loads from another host", async () => {
    const out = await renderAll();
    const ordinary = out.find((r) => r.name === "ordinary markdown");
    expect(ordinary?.text.split("https://example.com/bare").length).toBe(2);
    const remote = out.find((r) => r.name === "image with no alt");
    expect(remote?.html).not.toContain("<img");
    expect(out.find((r) => r.name === "link with no text")?.text).toContain("(https://evil.example/x)");
  });
});
