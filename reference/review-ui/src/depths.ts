/** Longest-path depth of each task inside `tasks`, counting only links between them. 0 = can start first. */
export function depths<T extends { readonly id: string }>(tasks: readonly T[], needs: (t: T) => readonly T[]): Map<string, number> {
  const inside = new Set(tasks.map((t) => t.id));
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const walk = (t: T): number => {
    const known = depth.get(t.id);
    if (known !== undefined) return known;
    if (visiting.has(t.id)) return 0; // a cycle: the data has none, but never loop
    visiting.add(t.id);
    let d = 0;
    for (const b of needs(t)) if (inside.has(b.id)) d = Math.max(d, walk(b) + 1);
    visiting.delete(t.id);
    depth.set(t.id, d);
    return d;
  };
  for (const t of tasks) walk(t);
  return depth;
}
