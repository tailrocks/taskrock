import { html, join, type Raw } from "../html";
import { icon } from "../icons";
import { MARK_WORD } from "../plan-model";
import { titleHtml } from "../ui";
import { route, states, type Item, type Snapshot } from "./model";

export function appearance() {
  return html`<div class="switch interactive" role="group" aria-label="Appearance">
    ${(["Device", "Light", "Dark"] as const).map((label, n) => html`<button type="button"
      aria-label="${label}" title="${label}" data-theme="${label.toLowerCase()}"
      aria-pressed="${String(!n)}">${icon(n === 0 ? "device" : n === 1 ? "sun" : "moon", 17)}</button>`)}
  </div>`;
}

export function copyValue(value: string, name: string) {
  return html`<div class="copy"><code>${value}</code>
    <button class="interactive" type="button" data-copy="${value}" aria-label="Copy ${name}">
      ${icon("copy")}${icon("check")}<span role="tooltip">Copy ${name}</span>
    </button><span role="status"></span></div>`;
}

export function select(name: string, label: string, options: Map<string, string>) {
  return html`<select name="${name}" aria-label="${label}"><option value="">${label}</option>
    ${Array.from(options, ([value, text]) => html`<option value="${value}">${text}</option>`)}</select>`;
}

export const title = (i: Item) => titleHtml(i.title);
export const link = (i: Item) => html`<a href="${route(i)}">${title(i)}</a>`;
export const status = (i: Item) => html`<span class="state ${i.status}">
  ${icon(i.status === "blocked" ? "blocked" : i.status === "done" ? "issue-closed" : "issue-open", 14)}
  ${states[i.status]}</span>${i.late && html`<span class="late">Late</span>`}`;
export const confidence = (i: Item) => html`<span class="${i.confidence}">${i.confidence.replaceAll("-", " ")}</span>`;

export function relations(s: Snapshot, i: Item): Raw {
  const explicit = i.blocked_by.map(k => s.item(k));
  const waiting = i.waiting_on.map(k => s.item(k));
  const met = explicit.filter(b => !waiting.includes(b));
  const tracked = s.milestones.filter(m => m.tracks === i.key);
  const inherited = s.milestones.filter(m => m.tracks && m.waiting_on.includes(i.key) && !i.blocks.includes(m.key));
  const row = (label: string, list: Item[]) => html`<div><dt>${label}</dt>
    <dd>${list.length ? join(list.map(link), ", ") : "None"}</dd></div>`;
  return html`<dl>${row(MARK_WORD.up1, waiting)}${i.hold && html`<div><dt>On hold</dt><dd>${i.hold}</dd></div>`}
    ${met.length > 0 && row("Other prerequisites", met)}
    ${row(MARK_WORD.down1, i.blocks.map(k => s.item(k)))}
    ${inherited.length > 0 && row("Also delays", inherited)}
    ${tracked.length > 0 && row("Tracked by", tracked)}
    ${i.tracks && row("Tracks", [s.item(i.tracks)])}</dl>`;
}

export function panel(heading: string, content: Raw, action?: Raw) {
  return html`<section class="panel"><div class="heading"><h2>${heading}</h2>${action}</div>${content}</section>`;
}
