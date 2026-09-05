import type { AdminEntityDescriptor } from "@jini-ai/admin/core";
import { defaultEntitiesRegistryPort } from "./entities-dependencies.hooks";
import type { EntitiesRegistryPort } from "./entities-port.hooks";

/**
 * @file Everything the entities INDEX does, so `EntityIndex.tsx` is only markup.
 *
 * Which is: read the registry. There is no fetch and no async state — the registry is assembled at
 * module load, and `createAdminEntityRegistry` has already thrown if anything in it is invalid. The
 * `useX(deps)` / `useWiredX()` pair is kept anyway so a test can render this against a fake
 * registry rather than the app's real one.
 */

export interface EntityIndexRow {
  readonly descriptor: AdminEntityDescriptor;
  readonly fieldCount: number;
  readonly relationCount: number;
}

export interface EntityIndexController {
  readonly entities: readonly EntityIndexRow[];
}

export interface EntityIndexDependencies {
  port: EntitiesRegistryPort;
}

export function useEntityIndex(deps: EntityIndexDependencies): EntityIndexController {
  const entities = deps.port.listEntities().map(({ descriptor }) => ({
    descriptor,
    fieldCount: descriptor.fields.length,
    relationCount: descriptor.fields.filter((field) => field.kind === "relation").length,
  }));
  return { entities };
}

export function useWiredEntityIndex(): EntityIndexController {
  return useEntityIndex({ port: defaultEntitiesRegistryPort });
}
