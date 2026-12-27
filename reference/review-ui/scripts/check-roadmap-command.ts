import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { $ } from "bun";
import { launch, viewport } from "./cdp";

const plan = await mkdtemp(join(tmpdir(), "taskrock-roadmap-"));
try {
  await cp(join(import.meta.dir, "../../../crates/taskrock/fixtures/plan-markdown/print-shop"), plan, { recursive: true });
  const header = join(plan, "PLAN.md");
  await writeFile(header, (await readFile(header, "utf8")).replace("Asia/Bangkok", "Factory")
    .replace("12:00:00+07:00", "06:59:60+07:00"));
  const fold = join(plan, "items/press/T-Fold.md");
  await writeFile(fold, (await readFile(fold, "utf8")).replace("\n+++",
    '\n[engines.linear]\nissue = "PRINT-17"\n+++'));
  const milestone = join(plan, "items/shop/M-Sample.md");
  const reason = "Match the new print delivery";
  const move = `moves = [{from="unscheduled", to="2027-02-09T12:00:00+07:00", at="2027-02-08T09:00:00+07:00", by="person:editor", reason="${reason}"}]`;
  await writeFile(milestone, (await readFile(milestone, "utf8")).replace("\n+++", `\n${move}\n+++`));
  const taskPath = "items/shop/T-Count.md";
  const task = join(plan, taskPath);
  const validTask = await readFile(task, "utf8");
  await writeFile(task, validTask.replace(/^\+\+\+/, "broken front matter"));
  await $`git -C ${plan} init --quiet`;
  await $`git -C ${plan} add .`;
  await $`git -C ${plan} -c user.name=Tester -c user.email=tester@example.com -c commit.gpgsign=false commit --quiet -m baseline`;
  await writeFile(task, validTask);
  await $`git -C ${plan} add .`;
  await $`git -C ${plan} -c user.name=Tester -c user.email=tester@example.com -c commit.gpgsign=false commit --quiet -m repair`;
  const definition = "[//]: # (Keep the <proof> & receipt)";
  const note = "proof版".repeat(800);
  await appendFile(fold,
    `\n${definition}\n\n[copy]: # (Second note)\n\n## Notes\nEarlier deadline unknown. **Printed** ${note}\u200b\n`);
  const command = await $`cargo run --quiet --locked -p taskrock -- roadmap ${plan}`.quiet();
  assert.match(command.stderr.toString(), /items\/shop\/T-Count\.md:\d+ \[history-read\] warning:/);
  const output = join(plan, "ROADMAP.html");
  const page = await readFile(output, "utf8");
  const b = await launch();
  try {
    await viewport(b, 390, "light", 844);
    await b.send("Network.enable");
    await b.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await b.send("Page.navigate", { url: pathToFileURL(output).href });
    await b.waitFor("document.documentElement?.classList.contains('ready')");
    const encoded = page.split('<pre id="report">')[1]?.split("</pre>")[0];
    assert.ok(encoded);
    const report = encoded.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'").replaceAll("&amp;", "&");
    const digest = createHash("sha256").update(report).digest("hex");
    assert.ok(page.includes(`<!-- Report v2 SHA-256 ${digest} -->`));
    assert.equal(JSON.parse(report).history, "incomplete");
    assert.equal(await b.evaluate("document.querySelector('.history-notice')?.textContent"),
      `History incomplete. Could not compare: ${taskPath}.`);
    assert.equal(await b.evaluate("document.querySelector('.time-notice')?.innerText.includes('UTC')"), true);
    assert.equal(await b.evaluate("document.querySelector('.intro')?.innerText.includes('00:00')"), true);
    await b.mouseClick('.overview .entry h3 a[href$="/T-Fold"]');
    await b.waitFor("!!document.querySelector('.view:not([hidden]) .markdown-body')");
    const body = await b.evaluate("document.querySelector('.view:not([hidden]) .description').innerText");
    assert.ok(typeof body === "string" && body.includes("Link definition [//]:") &&
      body.includes(definition) && body.includes("[copy]: # (Second note)"));
    assert.ok(body.includes("Not supported: linear"));
    assert.ok(body.includes("Earlier deadline unknown. Printed") && body.includes(note + "‹U+200B›"));
    assert.equal(await b.evaluate("!!document.querySelector('.markdown-body proof')"), false);
    assert.equal(await b.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
    await b.evaluate("location.hash = '#/issue/paper-fair/M-Sample'");
    await b.waitFor("!!document.querySelector('.view:not([hidden]) .timeline article')");
    const timeline = await b.evaluate("document.querySelector('.view:not([hidden]) .timeline')?.textContent");
    assert.ok(typeof timeline === "string" && timeline.includes(reason));
    await viewport(b, 1440, "dark", 900);
    assert.equal(await b.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
    assert.deepEqual(b.problems, []);
    console.log("Opened the CLI snapshot offline with incomplete history, an unsupported engine, UTC fallback and literal Markdown definitions. Verified its digest.");
  } finally {
    await b.close();
  }
} finally {
  await rm(plan, {recursive: true, force: true});
}
