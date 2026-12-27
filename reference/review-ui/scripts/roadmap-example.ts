import type { Item, Report } from "../src/roadmap/model";

const shops = ["Letterpress", "Binding", "Paper", "Ink", "Illustration", "Photography", "Type", "Editing", "Catalog", "Packing", "Delivery", "Exhibition"];
const jobs = ["Proof the cover", "Check the spine", "Match the stock", "Approve the swatches", "Trace the linework", "Check the crop",
  "Set the captions", "Review the index", "Count the pages", "Wrap the sample", "Confirm the pickup", "Hang the prints"];
const first = Date.parse("2027-02-09T00:00:00+07:00");
const time = (day: number, hour = 12) => new Date(first + (day * 24 + hour) * 3600000).toISOString();
const plan = { id:"edition-fair", zone:"Asia/Bangkok", cutoff:time(14), body:"Publish the spring print collection." };

function item(type: Item["type"], key: string, title: string, shop: number): Item {
  return {
    id:`${plan.id}/${key}`, key, type, title, body:`## Outcome\n${title}.\n\n## Done when\n- [ ] The workshop signs off the proof.\n`,
    source:{file:`items/${key}.md`,line:2}, repo:`paper-mill/${shops[shop]!.toLowerCase()}`, repos:[],
    owners:[`person:${shops[shop]!.toLowerCase()}-lead`], routing:{}, status:"in-work", confidence:"on-schedule",
    deadline:null, late:false, hold:null, moves:[], seen:null, evidence:null, parent:null, tracks:null, milestone:null,
    blocked_by:[], blocks:[], waiting_on:[],
  };
}

const projects = shops.map((shop,n) => item("Project",`P-${n+1}`,shop,n));
const goals = Array.from({length:18},(_,n) => {
  const goal = item("Milestone",`M-${n+1}`,`Edition ${n+1} ready to collect`,n%12);
  goal.parent = projects[n%12]!.key;
  goal.deadline = time(n,17);
  if (n >= 10) {
    goal.status = "done";
    goal.evidence = "witnessed";
    goal.seen = { by:"person:editor", at:time(-1,17), proof:"The collection receipt is in the ledger." };
    goal.body = goal.body.replace("[ ]","[x]");
  } else if (n < 3) goal.confidence = "at-risk";
  return goal;
});
const tasks = Array.from({length:200},(_,n) => {
  const edition = n < 120 ? Math.floor(n/12) : 10 + Math.floor((n-120)/10);
  const title = n === 35 ? "Approve the exhibition proofs" : `${jobs[n%12]} for edition ${edition+1}`;
  const issue = item("Task",`T-${n+1}`,title,n%12);
  issue.parent = projects[n%12]!.key;
  issue.milestone = goals[edition]!.key;
  issue.status = n < 35 ? "blocked" : n < 60 ? "in-work" : n < 110 ? "planned" : "done";
  issue.deadline = n < 10 ? time(0, n+2) : n < 50 ? time(1, 8+n%12) : n < 105 ? time(2+n%17) : null;
  issue.late = n < 10;
  if (n < 35) {
    const k = n < 14 ? 36 : 37 + n%5;
    issue.blocked_by = issue.waiting_on = [`T-${k}`];
    issue.confidence = "at-risk";
  }
  if (n >= 110) {
    issue.evidence = "witnessed";
    issue.seen = { by:"person:editor", at:time(-1-n%9), proof:"The signed proof is in the workshop ledger." };
    issue.body = issue.body.replace("[ ]","[x]");
  }
  if (n === 199) {
    issue.evidence = "legacy";
    issue.seen = { by:"legacy:unknown", at:time(-1), proof:"The archive lists a completion date only." };
    issue.body += "\n## Notes\n\n" + "版".repeat(400) + " **proof** \u200B </pre><script>invalid()</script>\n";
  }
  return issue;
});
for (const task of tasks) for (const key of task.waiting_on) tasks.find(t=>t.key===key)!.blocks.push(task.key);
function counts(items: Item[]) {
  const total = (status: Item["status"]) => items.filter(i => i.status === status).length;
  return {items:items.length, planned:total("planned"), in_work:total("in-work"), blocked:total("blocked"),
    done:total("done"), late:items.filter(i => i.late).length};
}
export const edition: Report = {
  schema_version:2, complete:true, plan, items:[...projects,...goals,...tasks],
  evaluated_at_unix_seconds:Date.parse(time(0,13))/1000, evaluated_at_subsec_nanos:0, history:"unavailable",
  counts:{by_type:{Project:counts(projects), Epic:counts([]), Task:counts(tasks), Milestone:counts(goals)}},
};
if (import.meta.main) console.log(JSON.stringify(edition));
