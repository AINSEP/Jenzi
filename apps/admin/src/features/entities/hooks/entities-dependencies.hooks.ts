import {
  createAdminEntityRegistry,
  getErasedEntityPort,
  listErasedEntityPorts,
  type AdminEntityDescriptor,
  type AdminEntityPort,
} from "@jini-ai/admin/core";
import { ADMIN_ENTITY_REGISTRY, ENTITY_ERASURE_OPTIONS } from "@/entity-registry";
import type { EntitiesRegistryPort } from "./entities-port.hooks";

/**
 * @file The only place this feature reaches `entity-registry.ts` — see `entities-port.hooks.ts`
 * for why the split exists.
 */

/** The live registry, as a module-level singleton. */
export const defaultEntitiesRegistryPort: EntitiesRegistryPort = {
  listEntities: () => listErasedEntityPorts(ADMIN_ENTITY_REGISTRY, ENTITY_ERASURE_OPTIONS),
  getEntity: (name) => getErasedEntityPort(ADMIN_ENTITY_REGISTRY, name, ENTITY_ERASURE_OPTIONS),
};

/**
 * An {@link EntitiesRegistryPort} over an arbitrary set of ports — "every port gets a fake".
 *
 * Built through the real `createAdminEntityRegistry`, not a hand-rolled map, so a test's fixture is
 * held to the same descriptor validation production is: a fake with a mistyped `titleField` throws
 * here rather than silently making a test pass against a shape the real registry would reject.
 */
export function createFakeEntitiesRegistryPort(
  ports: Record<string, AdminEntityPort<AdminEntityDescriptor>>,
): EntitiesRegistryPort {
  const registry = createAdminEntityRegistry(ports);
  return {
    listEntities: () => listErasedEntityPorts(registry),
    getEntity: (name) => getErasedEntityPort(registry, name),
  };
}
