import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pages } from "../src/roadmap/pages";
import { projects } from "../src/roadmap/overview";
import { projectPage } from "../src/roadmap/directory";
import { edition } from "./roadmap-example";
import { roadmap } from "../src/roadmap/document";
import { Snapshot, type Report, verified, legacy } from "../src/roadmap/model";

const read = (name: string) => Bun.file(join(import.meta.dir, "..", name)).text();
const shell = await read("../../crates/taskrock/src/roadmap/template.html");
const shop: Report = JSON.parse(await read("../../crates/taskrock/fixtures/plan-markdown/print-shop.json"));

test("only the embedded stylesheet and script are allowed", () => {
  expect(shell.includes("unsafe-inline")).toBe(false);
  for (const tag of ["style", "script"]) {
    const source = shell.split(`<${tag}>`)[1]!.split(`</${tag}>`)[0]!;
    const digest = createHash("sha256").update(source).digest("base64");
    expect(shell.includes(`${tag}-src 'sha256-${digest}'`)).toBe(true);
  }
});

test("the renderer refuses an incomplete or unknown report and an invalid clock", () => {
  for (const change of [{complete: false}, {schema_version: 1}, {schema_version: 999}, {history: "incomplete"}]) {
    expect(() => roadmap(JSON.stringify({...shop, ...change}), shell)).toThrow("complete version");
  }
  for (const change of [{evaluated_at_unix_seconds: null}, {evaluated_at_subsec_nanos: -1}, {evaluated_at_subsec_nanos: 1e9}]) {
    expect(() => roadmap(JSON.stringify({...shop, ...change}), shell)).toThrow("evaluation time");
  }
});

test("the report clock and task counts use the reader's scope", () => {
  const s = new Snapshot({...shop, evaluated_at_subsec_nanos: 456789123});
  expect(s.at).toBe(Date.parse("2027-02-09T13:00:00.456+07:00"));
  expect(s.tasks.filter(t => t.late)).toHaveLength(1);
  const due = (fraction: string) => s.filters({...s.item("T-Count"), deadline: `2027-02-10T13:00:00.${fraction}+07:00`});
  expect(due("456789123")).toContain("soon");
  expect(due("456789124")).not.toContain("soon");
  const by_type = {...shop.counts.by_type, Task: {...shop.counts.by_type.Task, blocked: 2}};
  expect(() => new Snapshot({...shop, counts: {by_type}})).toThrow("task counts");
});

test("a plan cannot close its text container or substitute template markers", () => {
  const body = "</pre><script>invalid()</script> & __AT__ __REPORT__ $&";
  const text = JSON.stringify({...shop, plan:{...shop.plan, body}});
  const page = roadmap(text, shell);
  expect(page).toContain("&lt;/pre&gt;&lt;script&gt;invalid()&lt;/script&gt; &amp; __AT__ __REPORT__ $&amp;");
  expect(page).not.toContain("</pre><script>invalid()");
});

test("an unrecorded observer counts toward completion only", () => {
  const report = new Snapshot(edition);
  expect(report.tasks.filter(verified)).toHaveLength(89);
  expect(report.tasks.filter(legacy).map(item => item.key)).toEqual(["T-200"]);
  const old = report.item("T-200");
  expect(report.filters(old)).toEqual(["done", "legacy"]);
  expect(report.filters({...old, seen: {...old.seen!, by: "import"}})).toEqual(["done", "legacy"]);
});

test("an open task with a past observation still uses its deadline", () => {
  const snapshot = new Snapshot(shop);
  const task = {
    ...snapshot.item("T-Count"),
    seen: { by: "person:editor", at: "2027-02-07T10:00:00+07:00", proof: "Earlier print" },
    deadline: "2027-02-10T18:00:00+07:00",
  };
  expect(snapshot.dayOffset(task)).toBe(1);
  expect(snapshot.dateText(task)).toBe("Feb 10 · 18:00");
  expect(snapshot.filters(task)).toEqual(["in-work", "open", "tomorrow", "week", "past"]);
});

test("a browser without the plan zone still renders every view in UTC", () => {
  const s = new Snapshot({...shop, plan: {...shop.plan, zone: "Unknown/Zone"}});
  expect(s.dateText(s.item("T-Count"))).toBe("Feb 9 · 08:00");
  expect(pages(s).value).toContain("Times are shown in UTC");
});

test("second 60 carries into the next minute across the calendar and timeline", () => {
  const report = structuredClone(shop);
  const count = report.items.find(i => i.key === "T-Count")!;
  count.deadline = "2027-02-10T06:59:60.000000001+07:00";
  const s = new Snapshot(report);
  expect(s.dateText(count)).toBe("Feb 10 · 00:00");
  expect(s.dayOffset(count)).toBe(1);
  expect(pages(s).value).toContain("Times are shown in UTC");
  expect(s.filters(count)).toContain("tomorrow");
  count.deadline = "2027-02-10T12:59:60.000000001+07:00";
  expect(s.filters(count)).not.toContain("soon");
  const history = structuredClone(shop);
  history.items.find(i => i.moves.length)!.moves[0]!.at = "2027-02-08T23:59:60Z";
  expect(pages(new Snapshot(history)).value).toContain("on Feb 9 · 00:00");
  const cutoff = new Snapshot({...shop, plan: {...shop.plan, cutoff: "2027-02-09T07:58:60Z"}});
  expect(cutoff.filters(cutoff.item("T-Count"))).toContain("past");
  expect(pages(cutoff).value).toContain("Cutoff Feb 9 · 07:59");
});

test("project risk includes an open at-risk task even before its deadline", () => {
  const s = new Snapshot(structuredClone(shop));
  s.item("T-Count").confidence = "at-risk";
  const project = s.item("P-Print");
  expect(projects(s).value.split('href="#/project/P-Print"')[1]!.split("</article>")[0]).toContain("At risk");
  expect(projectPage(s, project).value).toContain("<strong>At risk</strong>");
});

test("a hold counts without a prerequisite and an epic can stand alone", () => {
  const s = new Snapshot(structuredClone(shop));
  Object.assign(s.item("T-Fold"), {blocked_by: [], waiting_on: [], hold: "Waiting for ink"});
  s.item("T-Count").blocks = [];
  expect(pages(s).value).toContain('Blockers <span class="Counter">1</span>');
  expect(pages(s).value).toContain("Waiting for ink");
  s.item("E-Proofs").parent = null;
  expect(projects(s).value).toContain('href="#/issue/paper-fair/E-Proofs"');
});
