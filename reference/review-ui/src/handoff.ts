// What the owner hands on: the change requests as one text for the agents, and what comes back (apply progress and the map from a draft
// key to the GitHub issue made from it). The text is built from the marks alone; the progress and the map read the optional apply-result
// file and are placeholders until `taskrock apply` has written one.
import type { Ctx } from "./ctx";
import { html, join, num, plural, type Raw } from "./html";
import { APPLY_STATE_WORD, interruptedFor, issueUrl, retryAfter, shortDigest } from "./applied";
import { icon } from "./icons";
import { mapData } from "./mapdata";
import { placeOf, type Place } from "./places";
import { progressBar } from "./ui";

interface Request {
  readonly place: Place;
  /** "change" or "question": only a question can be answered. */
  readonly kind: "change" | "question";
  readonly words: string;
  readonly reply: { readonly text: string; readonly by: string } | null;
  /** The time of the ask or mark: an answer names the question it answers by this. */
  readonly to: number;
}

/** Every change request and open question the owner has made, in plan order. Words that are still being typed count: they are what the owner has said so far. */
export function requests(ctx: Ctx): { readonly changes: readonly Request[]; readonly questions: readonly Request[] } {
  const D = mapData(ctx);
  const out: { change: Request[]; question: Request[] } = { change: [], question: [] };
  const order = (r: Request): number => (r.place.wave?.n ?? 99) * 100_000 + (ctx.model.byId.get(r.place.id)?.order ?? 0);
  for (const [id, a] of ctx.reviews.askedGroups()) {
    const place = placeOf(ctx, D, id, true);
    const words = ctx.reviews.askComment(id).trim();
    if (place && words !== "") out[a.status].push({ place, kind: a.status, words, to: a.updatedAt, reply: a.status === "question" && a.reply && !a.reply.stale ? { text: a.reply.text, by: a.reply.by } : null });
  }
  for (const [id, m] of ctx.reviews.marked()) {
    const place = placeOf(ctx, D, id, false);
    const mine = ctx.reviews.markLookup(id);
    const words = ctx.reviews.comment(id).trim();
    // A request with no words is nothing to act on: it is not sent.
    if (!place || m.orphan || !mine || mine.status === "approved" || words === "") continue;
    out[mine.status].push({ place, kind: mine.status, words, to: m.updatedAt, reply: m.reply && !m.reply.stale ? { text: m.reply.text, by: m.reply.by } : null });
  }
  const sort = (xs: Request[]): Request[] => xs.sort((a, b) => order(a) - order(b) || a.place.name.localeCompare(b.place.name));
  return { changes: sort(out.change), questions: sort(out.question) };
}

/** What a request on a part or a task group reaches, in the plan's own words: how many issues, in which plan folders, under which epic keys. An issue's own draft key says it already. */
function scopeOf(ctx: Ctx, place: Place): string | null {
  const slices = place.kind === "part" ? (place.wave?.slices ?? []) : place.kind === "task group" ? (place.wave?.slices.filter((s) => s.reviewId === place.id) ?? []) : [];
  const issues = place.kind === "part" ? (place.wave?.issueIds ?? []) : slices.flatMap((s) => s.issueIds);
  if (slices.length === 0 && issues.length === 0) return null;
  const folders = [...new Set(issues.flatMap((id) => ctx.model.byId.get(id)?.plan ?? []))];
  const epics = slices.map((s) => s.epic.id);
  return `Covers ${plural(issues.length, "issue")} in ${folders.join(", ")}${epics.length > 0 ? `: ${epics.length === 1 ? "epic" : "epics"} ${epics.join(", ")}` : ""}`;
}

/** A name or a title is one line in the export: a line break in it could write a heading or a list item of its own for the agents. */
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

const indent = (s: string): string => s.split("\n").map((l) => (l.trim() === "" ? "" : `   ${l}`)).join("\n");

/** The one text block for the agents. Plain text, no markup, with the draft key of every issue so an agent can find it. */
export function changeRequestsText(ctx: Ctx, today = new Date()): string {
  const { changes, questions } = requests(ctx);
  const day = today.toISOString().slice(0, 10);
  const item = (r: Request, n: number): string => {
    const issue = ctx.model.byId.get(r.place.id);
    const where = issue ? oneLine(`${r.place.kind}, draft key ${issue.id}, ${issue.repoFull}`) : r.place.kind;
    const scope = scopeOf(ctx, r.place);
    const reply = r.reply ? `\n${indent(`Agent reply (${r.reply.by}): ${r.reply.text}`)}` : "";
    const answer = r.kind === "question" ? `\n${indent(`Answer under the key "${r.place.id}" with "to": ${r.to}`)}` : "";
    return `${n}. ${oneLine(r.place.name)} (${where})${scope ? `\n${indent(scope)}` : ""}\n${indent(r.words)}${reply}${answer}`;
  };
  const head = [`Change requests for ${ctx.dataset.name}`, `From the owner, ${day}. The plan data was written ${ctx.generated.slice(0, 10)}.${ctx.applied.kind === "none" ? " Nothing has been created on GitHub from this plan." : ""}`, ...(ctx.digest == null ? [] : [`Made against plan digest ${shortDigest(ctx.digest)} (${ctx.digest}).`]), `${plural(changes.length, "change request")}, ${plural(questions.length, "open question")}.`];
  if (changes.length === 0 && questions.length === 0) return `${head.join("\n")}\n\nThe owner has asked for no change and has no open question.\n`;
  return [
    ...head,
    ...(changes.length > 0 ? ["", "## Change requests", ...changes.map((r, n) => item(r, n + 1))] : []),
    ...(questions.length > 0 ? ["", "## Questions to answer", "To answer one, write the file .review/replies.json beside the reviews file: {\"schema\": 1, \"replies\": {\"<key>\": {\"to\": <the number under the question>, \"text\": \"your answer\", \"by\": \"<your name>\"}}}. Keep the answers you already wrote. The owner reads the answer under the question; a question the owner re-words or re-sends gets a new number, and an answer to the old number is shown as an answer to an earlier wording.", ...questions.map((r, n) => item(r, n + 1))] : []),
    "",
  ].join("\n");
}

/** The export: a button that opens the text, and a button that copies it. */
export function exportBlock(ctx: Ctx): Raw {
  const { changes, questions } = requests(ctx);
  const total = changes.length + questions.length;
  return html`<section class="rv-sec rv-handoff" id="rv-export" aria-labelledby="ex-h"><h2 id="ex-h">Send your requests to the agents</h2>
    <p class="muted">${total === 0 ? "You have asked for no change and have no open question, so there is nothing to send yet." : `${plural(changes.length, "change request")} and ${plural(questions.length, "open question")}, as one text for the agents to read and act on.`}</p>
    ${ctx.reviews.ignoredReplies > 0 ? html`<p class="muted sm">${plural(ctx.reviews.ignoredReplies, "entry", "entries")} of the replies file ${ctx.reviews.ignoredReplies === 1 ? "is" : "are"} not a usable answer (no words, no number of the question, or too long) and ${ctx.reviews.ignoredReplies === 1 ? "was" : "were"} ignored.</p>` : ""}
    <p><button type="button" class="btn" data-act="r-export" data-key="export" aria-expanded="false" aria-controls="rv-export-box">${icon("comment-edit", 14)}Export my change requests</button></p>
    <div id="rv-export-box" class="rv-export-box" hidden>
      <label class="visually-hidden" for="rv-export-text">Change requests, as one text</label>
      <textarea id="rv-export-text" class="rv-export-text" readonly rows="14" spellcheck="false">${changeRequestsText(ctx)}</textarea>
      <p class="rv-export-act"><button type="button" class="btn btn-primary" data-act="r-copy" data-key="export-copy">${icon("check", 14)}Copy the text</button><span id="rv-export-status" class="sv" role="status" aria-live="polite"></span></p>
    </div></section>`;
}

/** The text is regenerated when a mark changes, so what is copied is never older than the screen. */
export function refreshExport(ctx: Ctx): void {
  const t = document.getElementById("rv-export-text");
  if (t instanceof HTMLTextAreaElement && t.value !== changeRequestsText(ctx)) t.value = changeRequestsText(ctx);
}

/** Actions with data-act="r-export" and "r-copy". */
export function handoffAction(ctx: Ctx, act: string, el: HTMLElement): void {
  const box = document.getElementById("rv-export-box");
  const text = document.getElementById("rv-export-text");
  if (act === "r-export" && box) {
    box.hidden = !box.hidden;
    el.setAttribute("aria-expanded", box.hidden ? "false" : "true");
    if (!box.hidden && text instanceof HTMLTextAreaElement) {
      refreshExport(ctx);
      text.focus();
      text.select();
    }
    return;
  }
  if (act !== "r-copy" || !(text instanceof HTMLTextAreaElement)) return;
  const status = document.getElementById("rv-export-status");
  const say = (s: string): void => {
    if (status) status.textContent = s;
  };
  refreshExport(ctx);
  const done = (): void => say("Copied.");
  const fallback = (): void => {
    text.focus();
    text.select();
    say(document.execCommand("copy") ? "Copied." : "Select the text and copy it.");
  };
  if (navigator.clipboard) navigator.clipboard.writeText(text.value).then(done, fallback);
  else fallback();
}

/** Apply progress and the key-to-issue map. With no apply-result file they say what will appear and when. */
export function applyBlock(ctx: Ctx, now: number = Date.now()): Raw {
  const view = ctx.applied;
  const shell = (body: Raw): Raw => html`<section class="rv-sec rv-apply" id="rv-apply" aria-labelledby="ap-h"><h2 id="ap-h">Apply progress</h2>${body}</section>`;
  if (view.kind === "none") {
    return shell(html`<p class="muted">${icon("clock", 14)} Nothing has been applied yet, and nothing has been created on GitHub. Once <code>taskrock apply</code> writes its result file, this shows how many of the ${plural(ctx.model.issues.length, "issue")} exist, and which GitHub issue each draft key became.</p>`);
  }
  if (view.kind === "other") return shell(html`<p class="sv bad">${icon("alert", 14)} This result is for another version of the plan, so its progress is not shown. Run <code>taskrock apply</code> again on the plan you approved.</p>`);
  if (view.kind === "unreadable") {
    const counts = view.done !== null && view.total !== null ? html` What it says: ${num(view.done)} of ${plural(view.total, "issue")} exist.` : "";
    return shell(html`<p class="sv bad">${icon("alert", 14)} The result file cannot be read.${counts} Issues may exist on GitHub that this page cannot list.</p>`);
  }
  const a = view.result;
  const quiet = interruptedFor(a, now);
  const stateWord = quiet !== null ? `Interrupted: no update for ${plural(quiet, "minute")}. Run the same command again to go on` : a.state === "rate_limit" ? `Paused: waiting for the GitHub rate limit; try again after ${retryAfter(a).replace("T", " ").slice(0, 16)} UTC` : APPLY_STATE_WORD[a.state];
  const keys = Object.entries(a.keyToIssue).sort((x, y) => x[1].number - y[1].number);
  const shown = keys.slice(0, 200);
  const link = (v: { repo: string; number: number }): Raw => html`<a href="${issueUrl(v)}" rel="noopener noreferrer" target="_blank">${v.repo}#${v.number}</a>`;
  return shell(html`<p><strong>${num(a.done)} of ${plural(a.total, "issue")} exist on GitHub</strong>${a.failed > 0 ? html`, <span class="sv bad">${plural(a.failed, "failure")}</span>` : ""}. ${stateWord}.</p>
    ${progressBar(a.done, a.total, `${a.done} of ${a.total} issues exist on GitHub`)}
    ${a.failures.length > 0 ? html`<ul class="rv-failures">${join(a.failures.slice(0, 20).map((f) => html`<li><code>${f.key}</code> <span class="muted">${f.message}</span></li>`))}</ul>` : ""}
    <details class="rv-keymap"><summary>Which issue each draft key became <span class="muted">(${plural(keys.length, "issue")})</span></summary>
      <table class="rv-map"><thead><tr><th scope="col">Draft key</th><th scope="col">GitHub issue</th></tr></thead><tbody>${join(shown.map(([k, v]) => html`<tr><td><code>${k}</code></td><td>${link(v)}</td></tr>`))}</tbody></table>
      ${keys.length > shown.length ? html`<p class="muted sm">and ${num(keys.length - shown.length)} more in the apply-result file.</p>` : ""}</details>`);
}
