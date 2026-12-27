import { strict as assert } from "node:assert";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { launch, viewport } from "./cdp";

const [file, out] = Bun.argv.slice(2);
if (!file) throw new Error("Usage: bun scripts/check-roadmap.ts ROADMAP.html [screenshot-folder]");
const url = pathToFileURL(resolve(file)).href;
const b = await launch();
const requests: string[] = [];
const visible = ".view:not([hidden])";
const check = async (condition: string) => assert.equal(await b.evaluate(condition), true, `${b.label} · ${condition} · ${b.problems}`);
const at = async (fragment: string) => {
  await b.waitFor(`document.querySelector("${visible}")?.id === "/${fragment}"`);
  await check(`document.querySelector("${visible}")?.id === "/${fragment}"`);
};
async function click(selector: string, target: string) {
  await b.mouseClick(`${visible} ${selector}`);
  await at(target);
}
try {
  b.on("Network.requestWillBeSent", ({ request }) => {
    if (request && typeof request === "object" && "url" in request && String(request.url).split("#")[0] !== url) requests.push(String(request.url));
  });
  await b.send("Network.enable");
  await b.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await b.addInitScript(`Object.defineProperty(navigator, "clipboard", { value: {
    writeText: async text => { if (!window.allowCopy) throw Error("Denied"); window.copiedKey = text; }
  }});`);
  await b.send("Page.navigate", { url });
  await b.waitFor("document.documentElement.classList.contains('ready')");
  await at("overview");
  await check(`document.querySelector('.verified strong').textContent === '0 / 2' && document.querySelector('.late strong').textContent === '1' && document.querySelector('.blocked strong').textContent === '1'`);
  for (const width of [390, 1440, 2560, 320, 1208]) {
    for (const theme of ["light", "dark"] as const) {
      b.label = `${width}-${theme}`;
      await viewport(b, width, theme, width < 700 ? 844 : width > 1800 ? 1440 : 900);
      await b.mouseClick(`button[data-theme=${theme}]`);
      await check(`document.documentElement.dataset.theme === '${theme}'`);
      for (const [name, hash] of Object.entries({
        overview: "overview", project: "project/P-Press", task: "issue/paper-fair/T-Count", blockers: "blockers",
      })) {
        await b.evaluate(`location.hash = '#/${hash}'`);
        await at(hash);
        await check("document.documentElement.scrollWidth <= innerWidth");
        if (name === "overview") await check("document.querySelector('.effect h3').getBoundingClientRect().bottom < innerHeight");
        if (out && [390, 1440, 2560].includes(width)) await b.screenshot(join(out, `${name}-${b.label}.png`));
      }
    }
  }
  await click('a[href$="/T-Fold"]', "issue/paper-fair/T-Fold");
  await click('dl a[href$="/T-Count"]', "issue/paper-fair/T-Count");
  await check("document.querySelector('.view:not([hidden])').innerText.includes('Wait for the fold test')");
  await check("document.querySelector('.view:not([hidden]) .markdown input').disabled");
  await b.mouseClick(`${visible} [data-copy]`);
  await check(`document.querySelector('${visible} .copy [role=status]').textContent.startsWith("Copy failed")`);
  await b.evaluate("window.allowCopy = true");
  await b.mouseClick(`${visible} [data-copy]`);
  await check(`window.copiedKey === 'paper-fair/T-Count' && !!document.querySelector('${visible} .copied')`);
  await click('dl a[href$="/T-Fold"]', "issue/paper-fair/T-Fold");
  await b.mouseClick("nav a[href='#/overview']");
  await at("overview");
  await click(".metric.verified", "tasks");
  await check(`document.querySelector('${visible} select[name=state]').value === "verified"`);
  await check(`document.querySelector('${visible} .empty').hidden === false`);
  await b.mouseClick("nav a[href='#/overview']");
  await at("overview");
  await click(".metric.late", "tasks");
  await check(`document.querySelectorAll('${visible} [data-key]').length === 1`);
  await b.mouseClick(`${visible} button[type=reset]`);
  await check(`document.querySelectorAll('${visible} [data-key]').length === 2`);
  await b.evaluate(`document.querySelector('${visible} input').focus()`);
  await b.send("Input.insertText", { text: "count" });
  await b.press("Enter");
  await at("issue/paper-fair/T-Count");
  await b.evaluate("history.back()");
  await at("tasks");
  await check(`document.querySelector('${visible} input').value === 'count' && document.querySelectorAll('${visible} [data-key]').length === 1`);
  await b.evaluate("document.documentElement.classList.remove('ready')");
  await b.send("Page.reload");
  await b.waitFor("document.documentElement.classList.contains('ready')");
  await at("tasks");
  await check(`document.querySelector('${visible} input').value === 'count'`);
  await b.mouseClick(`${visible} button[type=reset]`);
  await check(`document.querySelectorAll('${visible} [data-key]').length === 2`);
  await b.mouseClick(`${visible} [data-select="T-Fold"]`);
  await check(`!!document.querySelector('${visible} [data-info="T-Fold"]:not([hidden])')`);
  await b.mouseClick('nav a[href="#/projects"]');
  await at("projects");
  await click('a[href="#/project/P-Press"]', "project/P-Press");
  await check(`!!document.querySelector('${visible} a[href$="/M-Sample"]')`);
  await click('.tree a[href*="epic="]', "project/P-Press");
  const selected = `document.querySelector('${visible} .tree a[aria-current=true]').hash.includes('E-Proofs')`;
  await b.waitFor(selected);
  await check(selected);
  await check("location.hash === '#/project/P-Press?epic=E-Proofs'");
  assert.deepEqual(requests, []);
  assert.deepEqual(b.problems, []);
  console.log("Offline overview, projects, task, blockers, both directions, totals, acceptance, filters, keyboard, Back and reload passed. No external requests.");
} finally {
  await b.close();
}
