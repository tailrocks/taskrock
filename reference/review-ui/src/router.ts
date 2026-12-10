import type { Issue, Milestone } from "./model";

/** Where the map is zoomed: the whole plan (the home page), one part, one area of a part, or one task group (the board of its tasks). */
export type MapAt =
  | { readonly kind: "plan" }
  | { readonly kind: "part"; readonly part: string }
  | { readonly kind: "area"; readonly part: string; readonly area: string }
  | { readonly kind: "group"; readonly part: string; readonly epic: string };

export type Route =
  | { readonly kind: "map"; readonly at: MapAt; readonly params: URLSearchParams }
  | { readonly kind: "plan"; readonly params: URLSearchParams }
  /** An address that moved: it is replaced by this one, so Back never returns to it. */
  | { readonly kind: "redirect"; readonly to: string }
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
  if (parts.length === 0) return { kind: "map", at: { kind: "plan" }, params };
  if (a === "plan" && parts.length === 1) return { kind: "plan", params };
  if (a === "map" && b && parts.length === 2) return { kind: "map", at: { kind: "part", part: b }, params };
  if (a === "map" && b && c && parts.length === 3) return { kind: "map", at: { kind: "area", part: b, area: c }, params };
  if (a === "map" && b && c && d && parts.length === 4) return { kind: "map", at: { kind: "group", part: b, epic: `${c}/${d}` }, params };
  // Pages that were removed (the map picker, one page for a part, the written proposal, the old home page, the browse pages): an old address leads to where they went.
  if (a === "map" && parts.length === 1) return { kind: "redirect", to: "#/" };
  if (a === "outcome" && b && parts.length === 2) return { kind: "redirect", to: hrefs.map({ kind: "part", part: b }) };
  if ((a === "proposal" || a === "home" || a === "browse") && parts.length === 1) return { kind: "redirect", to: "#/" };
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
  switch (at.kind) {
    case "plan":
      return "#/";
    case "part":
      return `#/map/${seg(at.part)}`;
    case "area":
      return `#/map/${seg(at.part)}/${seg(at.area)}`;
    case "group":
      return `#/map/${seg(at.part)}/${at.epic.split("/").map(seg).join("/")}`;
  }
}

/** The app's home page: the map of the plan that is open. The default plan (`ds` null) has no `?ds=`. */
export const homeHref = (pathname: string, ds: string | null): string => `${pathname}${ds === null ? "" : `?ds=${encodeURIComponent(ds)}`}#/`;

export const hrefs = {
  plan: (params?: Readonly<Record<string, string | null>>): string => withParams("#/plan", params ?? {}),
  map: (at: MapAt, params?: Readonly<Record<string, string | null>>): string => withParams(mapPath(at), params ?? {}),
  review: (status?: string): string => (status ? `#/review?status=${status}` : "#/review"),
  cut: (params?: Readonly<Record<string, string | null>>): string => withParams("#/cut", params ?? {}),
  /** `params.in` names the list the owner came from (see walkOf in places.ts); without it the issue's own milestone is the list. */
  issue: (i: Pick<Issue, "plan" | "key">, params?: Readonly<Record<string, string | null>>): string => withParams(`#/issue/${seg(i.plan)}/${seg(i.key)}`, params ?? {}),
  milestones: "#/milestones",
  milestone: (m: Pick<Milestone, "number"> & { readonly repo: { readonly org: string; readonly name: string } }, params?: Readonly<Record<string, string | null>>): string => withParams(`#/milestones/${seg(m.repo.org)}/${seg(m.repo.name)}/${m.number}`, params ?? {}),
};
