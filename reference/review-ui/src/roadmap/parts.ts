import { html, join, titleHtml, type Raw } from "../html";
import { route, states, type Item, type Snapshot } from "./model";
import { icon } from "./primer";

export const counter = (n: number) => html`<span class="Counter">${n}</span>`;
export const title = (i: Item) => titleHtml(i.title);
export const link = (i: Item) => html`<a href="${route(i)}">${title(i)}</a>`;
export const links = (items: Item[]) => join(items.map(link), ", ");
export const badge = (i: Item) => html`<span class="IssueLabel ${i.status}">${states[i.status]}</span>`;
export const late = (i: Item) => i.late && html`<span class="IssueLabel late">Late</span>`;
const symbols = { blocked: "blocked", done: "issue-closed", planned: "issue-draft", "in-work": "issue-opened" };
const labels = { blocked: "Blocked", done: "Closed", planned: "Draft", "in-work": "Open" };
export const stateIcon = (i: Item) => html`<span class="state-icon ${i.status}" role="img" aria-label="${labels[i.status]}">${icon(symbols[i.status])}</span>`;
export const status = (i: Item) => html`<span class="State ${i.status}">${icon(symbols[i.status])} ${labels[i.status]}</span>`;
export const engineNotes = (i: Item) => i.unsupported_engines?.map(name => html`<p class="muted">Not supported: ${name}</p>`) ?? [];
export const lateDeadline = (s: Snapshot, i: Item) => i.late && html`<span>${late(i)} ${s.when(i.deadline)}</span>`;
export const confidence = (i: Item) => i.confidence === "goal-unproven" ? "No proof yet"
  : i.late || i.status === "blocked" || i.confidence === "at-risk" ? "At risk"
  : i.confidence === "on-schedule" ? "On track" : i.confidence.replaceAll("-", " ");

export function appearance() {
  return html`<div class="switch interactive" role="group" aria-label="Appearance">
    ${["Device", "Light", "Dark", "Dark dimmed"].map((label, n) => html`<button type="button"
      aria-label="${label}" title="${label}" data-theme="${label.toLowerCase().replace(" ", "_")}"
      aria-pressed="${String(!n)}">${icon(["device-desktop", "sun", "moon", "light-bulb"][n]!)}</button>`)}
  </div>`;
}

export function copyValue(value: string) {
  return html`<div class="copy"><code>${value}</code>
    <button class="interactive plain" type="button" data-copy="${value}" aria-label="Copy key">
      ${icon("copy")}${icon("check")}<span role="tooltip">Copy key</span>
    </button><span role="status"></span></div>`;
}

export function select(name: string, label: string, options: Map<string, string>) {
  return html`<select class="form-select" name="${name}" aria-label="${label}"><option value="">${label}</option>
    ${Array.from(options, ([value, text]) => html`<option value="${value}">${text}</option>`)}</select>`;
}

export function relations(s: Snapshot, i: Item): Raw {
  const met = i.blocked_by.filter(k => !i.waiting_on.includes(k)).map(k => s.item(k));
  const tracked = s.milestones.filter(m => m.tracks === i.key);
  const inherited = s.milestones.filter(m => m.tracks && m.waiting_on.includes(i.key) && !i.blocks.includes(m.key));
  const row = (label: string, list: Item[]) => html`<div><dt>${label}</dt><dd>${list.length ? links(list) : "None"}</dd></div>`;
  return html`<dl>${i.parent && row("Parent", [s.item(i.parent)])}
    ${row("Blocked by", i.waiting_on.map(k => s.item(k)))}
    ${i.hold && html`<div><dt>On hold</dt><dd>${i.hold}</dd></div>`}
    ${met.length > 0 && row("Other prerequisites", met)}
    ${row("Blocking", i.blocks.map(k => s.item(k)))}
    ${inherited.length > 0 && row("Also delays", inherited)}
    ${tracked.length > 0 && row("Tracked by", tracked)}
    ${i.tracks && row("Tracks", [s.item(i.tracks)])}</dl>`;
}

export function progress(items: Item[]) {
  const done = items.filter(i => i.status === "done").length;
  const percent = items.length ? Math.floor(100 * done / items.length) : 0;
  return html`<div class="progress"><span class="Progress"><span data-percent="${percent}"></span></span>
    <span>${items.length ? `${percent}% complete · ${items.length - done} open · ${done} closed` : "No tasks"} </span></div>`;
}
