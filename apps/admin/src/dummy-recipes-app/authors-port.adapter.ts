import type { AdminMember, AdminMembersPort } from "@jini-ai/admin/core";

import { authors, type Author } from "./data";

/**
 * @file The actual ports-and-adapters spike: this is the ONLY file in the Jenzi repo (as of this
 * writing) that implements a real `@jini-ai/admin/core` port interface — imported from the package
 * itself, not re-declared. Everything else that looks like "a port" in `apps/admin/src/features/*`
 * is a same-shaped-by-convention LOCAL interface (e.g. `features/members/hooks/members-port.hooks
 * .ts`'s `MembersPort`) that happens to resemble the package's port but is a distinct type — see
 * `wire-into-members-screen.hooks.ts` for the shim this file needs to bridge that gap.
 *
 * ## Why `AdminMembersPort`, and why only the `Author` half of the dummy app
 *
 * `AdminMembersPort` was the smallest of the 18 ports in `@jini-ai/admin/core/ports` (48 lines, 4
 * methods, `ports/members.ts`) with a real, already-built screen behind it (`features/members`).
 * `Author` maps onto `AdminMember` well enough (id/email/name/status/timestamps) to implement
 * honestly rather than by force-fitting.
 *
 * `Recipe` — the other half of the dummy app, and the one carrying the `authorId` relation this
 * spike exists to test — has NO adapter here, because no port in the 18-file `ports/` directory has
 * a shape for it. Confirmed by reading every port's exported interface names (`ports/README.md`'s
 * own list): `AdminAuthPort`, `AdminMembersPort`, `AdminMediaPort`, `AdminSettingsPort`,
 * `AdminDatabasePort`, `AdminRecoveryPort`, `AdminIntegrationsPort`, `AdminCommentsPort`,
 * `AdminExtensionsPort`, `AdminAnalyticsPort`, `AdminWorkspacePort`, `AdminSeoPort`,
 * `AdminRedirectsPort`, `AdminMenusPort`, `AdminFormsPort`, `AdminIdentityPort` — every one is a
 * single, fixed-shape, platform-specific capability (operators, media files, redirects, SEO
 * metadata, ...), not a generic "list/show my own entities" port. A `Recipe` (title, ingredients,
 * an author reference) has no coincidental fit anywhere in that list, and there is no 19th "generic
 * content" port to fall back to. The one subsystem in this admin that IS generic over arbitrary
 * entities — `features/collections` (content-types + entries) — is NOT one of these ports at all;
 * it is Tovu-specific CMS wiring straight to `apps/admin/src/lib/api.ts`'s `CollectionsPort`, and
 * that path is closed to relations for an unrelated reason (`lib/api.ts`'s `CONTENT_TYPE_FIELD_KINDS`
 * — see the handoff report for the full chain down to
 * `Jini/packages/cms/src/content-types/index-provisioning.ts`).
 *
 * So the relation this file's own data module (`data.ts`) deliberately models never reaches this
 * adapter at all — not because a field-kind check rejected it, but because there is no port for the
 * referencing entity to implement in the first place. That absence, found by trying, is the
 * empirical answer to "does the relation survive," not a live rejection error.
 */

/** Mutable working copy — `disableMember` needs somewhere to persist the status flip. `data.ts`'s
 *  `authors` stays the untouched seed; this module owns the only mutable view of it. */
const workingAuthors: Author[] = authors.map((author) => ({ ...author }));

/** `AdminMember.status` has no "author" concept — `active`/`pending`/`disabled` is all the port
 *  offers, so every author starts `active` and `disableMember` is the only transition exercised. */
function toAdminMember(author: Author): AdminMember {
  return {
    id: author.id,
    email: author.email,
    name: author.name,
    status: "active",
    createdAt: author.joinedAt,
    updatedAt: author.joinedAt,
    version: 1,
  };
}

const disabledIds = new Set<string>();

function findOrThrow(id: string): Author {
  const author = workingAuthors.find((a) => a.id === id);
  if (!author) throw new Error(`dummy-recipes-app: no author with id "${id}"`);
  return author;
}

/**
 * The real, honest adapter: `Author` rows from a dummy vibecoded app, satisfying
 * `@jini-ai/admin/core`'s actual `AdminMembersPort` type — not a lookalike, the type itself,
 * imported from the package. This is what "a vibecoded app implements the port" looks like in
 * practice: 4 methods, ~15 lines of mapping.
 */
export const recipesAuthorsPort: AdminMembersPort = {
  async listMembers() {
    return workingAuthors.map((author) => ({
      ...toAdminMember(author),
      status: disabledIds.has(author.id) ? "disabled" : "active",
    }));
  },

  async getMember(id) {
    const author = findOrThrow(id);
    return { ...toAdminMember(author), status: disabledIds.has(id) ? "disabled" : "active" };
  },

  async disableMember(id) {
    findOrThrow(id);
    disabledIds.add(id);
    const author = findOrThrow(id);
    return { ...toAdminMember(author), status: "disabled" };
  },

  async requestMemberMagicLink(_input, _options) {
    // Matches the port's documented enumeration-safe contract: always resolves `{ delivered: true
    // }` regardless of whether the address matches a real author. No real email transport in a
    // dummy app — this just logs so the spike is observable from the dev console.
    // eslint-disable-next-line no-console
    console.info("[dummy-recipes-app] magic link requested (not actually sent):", _input.email, _options);
    return { delivered: true };
  },
};
