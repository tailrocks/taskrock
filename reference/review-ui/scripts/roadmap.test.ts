import { expect, test } from "bun:test";
import { join } from "node:path";
import { roadmap } from "../src/roadmap/document";
import { Snapshot, type Report, verified, legacy } from "../src/roadmap/model";

const read = (name: string) => Bun.file(join(import.meta.dir, "..", name)).text();
const shell = await read("dist/template.html");
const shop: Report = JSON.parse(await read("../../crates/taskrock/fixtures/plan-markdown/print-shop.json"));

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

test("an unrecorded observer counts toward completion only", async () => {
  const report = new Snapshot(JSON.parse(await read("dist/edition.json")));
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
