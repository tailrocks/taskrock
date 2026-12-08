// The sanitiser is the line between a plan's text and the owner's browser: script, handlers, javascript: links, style, forms and remote
// images are inert, and text the owner cannot see is shown or flagged, never hidden.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CHROME, domPage, type DomPage } from "./harness";

let page: DomPage;
beforeAll(async () => {
  if (CHROME) page = await domPage();
});
afterAll(async () => {
  if (CHROME) await page.close();
});
const suite = describe.skipIf(!CHROME);

interface Rendered {
  html: string;
  /** What a person sees of it (innerText of the rendered markup). */
  seen: string;
  /** textContent, the text the page holds whether or not it is drawn. */
  text: string;
  /** The tag of every real element, so a test can tell an element from the same word written as text. */
  tags: string[];
  /** The name of every attribute on every element. */
  attrs: string[];
}

/** The sanitised HTML of each source, and what a person sees of it. */
const render = (sources: readonly string[]): Promise<Rendered[]> =>
  page.run(
    'import { renderMarkdown } from "SRC/md";',
    `const out = []; for (const s of ${JSON.stringify(sources)}) { const html = renderMarkdown(s).value; const host = document.createElement("div"); document.body.append(host); host.innerHTML = html; const els = [...host.querySelectorAll("*")]; out.push({ html, seen: host.innerText, text: host.textContent, tags: els.map((e) => e.localName), attrs: els.flatMap((e) => e.getAttributeNames()) }); host.remove(); } return out;`,
  );

suite("markdown from a plan is inert", () => {
  test("script, event handlers, javascript: links, style, forms, frames and remote images do nothing", async () => {
    const [script, handler, link, style, form, frame, image] = await render([
      "hello <script>window.__pwned = 1</script> world",
      '<img src="x" onerror="window.__pwned = 1"> <a href="#" onclick="window.__pwned = 1">x</a>',
      "[click](javascript:window.__pwned=1)",
      '<p style="position:fixed;inset:0">covers the page</p><style>body{display:none}</style>',
      '<form action="https://evil.example"><input name="q"></form>',
      '<iframe src="https://evil.example"></iframe><object data="x"></object><embed src="x">',
      "![tracker](https://evil.example/pixel.png)",
    ]);
    expect(script?.tags).not.toContain("script");
    expect(handler?.attrs.filter((a) => /^on/.test(a))).toEqual([]);
    expect(handler?.tags).not.toContain("img");
    expect(link?.html).not.toMatch(/href="javascript:/i);
    expect(style?.tags).not.toContain("style");
    expect(style?.attrs).not.toContain("style");
    expect(form?.tags).not.toContain("form");
    expect(frame?.tags.filter((t) => ["iframe", "object", "embed"].includes(t))).toEqual([]);
    expect(image?.tags).not.toContain("img");
    expect(image?.seen).toContain("tracker");
  });
  test("a link opens in a new tab without the opener", async () => {
    const [r] = await render(["[docs](https://example.com/a)"]);
    expect(r?.html).toContain('target="_blank"');
    expect(r?.html).toContain('rel="noopener noreferrer"');
  });
  test("a task list keeps its checkboxes, disabled and labelled", async () => {
    const [r] = await render(["- [x] done\n- [ ] not yet"]);
    expect(r?.html).toContain("disabled");
    expect(r?.html).toContain("Checklist item");
  });
  test("the six ways to hide a line from the owner either show it or are not allowed: comment, hidden span, closed details, tag characters, bidi override, white font", async () => {
    const tag = String.fromCodePoint(0xe0041, 0xe0042);
    const out = await render([
      "visible <!-- secret one --> end",
      'visible <span hidden>secret two</span> end',
      "<details><summary>x</summary>secret three</details>",
      `visible ${tag}secret four end`,
      "visible ‮erutpircs secret five end",
      '<font color="#ffffff">secret six</font>',
    ]);
    const [comment, hiddenSpan, details, tags, bidi, font] = out;
    expect(comment?.seen).toContain("secret one"); // written out as text, so it is read
    expect(comment?.seen).toContain("<!--");
    expect(hiddenSpan?.seen).toContain("secret two");
    expect(details?.seen).toContain("secret three");
    expect(details?.tags).not.toContain("details");
    expect(tags?.html).not.toContain(tag);
    expect(tags?.seen).toContain("‹U+E0041›");
    expect(bidi?.html).not.toContain("‮");
    expect(font?.tags).not.toContain("font");
    expect(font?.attrs).not.toContain("color");
    expect(font?.seen).toContain("secret six");
  });

  test("no attribute outside the allowlist survives: no data-*, class, id, style, title, srcset or aria-*, and raw HTML is read as text", async () => {
    const payloads: Record<string, string> = {
      button: '<button data-act="r-verdict" data-id="x" data-v="approved">SECRET-1 approve</button>',
      tour: '<div class="tour" id="tour">SECRET-2</div>',
      srcset: '<img src="/a.png" srcset="http://evil.example/p.png 2x" alt="SECRET-3">',
      placeholder: "SECRET-4 <reason> and <Option<Kratos>> more",
      script: "<script>x</script> SECRET-5",
      aria: '<a href="/x" aria-label="SECRET-6" data-x="y">go</a>',
      title: '[a](https://example.com/u "SECRET-7") ![b](/p.png "SECRET-8")',
      inline: 'text <span class="bad" style="x" title="SECRET-9">in</span> text',
    };
    const out = await render(Object.values(payloads));
    for (const [i, r] of out.entries()) {
      const name = Object.keys(payloads)[i];
      expect([name, r.attrs.filter((a) => /^(data-|aria-|class$|id$|style$|title$|srcset$|on)/.test(a))]).toEqual([name, []]);
    }
    const byName = Object.fromEntries(Object.keys(payloads).map((k, i) => [k, out[i]]));
    expect(byName.button?.tags).not.toContain("button");
    expect(byName.button?.text).toContain('data-act="r-verdict"');
    expect(byName.placeholder?.text).toContain("<reason>");
    expect(byName.placeholder?.text).toContain("<Option<Kratos>>");
    expect(byName.script?.text).toContain("<script>x</script>");
    expect(byName.title?.text).toContain("SECRET-7");
    expect(byName.title?.text).toContain("SECRET-8");
    expect(byName.inline?.text).toContain('title="SECRET-9"');
  });

  test("a task list gets its classes from the page, not from the text", async () => {
    const [r] = await render(["- [x] done\n- [ ] not yet"]);
    expect(r?.html).toContain("task-list-item");
    expect(r?.html).toContain("contains-task-list");
  });

  test("markdown the parser cannot take is shown as text in a pre, with the reason, instead of throwing", async () => {
    const deep = "> ".repeat(3000) + "SECRET-DEEP";
    const [r] = await render([deep]);
    expect(r?.tags).toContain("pre");
    expect(r?.text).toContain("SECRET-DEEP");
    expect(r?.text).toMatch(/could not be drawn|too deeply/i);
  });
});
