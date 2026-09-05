/**
 * @file Public surface of the `entities` feature — the descriptor-driven screens the `entities`
 * panel mounts.
 *
 * `panels.tsx` imports from HERE, never from a file inside this folder, the same way `collections`
 * does. Note what is NOT exported: nothing entity-specific, because there is nothing
 * entity-specific. Registering an entity is a line in `src/entity-registry.ts`; it never adds a
 * file here and never changes this line.
 */
export { EntityIndex } from "./EntityIndex";
export { EntityList } from "./EntityList";
export { EntityDetail } from "./EntityDetail";
