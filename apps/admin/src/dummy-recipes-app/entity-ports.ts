import type { AdminEntityDescriptor, AdminEntityPort, AdminEntityRow } from "@jini-ai/admin/core";
import { createInMemoryEntityPort } from "@/lib/in-memory-entity-port";
import { authors, recipes } from "./data";

/**
 * @file The dummy Recipes app's two entities, expressed through `AdminEntityPort`.
 *
 * This is the whole of what a vibecoded app writes to get an admin: two descriptors and two
 * adapters. There is no `Recipes.tsx`, no `Authors.tsx`, and nothing in `features/entities/` names
 * either entity — that is the claim this file exists to test.
 *
 * ## Field names are the app's own, unchanged
 *
 * `authorId`, `joinedAt`, `createdAt` and `ingredients` appear below spelled exactly as `data.ts`
 * spells them. `AdminEntityDescriptor` imposes no identifier grammar precisely so that this is
 * possible: an earlier draft of this design carried the CMS content-type grammar
 * (`^[a-z][a-z0-9_]{0,63}$`) onto the admin descriptor, which rejects camelCase and would have
 * forced this file to declare `author_id` and translate on every read and write. That translation
 * layer is the same unearned mapping that made the earlier `Author -> AdminMember` spike lossy. An
 * app should not have to rename its own fields to get an admin.
 *
 * ## What `Recipe` needed that no fixed-shape port could carry
 *
 * - `authorId` is a `relation` to `author`, so the list renders "Priya Nair" where the row stores
 *   `"author-1"`, and the editor offers a picker of real authors rather than a free-text id box.
 * - `ingredients` is a `string[]`. No scalar kind holds it; `json` is the kind that exists for it.
 */

/** `Author`, as `data.ts` already declares it. `bio` is optional here because a row without one is
 *  legitimate — the descriptor states what is required, not what happens to be populated. */
export const authorEntity = {
  name: "author",
  labelSingular: "Author",
  labelPlural: "Authors",
  titleField: "name",
  fields: [
    { name: "name", kind: "text", required: true, queryable: true },
    { name: "email", kind: "text", required: true, queryable: true },
    { name: "bio", kind: "text" },
    { name: "joinedAt", kind: "datetime", required: true, queryable: true, label: "Joined" },
  ],
} as const satisfies AdminEntityDescriptor;

/**
 * `Recipe`, including the relation this whole exercise exists to test.
 *
 * ## `servings`, `rating` and `isPublished` are here to close a blind spot, not because a recipe
 * needs them
 *
 * `AdminEntityFieldKind` is a closed union of seven, and each member is a promise that a rendering
 * layer knows how to display and edit it. This app declared four of them. The other three — and
 * every line of `features/entities/` and `lib/in-memory-entity-port.ts` that handles them — were
 * therefore exercised by nothing that runs in a browser, which is worse than being untested: the
 * acceptance run was GREEN over them, because there was no row on screen that could have been
 * wrong. Removing these three fields restores that, silently.
 *
 * Chosen for the values that break naive code rather than for realism:
 * - `isPublished` is `required`, and `recipe-4` holds `false` — the value a truthiness-based
 *   "is it filled in?" check reads as empty, which would block Save on an unticked box that has
 *   already said "no".
 * - `rating` is a `real` and deliberately NOT `queryable`, so the one adapter every vibecoded app
 *   copies has a live example of the field it must refuse to sort or filter on.
 * - `recipe-4` has no `rating` at all, so the `—` empty cell is rendered by something.
 */
export const recipeEntity = {
  name: "recipe",
  labelSingular: "Recipe",
  labelPlural: "Recipes",
  titleField: "title",
  fields: [
    { name: "title", kind: "text", required: true, queryable: true },
    { name: "authorId", kind: "relation", target: "author", required: true, queryable: true, label: "Author" },
    { name: "servings", kind: "integer", queryable: true, label: "Serves" },
    { name: "rating", kind: "real", label: "Rating" },
    { name: "isPublished", kind: "boolean", required: true, queryable: true, label: "Published" },
    { name: "ingredients", kind: "json" },
    { name: "createdAt", kind: "datetime", required: true, queryable: true, label: "Created" },
  ],
} as const satisfies AdminEntityDescriptor;

/** The compile-time half of the claim: `data.ts`'s own arrays ARE the descriptors' row types, with
 *  no mapping function between them. If a descriptor and `data.ts` ever disagree, these two lines
 *  stop compiling — which is the check, not a comment saying they agree. */
const authorSeed: readonly AdminEntityRow<typeof authorEntity>[] = authors;
const recipeSeed: readonly AdminEntityRow<typeof recipeEntity>[] = recipes;

export const authorEntityPort: AdminEntityPort<typeof authorEntity> = createInMemoryEntityPort(
  authorEntity,
  authorSeed,
);

export const recipeEntityPort: AdminEntityPort<typeof recipeEntity> = createInMemoryEntityPort(
  recipeEntity,
  recipeSeed,
);
