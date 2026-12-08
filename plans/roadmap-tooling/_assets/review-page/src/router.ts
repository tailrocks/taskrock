import type { Issue, Milestone, Project, Repo } from "./model";

/** Where the map is zoomed: the big picture, one wave, or one epic inside a wave. */
export type MapAt = { readonly level: 0 } | { readonly level: 1; readonly wave: string } | { readonly level: 2; readonly wave: string; readonly epic: string };

export type Route =
  | { readonly kind: "overview"; readonly params: URLSearchParams }
  | { readonly kind: "outcome"; readonly part: string }
  | { readonly kind: "plan"; readonly params: URLSearchParams }
  | { readonly kind: "map"; readonly at: MapAt; readonly params: URLSearchParams }
  | { readonly kind: "proposal"; readonly params: URLSearchParams }
  | { readonly kind: "browse" }
  | { readonly kind: "org"; readonly org: string; readonly params: URLSearchParams }
  | { readonly kind: "projects"; readonly org: string }
  | { readonly kind: "project"; readonly org: string; readonly number: number; readonly params: URLSearchParams }
  | { readonly kind: "issues"; readonly org: string; readonly repo: string; readonly params: URLSearchParams }
  | { readonly kind: "issue"; readonly org: string; readonly repo: string; readonly number: number }
  | { readonly kind: "milestones"; readonly org: string; readonly repo: string }
  | { readonly kind: "milestone"; readonly org: string; readonly repo: string; readonly number: number; readonly params: URLSearchParams }
  | { readonly kind: "review"; readonly params: URLSearchParams }
  | { readonly kind: "search"; readonly params: URLSearchParams }
  | { readonly kind: "notfound"; readonly path: string };

const seg = (s: string): string => encodeURIComponent(s);

export function parseHash(hash: string): Route {
  const body = hash.replace(/^#/, "");
  const q = body.indexOf("?");
  const path = q < 0 ? body : body.slice(0, q);
  const params = new URLSearchParams(q < 0 ? "" : body.slice(q + 1));
  let parts: string[];
  try {
    parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return { kind: "notfound", path };
  }
  const [a, b, c, d, e] = parts;
  const num = (s: string | undefined): number | null => (s !== undefined && /^\d+$/.test(s) ? Number(s) : null);
  if (parts.length === 0) return { kind: "overview", params };
  if (a === "outcome" && b && parts.length === 2) return { kind: "outcome", part: b };
  if (a === "plan" && parts.length === 1) return { kind: "plan", params };
  if (a === "map" && parts.length === 1) return { kind: "map", at: { level: 0 }, params };
  if (a === "map" && b && parts.length === 2) return { kind: "map", at: { level: 1, wave: b }, params };
  if (a === "map" && b && c && d && parts.length === 4) return { kind: "map", at: { level: 2, wave: b, epic: `${c}/${d}` }, params };
  if (a === "proposal" && parts.length === 1) return { kind: "proposal", params };
  if (a === "browse" && parts.length === 1) return { kind: "browse" };
  // The old home page is gone; its address leads to the overview.
  if (a === "home" && parts.length === 1) return { kind: "overview", params };
  if (a === "review" && parts.length === 1) return { kind: "review", params };
  if (a === "search" && parts.length === 1) return { kind: "search", params };
  if (a === "orgs" && b && c === "projects") {
    if (parts.length === 3) return { kind: "projects", org: b };
    const n = num(d);
    if (n !== null && parts.length === 4) return { kind: "project", org: b, number: n, params };
    return { kind: "notfound", path };
  }
  if (!a) return { kind: "notfound", path };
  if (parts.length === 1) return { kind: "org", org: a, params };
  if (!b) return { kind: "notfound", path };
  if (parts.length === 2) return { kind: "issues", org: a, repo: b, params };
  if (c === "issues" && parts.length === 3) return { kind: "issues", org: a, repo: b, params };
  const n = num(d);
  if (c === "issues" && n !== null && parts.length === 4) return { kind: "issue", org: a, repo: b, number: n };
  if (c === "milestones" && parts.length === 3) return { kind: "milestones", org: a, repo: b };
  if (c === "milestone" && n !== null && parts.length === 4 && e === undefined) return { kind: "milestone", org: a, repo: b, number: n, params };
  return { kind: "notfound", path };
}

export function withParams(base: string, params: Readonly<Record<string, string | null>>, keep?: URLSearchParams): string {
  const p = new URLSearchParams(keep);
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === "") p.delete(k);
    else p.set(k, v);
  }
  const s = p.toString();
  return s ? `${base}?${s}` : base;
}

function mapPath(at: MapAt): string {
  switch (at.level) {
    case 0:
      return "#/map";
    case 1:
      return `#/map/${seg(at.wave)}`;
    case 2:
      return `#/map/${seg(at.wave)}/${at.epic.split("/").map(seg).join("/")}`;
  }
}

export const hrefs = {
  overview: (params?: Readonly<Record<string, string | null>>): string => withParams("#/", params ?? {}),
  outcome: (part: string): string => `#/outcome/${seg(part)}`,
  plan: (params?: Readonly<Record<string, string | null>>): string => withParams("#/plan", params ?? {}),
  browse: "#/browse",
  map: (at: MapAt, params?: Readonly<Record<string, string | null>>): string => withParams(mapPath(at), params ?? {}),
  /** The plan overview; `at` is the id of the step, epic or task to scroll to. */
  proposal: (at?: string): string => withParams("#/proposal", { at: at ?? null }),
  review: (status?: string): string => (status ? `#/review?status=${status}` : "#/review"),
  org: (org: string): string => `#/${seg(org)}`,
  projects: (org: string): string => `#/orgs/${seg(org)}/projects`,
  project: (p: Pick<Project, "org" | "number">, params?: Readonly<Record<string, string | null>>): string => withParams(`#/orgs/${seg(p.org)}/projects/${p.number}`, params ?? {}),
  repo: (r: Pick<Repo, "org" | "name">): string => `#/${seg(r.org)}/${seg(r.name)}/issues`,
  issues: (r: Pick<Repo, "org" | "name">, params?: Readonly<Record<string, string | null>>): string => withParams(`#/${seg(r.org)}/${seg(r.name)}/issues`, params ?? {}),
  issue: (i: Pick<Issue, "org" | "repoName" | "number">): string => `#/${seg(i.org)}/${seg(i.repoName)}/issues/${i.number}`,
  milestones: (r: Pick<Repo, "org" | "name">): string => `#/${seg(r.org)}/${seg(r.name)}/milestones`,
  milestone: (m: Milestone, params?: Readonly<Record<string, string | null>>): string => withParams(`#/${seg(m.repo.org)}/${seg(m.repo.name)}/milestone/${m.number}`, params ?? {}),
  search: (q: string, params?: Readonly<Record<string, string | null>>): string => withParams("#/search", { q, ...params }),
};
