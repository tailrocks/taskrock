// Where each level of the map lives and how to get to it: the address a block opens, the way up, and the bar of crumbs above every canvas and board.
import { html, join, type Raw } from "./html";
import { icon } from "./icons";
import { hrefs } from "./router";
import { atOf, chainOf, entryOf, type Tree, type ZNode } from "./zoom-tree";

export interface Crumb {
  readonly href: string | null;
  readonly label: string;
}

/** What stays in the address when you move between levels. */
export type Keep = Readonly<Record<string, string | null>>;

/** The address of the place a node opens: a node with one child opens that child, and a task group with one task opens its card. */
export function enterHref(node: ZNode, keep: Keep = {}): string {
  const to = entryOf(node);
  const only = to.level === "group" && to.tasks.length === 1 ? to.tasks[0] : undefined;
  return hrefs.map(atOf(to), { ...keep, ...(only ? { t: only.id } : {}) });
}

/** Names, not codes: the plan, then each level down to the node. A level that holds one child is never a place to stop, so it has no crumb. */
export function crumbsOf(tree: Tree, node: ZNode, keep: Keep = {}): Crumb[] {
  return chainOf(tree, node)
    .filter((n) => n === node || n.level === "plan" || n.children.length !== 1)
    .map((n) => ({ href: n === node ? null : hrefs.map(atOf(n), keep), label: n.title }));
}

/** The node's parent crumb: one level up, or null at the top. */
export const upHref = (tree: Tree, node: ZNode, keep: Keep = {}): string | null => crumbsOf(tree, node, keep).at(-2)?.href ?? null;

/** The bar above every canvas and board: Back, the crumbs, the glossary and the lens that shows only the owner's tasks. */
export function barHtml(crumbs: readonly Crumb[], lens: { readonly href: string; readonly on: boolean }): Raw {
  const up = crumbs.at(-2)?.href;
  return html`<div class="mp-bar"><div class="mp-bar-in">
    ${up ? html`<a class="btn sm mp-back" href="${up}">${icon("arrow-left", 14)}Back</a>` : ""}
    <nav class="mp-crumbs" aria-label="Breadcrumb"><ol>${join(crumbs.map((c) => html`<li>${c.href ? html`<a href="${c.href}">${c.label}</a>` : html`<span aria-current="page">${c.label}</span>`}</li>`))}</ol></nav>
    <button type="button" class="btn sm" data-act="words" title="What the words on this page mean">${icon("question", 14)}Words</button>
    <button type="button" class="btn sm mp-lens" data-act="m-go" data-href="${lens.href}" aria-pressed="${lens.on ? "true" : "false"}" title="Show only the tasks only you can do (key y)">${icon("person", 14)}Your tasks</button>
  </div></div>`;
}
