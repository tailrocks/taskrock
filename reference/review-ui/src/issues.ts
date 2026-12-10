import type { Ctx, View } from "./ctx";
import { countIssues, type Counts } from "./groups";
import { html, join, num, plural, type Raw } from "./html";
import { icon } from "./icons";
import { isLeafKind } from "./schema";
import type { Issue, Milestone, Repo } from "./model";
import { hrefs, withParams } from "./router";
import { findIssues, takeSearchRequest } from "./search";
import { avatar, blankslate, blockedPill, kindIcon, markPill, PAGE_SIZE, pager, reviewBar, subPill, titleHtml } from "./ui";

// The milestone list (#/milestones) and one milestone's issues. Nothing here pretends to be GitHub: no state, no progress that
// does not exist yet. Only what the plan holds (issues, tasks, who builds them) and what the owner has said about them.

function issueRow(ctx: Ctx, i: Issue): Raw {
  return html`<li class="row" data-issue="${i.id}">
    <span class="row-ico">${kindIcon(i.kind)}</span>
    <div class="row-main">
      <div class="row-title"><a class="row-link" href="${hrefs.issue(i)}">${titleHtml(i.title)}</a></div>
      <div class="row-meta"><span class="meta-ms">${icon("milestone", 12)}${i.milestone}</span><span class="dot">·</span><span class="key">${i.key}</span>${i.parent ? html`<span class="dot">·</span><span class="meta-parent">${icon("sub", 12)}${titleHtml(i.parent.title)}</span>` : ""}</div>
    </div>
    <div class="row-side">${blockedPill(i)}<span class="rv-slot" data-for="${i.id}">${markPill(ctx.reviews, i.id)}</span>${subPill(i)}${avatar(i.agent, 20)}</div>
  </li>`;
}

/** The counts of a milestone: the same ones the Review page and the header ring show, all five of them (an approval that went out of date is "stale"). */
export const milestoneStats = (ctx: Ctx, m: { issues: readonly Issue[] }): Counts => countIssues(m.issues.map((i) => i.id), ctx.reviews.markLookup);

const counts = (m: { issues: readonly Issue[] }): string => {
  const tasks = m.issues.filter((i) => isLeafKind(i.kind)).length;
  return `${plural(m.issues.length, "issue")}, ${plural(tasks, "task")}`;
};

/** The bar and the words of a milestone row on the list. Drawn here and patched here, so the first draw and a later mark say the same. */
const rowNums = (ctx: Ctx, m: { issues: readonly Issue[] }): Raw => {
  const ms = milestoneStats(ctx, m);
  return html`${reviewBar(ms.approved, ms.change, ms.question, ms.total, "Review progress")}<span>${ms.approved + ms.change + ms.question}/${ms.total} reviewed</span>`;
};
const repoSum = (ctx: Ctx, r: Repo): string => {
  const st = milestoneStats(ctx, r);
  return `${plural(r.milestones.length, "milestone")} · ${st.approved}/${st.total} approved`;
};
/** The counts come from the marks, which load after the page is first drawn and change while it is open: patch them where they are, so the filter and the folds stay as they are. */
function patchLists(ctx: Ctx): void {
  for (const e of document.querySelectorAll<HTMLElement>("#main [data-nums]")) {
    const [repo = "", n = "0"] = (e.dataset["nums"] ?? "").split("\t");
    const m = ctx.model.repos.get(repo)?.milestones[Number(n) - 1];
    if (m) e.innerHTML = rowNums(ctx, m).value;
  }
  for (const e of document.querySelectorAll<HTMLElement>("#main [data-sum]")) {
    const r = ctx.model.repos.get(e.dataset["sum"] ?? "");
    if (r) e.textContent = repoSum(ctx, r);
  }
}

const HITS = 25;
const FILTER_WORDS = "Filter by repository, milestone, plan, issue title or key";

/** Milestones by repository, each repository folded until opened, with one filter over repository, milestone, plan, and the title and key of an issue: the list is an inventory, not a page to read from the top. */
export function milestonesView(ctx: Ctx): View {
  const repos = [...ctx.model.repos.values()].sort((a, b) => a.full.localeCompare(b.full));
  const total = repos.reduce((n, r) => n + r.milestones.length, 0);
  const block = (r: (typeof repos)[number]): Raw => {
    return html`<details class="box ms-repo" data-repo="${r.full.toLowerCase()}"><summary class="box-head"><h2 id="ms-${r.full}">${icon("repo", 16)}${r.full}</h2><span class="muted" data-sum="${r.full}">${repoSum(ctx, r)}</span></summary>
    <ul class="ms-list">${join(r.milestones.map((m) => {
      return html`<li class="ms-row" data-find="${`${m.title} plan ${m.plans.join(" ")}`.toLowerCase()}"><div class="ms-main"><h3><a href="${hrefs.milestone(m)}">${m.title}</a></h3><p class="muted">Plan ${m.plans.join(", ")} · ${counts(m)}</p></div>
        <div class="ms-side"><div class="ms-nums muted" data-nums="${r.full}\t${m.number}">${rowNums(ctx, m)}</div></div></li>`;
    }))}</ul></details>`;
  };
  return {
    title: "Milestones",
    body: html`<div class="container page-body"><h1 class="page-h">Milestones</h1>
      <p class="muted">${plural(total, "milestone")} in ${plural(repos.length, "repository", "repositories")}, as the plan names them. Nothing here exists on GitHub yet.</p>
      <p class="ms-tools"><label class="visually-hidden" for="ms-filter">${FILTER_WORDS}</label><input type="search" id="ms-filter" class="ms-filter" placeholder="${FILTER_WORDS}" autocomplete="off"><button type="button" class="btn sm" id="ms-all" aria-pressed="false">Unfold all</button><span class="muted sm" id="ms-count" aria-live="polite"></span></p>
      <div id="ms-hits"></div>
      <div class="ms-repos">${join(repos.map(block))}</div></div>`,
    onReview: () => {
      patchLists(ctx);
      return false;
    },
    after: (root) => {
      const input = root.querySelector<HTMLInputElement>("#ms-filter");
      const all = root.querySelector<HTMLButtonElement>("#ms-all");
      const count = root.querySelector<HTMLElement>("#ms-count");
      const boxes = [...root.querySelectorAll<HTMLDetailsElement>("details.ms-repo")];
      const hitsBox = root.querySelector<HTMLElement>("#ms-hits");
      if (takeSearchRequest()) input?.focus();
      const apply = (): void => {
        const q = (input?.value ?? "").trim().toLowerCase();
        let shown = 0;
        for (const d of boxes) {
          const repoHit = q === "" || (d.dataset["repo"] ?? "").includes(q);
          let rows = 0;
          for (const li of d.querySelectorAll<HTMLElement>("li.ms-row")) {
            const hit = repoHit || (li.dataset["find"] ?? "").includes(q);
            li.hidden = !hit;
            if (hit) rows++;
          }
          d.hidden = rows === 0;
          if (q !== "" && rows > 0) d.open = true;
          shown += rows;
        }
        const found = findIssues(ctx.model.issues, q, HITS);
        if (hitsBox) {
          hitsBox.innerHTML = found.hits.length === 0 ? "" : html`<div class="box list-box"><div class="box-head"><h2>${icon("issue-open", 16)}Issues</h2></div><ul class="rows">${join(found.hits.map((i) => issueRow(ctx, i)))}</ul></div>${found.total > HITS ? html`<p class="list-foot muted">The first ${HITS} of ${num(found.total)}: add a word to narrow them.</p>` : ""}`.value;
        }
        const said = [shown > 0 ? `${plural(shown, "milestone")} match` : "", found.total > 0 ? `${plural(found.total, "issue")} match` : ""].filter(Boolean);
        if (count) count.textContent = q === "" ? "" : said.length > 0 ? said.join(", ") : "No milestone or issue matches";
      };
      input?.addEventListener("input", apply);
      all?.addEventListener("click", () => {
        const open = all.getAttribute("aria-pressed") !== "true";
        all.setAttribute("aria-pressed", open ? "true" : "false");
        all.textContent = open ? "Fold all" : "Unfold all";
        for (const d of boxes) if (!d.hidden) d.open = open;
      });
    },
  };
}

/** The review line of one milestone: its bar and what it counts. */
const milestoneBars = (ctx: Ctx, m: Milestone): Raw => {
  const st = milestoneStats(ctx, m);
  return html`${reviewBar(st.approved, st.change, st.question, st.total, "Review progress", st.stale)}<span class="muted">Reviewed ${st.approved + st.change + st.question + st.stale}/${st.total}: ${st.approved} approved, ${st.change} with a change asked, ${st.question} with a question${st.stale > 0 ? `, ${st.stale} out of date` : ""}</span>`;
};

export function milestoneView(ctx: Ctx, m: Milestone, params: URLSearchParams): View {
  const pages = Math.max(1, Math.ceil(m.issues.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(params.get("page")) || 1));
  const rows = m.issues.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const base = hrefs.milestone(m);
  return {
    title: `${m.title} · ${m.repo.full}`,
    body: html`<div class="container page-body"><nav class="crumbs" aria-label="Breadcrumb"><a href="${hrefs.milestones}">Milestones</a><span class="sep">/</span><span>${m.repo.full}</span></nav>
      <div class="ms-head"><h1 class="page-h">${icon("milestone", 20)}${m.title}</h1>
        <p class="muted">Plan ${m.plans.join(", ")} · ${counts(m)}</p>
        <div class="ms-bars">${milestoneBars(ctx, m)}</div></div>
      ${rows.length === 0 ? blankslate("No issues", "This milestone holds no issues.") : html`<div class="box list-box"><ul class="rows" id="list">${join(rows.map((i) => issueRow(ctx, i)))}</ul></div>
      <p class="list-foot muted">${(page - 1) * PAGE_SIZE + 1}–${(page - 1) * PAGE_SIZE + rows.length} of ${num(m.issues.length)}</p>`}
      ${pager(page, pages, (p) => withParams(base, { page: p === 1 ? null : String(p) }, params))}</div>`,
    onReview: () => {
      const bars = document.querySelector("#main .ms-bars");
      if (bars) bars.innerHTML = milestoneBars(ctx, m).value;
      return false;
    },
  };
}
