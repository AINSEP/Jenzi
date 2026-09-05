import { createAdminEntityRegistry, type AdminEntityErasureOptions } from "@jini-ai/admin/core";
import { authorEntityPort, recipeEntityPort } from "./dummy-recipes-app/entity-ports";

/**
 * @file Every entity this admin renders generically — the one file an application edits to get a
 * screen for one of its own entities.
 *
 * Registering an entity is one line below. Nothing else changes: no `panels.tsx` entry, no
 * `nav.ts` entry, no screen, no route. `features/entities/` reads this registry at render time and
 * derives its columns, its editor controls, and its relation pickers from each descriptor.
 *
 * `createAdminEntityRegistry` validates every descriptor here at module load: a `titleField` that
 * names no field, a `relation` whose `target` is not registered beside it, a duplicated field name,
 * or a key that disagrees with its descriptor's own `name` throws at startup with all of them
 * listed. Both of the first two are otherwise invisible — they render as a picker full of
 * `undefined`s and as a blank column respectively, neither of which reads as a typo.
 */
export const ADMIN_ENTITY_REGISTRY = createAdminEntityRegistry({
  author: authorEntityPort,
  recipe: recipeEntityPort,
});

/**
 * Descriptor-conformance reporting for the erasure step.
 *
 * `eraseEntityPort` needs one `as unknown as` — `create`/`update` take the row type as a parameter,
 * so a descriptor-generic port is genuinely not assignable to any common supertype — and that cast
 * is sound only while an adapter's rows actually match the descriptor it advertises. Nothing in the
 * type system checks that, so this is what does: in a development build every row an adapter
 * returns is walked against its descriptor, and a missing required field, a mistyped value, an
 * unparseable timestamp, or a key the descriptor never declared is reported here.
 *
 * Wired to `console.warn` rather than a throw on purpose: a mistyped cell is a fidelity problem,
 * and taking a working screen down over one bad value would be a worse trade. Empty in a production
 * build, where the check does not run at all — `@jini-ai/admin` writes no diagnostics of its own,
 * so a host that wires no sink pays nothing.
 */
export const ENTITY_ERASURE_OPTIONS: AdminEntityErasureOptions = import.meta.env.DEV
  ? {
      onViolation: (violation) => {
        console.warn(
          `[entity-port] ${violation.entity}.${violation.field} (${violation.operation} of row ${violation.rowId}): ${violation.detail}`,
        );
      },
    }
  : {};
