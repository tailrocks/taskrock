import { expect, test } from "bun:test";
import { join } from "node:path";
import { roadmap } from "../src/roadmap/document";
import { Snapshot, type Report, verified, legacy } from "../src/roadmap/model";

const at = Date.parse("2027-02-09T13:00:00+07:00");
const read = (name: string) => Bun.file(join(import.meta.dir, "..", name)).text();
const shell = await read("dist/template.html");
const shop: Report = JSON.parse(await read("data/print-shop.json"));

test("the renderer refuses an incomplete or unknown report and an invalid clock", () => {
  for (const change of [{complete: false}, {schema_version: 999}]) {
    expect(() => roadmap(JSON.stringify({...shop, ...change}), at, shell)).toThrow("complete version");
  }
  expect(() => roadmap(JSON.stringify(shop), NaN, shell)).toThrow("evaluation time");
});

test("a plan cannot close its text container or substitute template markers", () => {
  const body = "</pre><script>invalid()</script> & __AT__ __REPORT__ $&";
  const text = JSON.stringify({...shop, plan:{...shop.plan, body}});
  const page = roadmap(text, at, shell);
  expect(page).toContain("&lt;/pre&gt;&lt;script&gt;invalid()&lt;/script&gt; &amp; __AT__ __REPORT__ $&amp;");
  expect(page).not.toContain("</pre><script>invalid()");
});

test("an unrecorded observer counts toward completion only", async () => {
  const report = new Snapshot(JSON.parse(await read("dist/edition.json")), at);
  expect(report.tasks.filter(verified)).toHaveLength(89);
  expect(report.tasks.filter(legacy).map(item => item.key)).toEqual(["T-200"]);
  expect(report.filters(report.item("T-200"))).toEqual(["done", "legacy"]);
});

test("an open task with a past observation still uses its deadline", () => {
  const snapshot = new Snapshot(shop, at);
  const task = {
    ...snapshot.item("T-Count"),
    seen: { by: "person:editor", at: "2027-02-07T10:00:00+07:00", proof: "Earlier print" },
    deadline: "2027-02-10T18:00:00+07:00",
  };
  expect(snapshot.dayOffset(task)).toBe(1);
  expect(snapshot.dateText(task)).toBe("Feb 10 · 18:00");
  expect(snapshot.filters(task)).toEqual(["in-work", "open", "tomorrow", "week", "past"]);
});
