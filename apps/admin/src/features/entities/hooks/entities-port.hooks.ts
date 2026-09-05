import type { AdminErasedEntityPort } from "@jini-ai/admin/core";

/**
 * @file What the entity screens need from the outside world. Follows the
 * `useX(dependencies)` / `useWiredX()` pair every other feature here uses.
 *
 * ## Note what this interface does NOT declare
 *
 * There is no local `EntityPort` type in this feature — not here, not in any screen, not in any
 * hook. Everything below speaks `AdminErasedEntityPort`, imported from `@jini-ai/admin/core`.
 *
 * That is the actual mitigation for the drift this package's earlier Members spike hit, where a
 * screen was built against a lookalike of `AdminMembersPort` and a correct adapter against the real
 * port still needed a shim. The obvious guard — a test asserting the package's port is assignable
 * to what the screen takes — does not catch that: whoever introduces a local lookalike writes the
 * assignability test against the local type, and it passes forever. Having no local type to drift
 * to is the only version of this that cannot be defeated by the person causing the drift.
 *
 * So this interface is deliberately about REACHING the registry, never about what an entity port
 * is. If a future edit finds itself declaring the shape of `list`/`get`/`create`/`update` in this
 * file, that is the drift, in progress.
 */
export interface EntitiesRegistryPort {
  /** Every registered entity's port, erased, in registration order. */
  listEntities(): readonly AdminErasedEntityPort[];
  /** One entity's port by name, or `null` when nothing is registered under it. `name` comes
   *  straight from a URL segment, so an unregistered or hostile value must answer `null` rather
   *  than resolving to something truthy. */
  getEntity(name: string): AdminErasedEntityPort | null;
}
