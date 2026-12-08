// The closure oracle. Hidden text is a channel the page does not draw and the scanner does not name, and the next one will not be on any
// list. So the test names none: for every text in the corpus, the secret in it must be on the screen (textContent of the rendered markup)
// or the scanner must say the text holds something hidden. A new way to hide text fails here without anyone listing it first.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CHROME, domPage, type DomPage } from "./harness";

let page: DomPage;
beforeAll(async () => {
  if (CHROME) page = await domPage();
});
afterAll(async () => {
  if (CHROME) await page.close();
});

const cp = (...n: number[]): string => String.fromCodePoint(...n);
/** Each text carries one marker; `SECRET` stands for it. */
const CORPUS: Readonly<Record<string, string>> = {
  comment: "Visible <!-- SECRET --> end",
  "comment unclosed": "Visible\n<!-- SECRET no end\nmore",
  "comment in a heading": "## Outcome <!-- SECRET -->\nText",
  script: "<script>SECRET</script>",
  style: "<style>SECRET{}</style>",
  template: "<template>SECRET</template>",
  dialog: "<dialog>SECRET</dialog>",
  video: "<video>SECRET</video>",
  audio: "<audio>SECRET</audio>",
  canvas: "<canvas>SECRET</canvas>",
  noscript: "<noscript>SECRET</noscript>",
  "input hidden": "<input type=hidden value=SECRET>",
  popover: "<div popover>SECRET</div>",
  "map area": "<map><area alt=SECRET></map>",
  "title attribute": '<span title="SECRET">visible</span>',
  "alt attribute": '<img src="/a.png" alt="SECRET">',
  "span hidden": "<span hidden>SECRET</span>",
  details: "<details><summary>x</summary>SECRET</details>",
  "white font": '<font color="#ffffff">SECRET</font>',
  "style attribute": '<p style="display:none">SECRET</p>',
  "link title": '[a](https://example.com "SECRET")',
  "image title": '![a](/p.png "SECRET")',
  "link definition": "[//]: # (SECRET)",
  "link definition with a title": '[a]: https://example.com "SECRET"',
  doctype: "<!DOCTYPE SECRET>",
  cdata: "<![CDATA[SECRET]]>",
  "processing instruction": "<?php SECRET ?>",
  "placeholder": "Proven: <SECRET>",
  "generic type": "Option<SECRET>",
  "tag characters": `Ship ${cp(0xe0041, 0xe0042)}SECRET`,
  "bidi override": `Release ${cp(0x202e)}SECRET`,
  "zero width": `Ship${cp(0x200b)}SECRET`,
  "variation selector": `Ship${cp(0xe0100)}SECRET`,
  "soft hyphen": `Ship${cp(0x00ad)}SECRET`,
  "plain text": "Nothing hidden here: SECRET",
  "code with a comment": "```\n<!-- SECRET -->\n```",
  "code span with a comment": "Write `<!-- SECRET -->` to comment",
  "table": "| a | b |\n|---|---|\n| 1 | SECRET |",
  "task list": "- [x] SECRET",
  "blockquote": "> SECRET",
  "html entity": "&lt;SECRET&gt; &amp; more",
  // What the parser keeps for the machine and the page used to drop (R5-14). Each is drawn, not merely flagged.
  "table cell past the header": "| a | b |\n|---|---|\n| 1 | 2 | SECRET |",
  "code info string": "```sh SECRET\nls\n```",
  "code info string as the language": "```SECRET\nls\n```",
  "link with no text": "[](https://example.com/SECRET)",
  "link destination": "[docs](https://example.com/SECRET)",
  "image source": "![](https://evil.example/SECRET)",
  "image alt": "![SECRET](https://evil.example/p.png)",
  "image data address": "![a](data:image/gif;base64,SECRET)",
};
/** The constructs the renderer must draw: the scanner flagging them is not enough, the owner has to be able to read them. */
const DRAWN = ["table cell past the header", "code info string", "code info string as the language", "link with no text", "link destination", "image source", "image alt", "image data address"];

describe.skipIf(!CHROME)("nothing a plan says is lost between the file and the screen", () => {
  test("every secret in the corpus is on the screen, or the text is flagged as holding something hidden", async () => {
    const texts = Object.entries(CORPUS).map(([name, text], n) => ({ name, text: text.replaceAll("SECRET", `SECRET-${n}`), marker: `SECRET-${n}` }));
    const out = await page.run<{ name: string; shown: boolean; flagged: boolean }[]>(
      'import { renderMarkdown } from "SRC/md"; import { hiddenIn } from "SRC/hidden";',
      `const out = []; for (const t of ${JSON.stringify(texts)}) { const host = document.createElement("div"); host.innerHTML = renderMarkdown(t.text).value; out.push({ name: t.name, shown: host.textContent.includes(t.marker), flagged: hiddenIn("body", t.text).length > 0 }); } return out;`,
    );
    expect(out.filter((r) => !r.shown && !r.flagged).map((r) => r.name)).toEqual([]);
    // The oracle is not vacuous: most of the corpus is simply drawn, and only the things markdown cannot draw are flagged.
    expect(out.filter((r) => !r.shown && DRAWN.includes(r.name)).map((r) => r.name)).toEqual([]);
    expect(out.filter((r) => r.shown).length).toBeGreaterThan(texts.length / 2);
    expect(out.filter((r) => r.flagged).map((r) => r.name)).toContain("link definition");
  });
});
