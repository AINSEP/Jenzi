import type {
  AdminEntityDescriptor,
  AdminEntityRelationField,
  AdminEntityRowData,
  AdminErasedEntityPort,
} from "@jini-ai/admin/core";
import type { QueryKey } from "@/lib/fetch-query";
import { adminHref } from "@/lib/router";

/**
 * @file Pure helpers shared by the three entity screens. No React, no state, no `lib/api`.
 */

/** URL space the `entities` panel owns. One panel, one segment, every entity below it — which is
 *  also why no entity name can ever collide with a panel id. */
export const ENTITIES_SEGMENT = "entities";

/** The id path segment that means "not saved yet" — the same `/new` convention `menus` and
 *  `collections` already use. */
export const NEW_ENTITY_ID = "new";

/** Rows per page when the URL asks for nothing. Matches the admin's other lists. */
export const DEFAULT_ENTITY_PAGE_SIZE = 25;

/** Ceiling on a URL-supplied page size, so `?limit=100000` cannot ask an adapter for one huge page. */
export const MAX_ENTITY_PAGE_SIZE = 200;

/**
 * Rows per page, from the route's `?limit=`.
 *
 * The query parameter is a debug affordance with a real job: at four seeded rows the pager never
 * appears at the default page size, so without a way to shrink it, "pagination works" could only
 * ever be asserted and never observed. Anything unparseable, zero, negative, or over the cap falls
 * back rather than erroring — a bad number in a URL should not be a broken screen.
 *
 * @complexity Time O(1).
 * @overallScore 100
 */
export function resolveEntityPageSize(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_ENTITY_PAGE_SIZE;
  return Math.min(parsed, MAX_ENTITY_PAGE_SIZE);
}

/**
 * How many target rows a relation control loads.
 *
 * Bounded, and the screens say so on screen when a target has more rows than this. The unbounded
 * version of this control is a typeahead backed by `list({ filter: [...] })` on the target's
 * `titleField`, which needs that field to be genuinely queryable against an indexed backend — see
 * `AdminEntityField.queryable`'s own note on why it currently guarantees nothing.
 */
export const RELATION_OPTION_LIMIT = 100;

/**
 * Cache keys for the entity screens.
 *
 * ## Every write invalidates `['entities']`, deliberately
 *
 * The narrow-looking choice — invalidate only the entity that was written — is wrong here, and
 * wrong in a way that shows as correct data. A recipe row stores `authorId` and displays the
 * author's *name*, so renaming an author changes what the RECIPE list renders. Invalidating
 * `['entities', 'author']` refreshes the authors list and leaves every recipe row showing the old
 * name until something else happens to evict it. Entity data here is small and admin writes are
 * rare, so refreshing the whole subtree is the cheap correct answer rather than a cache-key
 * puzzle whose failure mode is a stale name nobody notices.
 */
export const KEYS = {
  all: ["entities"] as QueryKey,
  page: (entity: string, cursor: string | null, limit: number): QueryKey => [
    "entities",
    entity,
    "page",
    cursor ?? "",
    limit,
  ],
  row: (entity: string, id: string): QueryKey => ["entities", entity, "row", id],
  relationTitles: (entity: string): QueryKey => ["entities", entity, "relation-titles"],
} as const;

/** The panel's own index — the list of registered entities. */
export function entitiesIndexHref(): string {
  return adminHref(`/${ENTITIES_SEGMENT}`);
}

/** Route path (no `/admin` base) — what `navigate()` takes. */
export function entityRoutePath(entity: string, id?: string): string {
  return id === undefined ? `/${ENTITIES_SEGMENT}/${entity}` : `/${ENTITIES_SEGMENT}/${entity}/${id}`;
}

/** Absolute href — what an `<a>` takes. */
export function entityHref(entity: string, id?: string): string {
  return adminHref(entityRoutePath(entity, id));
}

/** Every `relation` field on a descriptor, narrowed so `target` is reachable. */
export function relationFieldsOf(
  descriptor: AdminEntityDescriptor,
): readonly AdminEntityRelationField[] {
  return descriptor.fields.filter(
    (field): field is AdminEntityRelationField => field.kind === "relation",
  );
}

/** One relation target's options: what a picker offers, and what a list cell resolves against. */
export interface RelationOptions {
  /** Target rows as `{ id, title }`, in the target's own list order. */
  readonly options: readonly { readonly id: string; readonly title: string }[];
  /** `id` -> title, for O(1) cell rendering. */
  readonly titles: Readonly<Record<string, string>>;
  /** True when the target has more rows than {@link RELATION_OPTION_LIMIT} loaded here. */
  readonly truncated: boolean;
}

/** Relation target name -> its loaded options. Keyed by TARGET, not by field, so two fields
 *  pointing at the same entity share one load. */
export type RelationIndex = Readonly<Record<string, RelationOptions>>;

/**
 * Loads the option set for every distinct relation target on `descriptor`.
 *
 * @param descriptor The entity whose relations need resolving.
 * @param resolve Target name -> its erased port, or `null` when it is not registered.
 * @returns One entry per distinct target. A target that does not resolve is simply absent, and the
 *   screens then render the raw stored id marked as unresolved rather than a blank cell.
 * @complexity One `list` call per distinct target, in parallel; O(targets × limit) rows held.
 * @overallScore 100
 */
export async function loadRelationIndex(
  descriptor: AdminEntityDescriptor,
  resolve: (name: string) => AdminErasedEntityPort | null,
): Promise<RelationIndex> {
  const targets = [...new Set(relationFieldsOf(descriptor).map((field) => field.target))];
  const loaded = await Promise.all(
    targets.map(async (target) => {
      const port = resolve(target);
      if (port === null) return null;
      const page = await port.list({ limit: RELATION_OPTION_LIMIT });
      const { titleField } = port.descriptor;
      const options = page.items.map((row) => ({
        id: row.id,
        title: readTitle(row, titleField) ?? row.id,
      }));
      const titles: Record<string, string> = {};
      for (const option of options) titles[option.id] = option.title;
      // Truncation is read from `nextCursor`, not from `total`: `total` is optional on the port,
      // so an adapter that omits it would make every over-long target silently look complete.
      return [target, { options, titles, truncated: page.nextCursor !== null }] as const;
    }),
  );
  return Object.fromEntries(loaded.filter((entry) => entry !== null));
}

/**
 * A row's human-readable title, or `null` when the descriptor's `titleField` does not resolve to a
 * string on this row.
 *
 * Returns `null` rather than `String(value)` so a caller falls back to the id: a picker rendering
 * the literal text `undefined` for every row is the exact symptom of a mistyped `titleField`, and
 * `createAdminEntityRegistry` already rejects that at startup — this guards the remaining case,
 * where the field is declared correctly and one row simply has no value for it.
 *
 * @complexity Time O(1).
 * @overallScore 100
 */
export function readTitle(row: AdminEntityRowData, titleField: string): string | null {
  const value = row[titleField];
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * The draft a "new" form starts from.
 *
 * Every declared field is present and absent-valued, so each control is controlled from the first
 * render rather than switching from uncontrolled on the first keystroke.
 *
 * The one exception is a REQUIRED boolean, which starts `false`. A checkbox has no third state: an
 * untouched one already means "no", so leaving it absent would block Save on a field the operator
 * has, visibly, already answered — they would have to tick it and untick it to satisfy a
 * requirement the unticked box was expressing all along. An OPTIONAL boolean stays absent, because
 * there "unanswered" and "no" are genuinely different and only the descriptor's author knows which
 * the row means.
 *
 * @complexity Time O(fields).
 * @overallScore 100
 */
export function emptyDraft(descriptor: AdminEntityDescriptor): Record<string, unknown> {
  const draft: Record<string, unknown> = {};
  for (const field of descriptor.fields) {
    draft[field.name] = field.kind === "boolean" && field.required === true ? false : undefined;
  }
  return draft;
}

/** Field names whose declared `required: true` is not satisfied by `draft`. */
export function missingRequiredFields(
  descriptor: AdminEntityDescriptor,
  draft: Record<string, unknown>,
): readonly string[] {
  return descriptor.fields
    .filter((field) => field.required === true)
    .filter((field) => draft[field.name] === undefined || draft[field.name] === "")
    .map((field) => field.name);
}
