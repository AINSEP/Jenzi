export type ReversibleChange<T = string> = { path: string; before: T | null; after: T | null };

/** Validate every inverse first. A caller may then apply the patch and decide how to handle removals. */
export function reverseChanges<T>(changes: readonly ReversibleChange<T>[], current: Readonly<Record<string, T>>,
  equals: (a: T | null, b: T | null) => boolean = Object.is) {
  const conflicts = changes.filter(({ path, after }) => !equals(Object.hasOwn(current, path) ? current[path] : null, after))
    .map(({ path }) => path);
  const patch: Record<string, T> = {};
  const needsDelete: string[] = [];
  if (conflicts.length) return { conflicts, patch, needsDelete };
  for (const { path, before, after } of changes) {
    if (before !== null) Object.defineProperty(patch, path, { value: before, enumerable: true, writable: true, configurable: true });
    else if (after !== null) needsDelete.push(path);
  }
  return { conflicts, patch, needsDelete };
}
