import { strict as assert } from "node:assert";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Report } from "../src/roadmap/model";
import { launch, viewport } from "./cdp";

const [file, large, out] = Bun.argv.slice(2);
if (!file || !large) throw new Error("Usage: bun scripts/check-roadmap.ts ROADMAP.html LARGE.html [screenshot-folder]");
function expectedCompletions(report: Report) {
  const timeZone = report.plan.zone;
  const day = new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" });
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  return report.items.filter(i => i.type === "Task" && i.status === "done").map(i => {
    assert.ok(i.seen, i.key);
    const at = new Date(i.seen.at);
    return { key: i.key, at, text: `Done ${day.format(at)} · ${time.format(at)}` };
  }).sort((a, b) => b.at.getTime() - a.at.getTime()).map(i => [i.key, i.text]);
}

const done = expectedCompletions(await Bun.file(join(import.meta.dir, "../dist/edition.json")).json());
assert.equal(done.length, 90);
let url = "";
const b = await launch();
const requests: string[] = [];
const visible = ".view:not([hidden])";
const check = async (condition: string) => assert.equal(await b.evaluate(condition), true, `${b.label} · ${condition} · ${b.problems}`);
async function checkCompletions(start = 0, end = done.length) {
  const actual = await b.evaluate(`[...document.querySelectorAll('${visible} .entry[data-status=done]')]
    .map(row => [row.dataset.key, row.querySelector('.due').innerText.trim()])`);
  assert.deepEqual(actual, done.slice(start, end), `${b.label} · completed tasks in plan time`);
}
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
for (const big of [true,false]) {
    url = pathToFileURL(resolve(big ? large : file)).href;
    await b.send("Page.navigate", { url });
    await b.waitFor(`location.href===${JSON.stringify(url)} && document.documentElement?.classList.contains('ready')`);
    await at("overview");
    const counters = (keys: string[]) => keys.map(k => `document.querySelector('.slices [data-filter="${k}"] .Counter').textContent`).join(",");
    await check(`[${counters(["blocked","in-work","planned","done","late","tomorrow"])}].join() === "${big ? '35,25,50,90,10,40' : '1,1,0,0,1,0'}"`);
    await check(`document.querySelector('.slices h2 .Counter').textContent === '${big ? 200 : 2}'`);
    const first = big ? "Approve the exhibition proofs" : "Expose the page count";
    const delayed = big ? "Proof the cover for edition 1" : "Fold a sample";
    const search = async (term: string, key: string) => {
      await b.send("Input.dispatchKeyEvent", { type:"rawKeyDown", key:"/", code:"Slash" });
      await b.send("Input.insertText", { text: term });
      await check(`document.querySelector('${visible} .all-matches').innerText === 'Show 1 match in all states'`);
      await b.mouseClick(`${visible} .all-matches`);
      await b.waitFor(`!!document.querySelector('${visible} [data-key="${key}"]')`);
      await check(`document.querySelector('${visible} input').value === '${term}' && document.querySelectorAll('${visible} [data-key]').length === 1`);
    };
    await b.evaluate(`document.querySelector('${visible} select[name=state]').focus()`);
    await search(big ? "T-36" : "count", big ? "T-36" : "T-Count");
    await b.mouseClick("nav a[href='#/tasks']");
    await at("tasks");
    if (big) await search("T-150", "T-150");
    const routes = {
      overview:"overview", project:big ? "project/P-1" : "project/P-Press",
      task:big ? "issue/edition-fair/T-36" : "issue/paper-fair/T-Count",
      tasks:"tasks", projects:"projects", milestones:"milestones",
      board:"overview?layout=board",roadmap:"overview?layout=roadmap",blockers:"blockers",
    };
    for (const width of [390,1440,2560,320,1208]) {
      for (const theme of ["light","dark","dark_dimmed"] as const) {
        b.label = `${big ? "large" : "print"}-${width}-${theme}`;
        await viewport(b,width,theme === "light" ? "light" : "dark",width < 700 ? 844 : width > 1800 ? 1440 : 900);
        await b.mouseClick(`button[data-theme=${theme}]`);
        await check(`document.documentElement.dataset.theme === '${theme}'`);
        for (const [name,hash] of Object.entries(routes)) {
          await b.evaluate(`location.hash = '#/${hash}'`);
          await at(hash.split("?")[0]!);
          if (name === "board" || name === "roadmap") await b.waitFor(`!!document.querySelector('${visible} .directory[data-layout=${name}]')`);
          await check("document.documentElement.scrollWidth <= innerWidth");
          if (name === "overview") {
            await check(`[...document.querySelectorAll('.slices div:first-of-type a, .next a, .overview .entry:first-child .needs a')].every(el=>el.getBoundingClientRect().bottom < innerHeight && el.getBoundingClientRect().height > 0)`);
            await check(`document.querySelector('.overview .entry .needs a').textContent === '${first}' && document.querySelector('.next a').textContent === '${first}'`);
            await check(`document.querySelector('.next .late + a').textContent === '${delayed}'`);
            await check(`document.querySelector('.slices [data-filter=tomorrow] .Counter').getBoundingClientRect().height > 0`);
            await check(`!document.querySelector('.overview .entry .assignee').innerText.includes("person:")`);
          }
          if (name === "board" && width <= 800) {
            await check(`[...document.querySelectorAll('.overview .rows section')].every(col => col.clientHeight >= 0.7 * innerHeight)`);
          }
          if (name === "board" && big) {
            await check(`[...document.querySelectorAll('.overview .rows section')].every(col => col.scrollHeight > col.clientHeight && col.clientHeight <= innerHeight && getComputedStyle(col).overflowY === "auto")`);
            await check(`document.querySelector('.overview .rows section:last-child').offsetTop === document.querySelector('.overview .rows section').offsetTop`);
            await checkCompletions();
            await check(`!document.querySelector('.overview [data-status=done]').innerText.includes('—')`);
            if (width < 700) await check(`document.querySelector('.overview .rows').scrollWidth > innerWidth`);
          }
          if (name === "roadmap") {
            await check(`[...document.querySelectorAll('.overview [data-day]')].every((el,n,days) => !n || Number(el.dataset.day) === Number(days[n-1].dataset.day)+1)`);
            await check(`document.querySelector('.overview .axis').innerText.includes('Cutoff Feb ${big ? 23 : 10}')`);
            await check(`Math.abs(document.querySelector('.overview .track').getBoundingClientRect().right -
              document.querySelector('.overview .axis span:last-child').getBoundingClientRect().right) < 1`);
            if (big) await check(`document.querySelector('.overview [data-day="-1"]').innerText.includes('8 milestones')`);
          }
          if (name === "milestones" && big) {
            await check(`[...document.querySelectorAll('[data-list="open"] .Progress span')].some(bar =>
              bar.getBoundingClientRect().width > 0 && bar.getBoundingClientRect().width < bar.parentElement.getBoundingClientRect().width)`);
          }
          if (name === "project" && big) await check(`document.querySelector('${visible} .project-meta details summary').innerText === '16 more'`);
          if (out && [390,1440,2560].includes(width) && (theme !== "dark_dimmed" || width===1440)) {
            await b.screenshot(join(out, `${name}-${b.label}.png`));
          }
        }
      }
    }
    if (big) {
      await check(`document.querySelectorAll('${visible} article').length === 6 && document.querySelector('${visible} h2 a').textContent === '${first}' && document.querySelector('${visible} .IssueLabel').textContent === 'Blocks 14'`);
      await check("document.querySelectorAll('.row.project').length === 12 && document.querySelectorAll('.milestone.row').length === 18");
      await b.mouseClick(`${visible} article summary`);
      await check(`document.querySelectorAll('${visible} article:first-of-type .waiting').length === 14`);
      await b.evaluate("location.hash = '#/issue/edition-fair/M-1'");
      await at("issue/edition-fair/M-1");
      await check("document.querySelector('nav [aria-current=page]').hash === '#/milestones'");
      await b.evaluate("location.hash = '#/issue/edition-fair/T-200'");
      await at("issue/edition-fair/T-200");
      await check(`['Legacy completion','Observer unrecorded','版'.repeat(400),'U+200B','</pre><script>invalid()</script>'].every(s=>document.querySelector('${visible}').innerText.includes(s))`);
      await check("document.documentElement.scrollWidth <= innerWidth");
      await b.evaluate("location.hash = '#/overview?state=done'");
      await at("overview");
      await check(`document.querySelectorAll('.overview .entry').length === 90`);
      await checkCompletions();
      await check(`document.querySelector('.overview option[value=legacy]').innerText.includes('(1)')`);
      await b.mouseClick("nav a[href='#/milestones']");
      await at("milestones");
      await check("document.querySelectorAll('[data-list]:not([hidden]) article').length === 10");
      await b.mouseClick(`${visible} [data-scope=done]`);
      await b.waitFor("document.querySelectorAll('[data-list]:not([hidden]) article').length === 8");
      await check("document.querySelectorAll('[data-list]:not([hidden]) article').length === 8");
      await b.mouseClick("nav a[href='#/tasks']");
      await at("tasks");
      await check(`document.querySelectorAll('${visible} .entry').length === 25 && !document.querySelector('${visible} [data-status=done]')`);
      const allPages = async (state: "open" | "done", count: number, firstKey: number) => {
        const keys: string[] = [];
        for (let page = 1; page <= Math.ceil(count / 25); page++) {
          const link = `${visible} .pagination a[aria-label="Page ${page}"]`;
          if (page > 1) await b.mouseClick(link);
          await b.waitFor(`document.querySelector('${link}')?.getAttribute('aria-current') === 'true'`);
          const batch = await b.evaluate(`[...document.querySelectorAll('${visible} .entry')].map(el => el.dataset.key)`);
          assert.ok(Array.isArray(batch));
          assert.equal(batch.length, Math.min(25, count - keys.length));
          if (state === "done") await checkCompletions(keys.length, keys.length + batch.length);
          keys.push(...batch);
        }
        assert.deepEqual(new Set(keys), new Set(Array.from({length:count},(_,n) => `T-${firstKey+n}`)));
      };
      await allPages("open", 110, 1);
      await b.waitFor(`document.querySelectorAll('${visible} .entry').length === 10`);
      await check(`document.querySelectorAll('${visible} .entry').length === 10`);
      await b.mouseClick(`${visible} [data-filter=done]`);
      await b.waitFor(`document.querySelectorAll('${visible} [data-status=done]').length === 25`);
      await check(`document.querySelectorAll('${visible} [data-status=done]').length === 25`);
      await allPages("done", 90, 111);
      await b.mouseClick(`${visible} .pagination a[aria-label="Page 1"]`);
      await b.waitFor(`document.querySelectorAll('${visible} .entry').length === 25`);
      await b.evaluate(`document.querySelector('${visible} .entry h3 a').focus()`);
      await b.press("ArrowDown");
      await check(`document.activeElement === document.querySelectorAll('${visible} .entry h3 a')[1]`);
      await b.evaluate(`document.querySelector('${visible} .entry:last-child button').focus()`);
      const y = await b.evaluate("scrollY");
      await b.press("Enter");
      await check("!!document.querySelector('dialog[open]')");
      await b.press("Escape");
      await b.waitFor("!document.querySelector('dialog[open]')");
      await check(`scrollY === ${y} && document.activeElement === document.querySelector('${visible} .entry:last-child button')`);
      await b.evaluate("location.hash = '#/tasks?state=&by=status'");
      const blocked = `document.querySelector('${visible} .group')?.innerText === "Blocked · 35"`;
      await b.waitFor(blocked);
      await check(blocked);
      await b.mouseClick(`${visible} .pagination a[aria-label="Page 2"]`);
      await b.waitFor(`document.querySelectorAll('${visible} .group').length === 2`);
      await check(blocked);
      await check(`document.querySelectorAll('${visible} [data-status=blocked]').length === 10`);
      await b.evaluate("location.hash = '#/tasks?state=&q=fair'");
      await b.waitFor(`document.querySelector('${visible} input').value === 'fair'`);
      await check(`!document.querySelector('${visible} .entry') && !document.querySelector('${visible} .empty').hidden`);
      await b.evaluate("location.hash = '#/milestones?state=late'");
      await at("milestones");
      await check(`document.querySelector('${visible} [data-scope=late]').getAttribute('aria-current') === 'true'`);
      await check(`!document.querySelector('${visible} .empty').hidden`);
      await b.mouseClick("nav a[href='#/overview']");
      await at("overview");
      await b.mouseClick(`${visible} [data-filter=tomorrow]`);
      await b.waitFor(`document.querySelectorAll('${visible} .entry').length === 40`);
      await check(`document.querySelectorAll('${visible} .entry').length === 40`);
    }
  }
  await b.mouseClick(`${visible} article summary`);
  await click('a[href$="/T-Fold"]', "issue/paper-fair/T-Fold");
  await click('dl a[href$="/T-Count"]', "issue/paper-fair/T-Count");
  await check("document.querySelector('.view:not([hidden])').innerText.includes('Wait for the fold test')");
  await check("document.querySelector('.view:not([hidden]) .markdown input').disabled");
  await check(`document.querySelector('${visible} .sidebar').innerText.includes('typesetter (agent)')`);
  await b.mouseClick(`${visible} [data-copy]`);
  await check(`document.querySelector('${visible} .copy [role=status]').textContent.startsWith("Copy failed")`);
  await b.evaluate("window.allowCopy = true");
  await b.mouseClick(`${visible} [data-copy]`);
  await check(`window.copiedKey === 'paper-fair/T-Count' && !!document.querySelector('${visible} .copied')`);
  await click('dl a[href$="/T-Fold"]', "issue/paper-fair/T-Fold");
  await b.mouseClick("nav a[href='#/overview']");
  await at("overview");
  await b.mouseClick(`${visible} [data-filter=done]`);
  await b.waitFor(`!document.querySelector('${visible} .empty').hidden`);
  await check(`!document.querySelector('${visible} .empty').hidden`);
  await b.evaluate("location.hash = '#/tasks?state=verified'");
  await at("tasks");
  await check(`document.querySelector('${visible} select[name=state]').value === "verified"`);
  await check(`document.querySelector('${visible} .empty').hidden === false`);
  await b.mouseClick("nav a[href='#/overview']");
  await at("overview");
  await b.mouseClick(`${visible} [data-filter=late]`);
  await b.waitFor(`document.querySelector('${visible} select[name=state]').value === "late"`);
  await check(`document.querySelectorAll('${visible} [data-key]').length === 1`);
  await b.mouseClick(`${visible} button[type=reset]`);
  await check(`document.querySelectorAll('${visible} [data-key]').length === 2`);
  await b.send("Input.dispatchKeyEvent", { type:"rawKeyDown", key:"/", code:"Slash" });
  await check(`document.activeElement === document.querySelector('${visible} input')`);
  await b.send("Input.insertText", { text: "count" });
  await b.press("Enter");
  await at("issue/paper-fair/T-Count");
  await b.evaluate("history.back()");
  await at("overview");
  await check(`document.querySelector('${visible} input').value === 'count' && document.querySelectorAll('${visible} [data-key]').length === 1`);
  await b.evaluate("document.documentElement.classList.remove('ready')");
  await b.send("Page.reload");
  await b.waitFor("document.documentElement?.classList.contains('ready')");
  await at("overview");
  await check(`document.querySelector('${visible} input').value === 'count'`);
  await b.mouseClick(`${visible} button[type=reset]`);
  await check(`document.querySelectorAll('${visible} [data-key]').length === 2`);
  await b.mouseClick(`${visible} [data-select="T-Fold"]`);
  await check(`!!document.querySelector('${visible} [data-info="T-Fold"]:not([hidden])')`);
  await b.press("Escape");
  await b.waitFor("!document.querySelector('dialog[open]')");
  await b.mouseClick('nav a[href="#/projects"]');
  await at("projects");
  await b.evaluate("location.hash = '#/milestones?state=late'");
  await at("milestones");
  await check(`document.querySelectorAll('${visible} [data-list]:not([hidden]) article:not([hidden]) .late').length === 1`);
  await check(`document.querySelector('${visible} [aria-current=true]').dataset.scope === "late"`);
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
