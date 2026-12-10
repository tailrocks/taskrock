// The plan-health strip: what the converter's report and the check results say about the plan. It shows only what needs a look: the checks that
// do not pass. It is the planner's detail, so it is drawn in Advanced only; in Simple a check that fails is one sentence in "Not complete yet"
// (review.ts) and a check that only warns is not shown, because the owner can neither fix it nor check it.
import type { Ctx } from "./ctx";
import { html, join, plural, type Raw } from "./html";
import { icon, type IconName } from "./icons";
import { advanced } from "./mode";
import type { HealthCheckT } from "./schema";

const STATUS_ICON: Readonly<Record<HealthCheckT["status"], IconName>> = { pass: "check", warn: "alert", fail: "x" };
const STATUS_WORD: Readonly<Record<HealthCheckT["status"], string>> = { pass: "Passes", warn: "Look at", fail: "Fails" };

export function healthStrip(ctx: Ctx): Raw {
  if (!advanced()) return html``;
  const h = ctx.health;
  const bad = h.checks.filter((c) => c.status !== "pass");
  const r = h.report;
  const counts = advanced() && r ? html`<p class="hs-fact muted sm"><strong>${plural(r.issues, "issue")}</strong>: ${plural(r.initiatives, "initiative")}, ${plural(r.epics, "epic")}, ${plural(r.tasks, "task")}, ${r.owner} for you${r.blockers !== null ? `, ${plural(r.blockers, "blocker")}${r.crossPlan !== null ? ` (${r.crossPlan} across plans)` : ""}` : ""}. ${h.checks.length > 0 ? `${h.checks.length - bad.length} of ${plural(h.checks.length, "check")} pass.` : ""}</p>` : html``;
  if (bad.length === 0) return counts.value === "" ? html`` : html`<section class="hs hs-quiet" aria-label="Plan health">${counts}</section>`;
  return html`<section class="hs" aria-label="Plan health"><details class="hs-more" ${bad.some((c) => c.status === "fail") ? html`open` : ""}><summary><span class="hs-fact hs-warn">${icon("alert", 14)}${plural(bad.length, "plan check")} to look at</span> <span class="muted">(from the ${h.sources.join(", ")})</span></summary>
    <ul class="hs-checks">${join(bad.map((c) => html`<li class="hs-${c.status}">${icon(STATUS_ICON[c.status], 14)}<span class="visually-hidden">${STATUS_WORD[c.status]}: </span><span class="hs-label">${c.label}</span><span class="muted">${c.detail}</span></li>`))}</ul></details>${counts}</section>`;
}

const FAMILY_WORD: Readonly<Record<string, string>> = { sonnet: "Sonnet", opus: "Opus", haiku: "Haiku", other: "other models" };

/** Who reviews the tasks, counted from the issues' own review model: the routing the dates assume. Nothing when no issue names one. */
export function reviewLine(ctx: Ctx): Raw {
  const by = Object.entries(ctx.health.reviewers ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (by.length === 0) return html``;
  const opus = by.some(([family]) => family === "opus");
  return html`<p class="st-basis">${icon("person", 14)}<span>Reviews: ${join(by.map(([family, n]) => html`${FAMILY_WORD[family] ?? family} on ${plural(n, "task")}`), ", ")}.${opus ? " Opus reviews security, credentials, data migration and irreversible infrastructure." : ""}</span></p>`;
}
