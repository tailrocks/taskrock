import type { Issue, Milestone } from "./model";

/** Where the map is zoomed: one part's task groups, or one task group inside a part. `#/map` itself is a picker of the parts (kind "maps"). */
export type MapAt = { readonly level: 1; readonly wave: string } | { readonly level: 2; readonly wave: string; readonly epic: string };

export type Route =
  | { readonly kind: "overview"; readonly params: URLSearchParams }
  | { readonly kind: "outcome"; readonly part: string }
  | { readonly kind: "plan"; readonly params: URLSearchParams }
  | { readonly kind: "maps" }
  | { readonly kind: "map"; readonly at: MapAt; readonly params: URLSearchParams }
  | { readonly kind: "issue"; readonly plan: string; readonly key: string; readonly params: URLSearchParams }
  | { readonly kind: "milestones" }
  | { readonly kind: "milestone"; readonly org: string; readonly repo: string; readonly number: number; readonly params: URLSearchParams }
  | { readonly kind: "review"; readonly params: URLSearchParams }
  | { readonly kind: "cut"; readonly params: URLSearchParams }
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
  const [a, b, c, d] = parts;
  const num = (s: string | undefined): number | null => (s !== undefined && /^\d+$/.test(s) ? Number(s) : null);
  if (parts.length === 0) return { kind: "overview", params };
  if (a === "outcome" && b && parts.length === 2) return { kind: "outcome", part: b };
  if (a === "plan" && parts.length === 1) return { kind: "plan", params };
  if (a === "map" && parts.length === 1) return { kind: "maps" };
  if (a === "map" && b && parts.length === 2) return { kind: "map", at: { level: 1, wave: b }, params };
  if (a === "map" && b && c && d && parts.length === 4) return { kind: "map", at: { level: 2, wave: b, epic: `${c}/${d}` }, params };
  // Pages that were removed (the written proposal, the old home page, the GitHub-style browse pages): an old address leads to the overview.
  if ((a === "proposal" || a === "home" || a === "browse") && parts.length === 1) return { kind: "overview", params: new URLSearchParams() };
  if (a === "review" && parts.length === 1) return { kind: "review", params };
  if (a === "cut" && parts.length === 1) return { kind: "cut", params };
  // An issue is named by its draft key (plan and key), never by a number: nothing exists on GitHub yet, so no number is real.
  if (a === "issue") return b && c && parts.length === 3 ? { kind: "issue", plan: b, key: c, params } : { kind: "notfound", path };
  if (a === "milestones" && parts.length === 1) return { kind: "milestones" };
  const n = num(d);
  if (a === "milestones" && b && c && n !== null && parts.length === 4) return { kind: "milestone", org: b, repo: c, number: n, params };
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
  return at.level === 1 ? `#/map/${seg(at.wave)}` : `#/map/${seg(at.wave)}/${at.epic.split("/").map(seg).join("/")}`;
}

export const hrefs = {
  overview: (params?: Readonly<Record<string, string | null>>): string => withParams("#/", params ?? {}),
  outcome: (part: string): string => `#/outcome/${seg(part)}`,
  plan: (params?: Readonly<Record<string, string | null>>): string => withParams("#/plan", params ?? {}),
  maps: "#/map",
  map: (at: MapAt, params?: Readonly<Record<string, string | null>>): string => withParams(mapPath(at), params ?? {}),
  review: (status?: string): string => (status ? `#/review?status=${status}` : "#/review"),
  cut: (params?: Readonly<Record<string, string | null>>): string => withParams("#/cut", params ?? {}),
  /** `params.in` names the list the owner came from (see walkOf in places.ts); without it the issue's own milestone is the list. */
  issue: (i: Pick<Issue, "plan" | "key">, params?: Readonly<Record<string, string | null>>): string => withParams(`#/issue/${seg(i.plan)}/${seg(i.key)}`, params ?? {}),
  milestones: "#/milestones",
  milestone: (m: Pick<Milestone, "number"> & { readonly repo: { readonly org: string; readonly name: string } }, params?: Readonly<Record<string, string | null>>): string => withParams(`#/milestones/${seg(m.repo.org)}/${seg(m.repo.name)}/${m.number}`, params ?? {}),
};
