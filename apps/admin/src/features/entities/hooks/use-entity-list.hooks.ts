import { useState } from "react";
import type { AdminEntityDescriptor, AdminEntityRowData } from "@jini-ai/admin/core";
import { describeApiError } from "@/lib/api";
import { useFetchQuery } from "@/lib/fetch-query";
import { KEYS, loadRelationIndex, resolveEntityPageSize, type RelationIndex } from "../rules";
import { defaultEntitiesRegistryPort } from "./entities-dependencies.hooks";
import type { EntitiesRegistryPort } from "./entities-port.hooks";

/**
 * @file Everything the generic entity LIST does, so `EntityList.tsx` is only markup.
 *
 * ## Sorting is absent here, and its absence is the feature
 *
 * There is no sort state below and `EntityList.tsx` supplies no `DataTableColumn.sort`. That is not
 * an oversight to be filled in later with a one-line "for free" addition — it is the whole reason
 * this hook holds a cursor.
 *
 * `DataTable` sorts CLIENT-side, over the rows it was handed. Handing it a server-paginated page
 * and letting it sort means clicking a header reorders the visible page and nothing else. At four
 * recipes there is exactly one page, so page-order and collection-order are identical and the
 * feature looks correct. At two pages it is silently wrong: every value on screen is right and the
 * ordering means nothing. No value-comparison test detects that.
 *
 * Sorting a generic list is therefore a server concern — `AdminEntityListQuery.sort`, applied by
 * the adapter before the page is cut, with a sort change resetting the cursor walk to its start.
 * Wiring that UI is a deliberate next slice; until it exists, no sort affordance is shown at all,
 * because a control that reorders one page is worse than no control.
 *
 * ## Back-navigation is screen state, not a port capability
 *
 * `AdminEntityPage` carries `nextCursor` and no `prevCursor`, because a backwards keyset walk needs
 * a reversed comparator the port does not express. "Previous" below is this hook remembering the
 * cursors it has already handed out. That history is per-mount: a reload lands on page one, which
 * is honest, and is why the pager labels position rather than claiming a page number.
 */

export interface EntityListController {
  /** `null` when `entityName` names nothing registered — a stale bookmark or a typo'd URL. */
  readonly descriptor: AdminEntityDescriptor | null;
  readonly rows: readonly AdminEntityRowData[] | null;
  /** Relation target -> its loaded titles. Absent for a target that is not registered. */
  readonly relations: RelationIndex;
  /** Total matching rows, when the adapter can count cheaply. */
  readonly total: number | undefined;
  readonly error: string | null;
  readonly loading: boolean;
  readonly hasNext: boolean;
  readonly hasPrevious: boolean;
  readonly goNext: () => void;
  readonly goPrevious: () => void;
  /** Rows before this page, for the "showing X-Y" label. Exact, because the walk is sequential. */
  readonly offset: number;
  readonly limit: number;
}

export interface EntityListDependencies {
  port: EntitiesRegistryPort;
}

export function useEntityList(
  props: { entityName: string; limitParam: string | null },
  deps: EntityListDependencies,
): EntityListController {
  const entity = deps.port.getEntity(props.entityName);
  const limit = resolveEntityPageSize(props.limitParam);

  // Adjusting state when a prop changes, rather than an effect: switching entity or page size
  // invalidates every cursor already walked, and resetting in an effect would issue one fetch
  // against the stale cursor first.
  const walkToken = `${props.entityName}:${limit}`;
  const [previousToken, setPreviousToken] = useState(walkToken);
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null]);
  if (previousToken !== walkToken) {
    setPreviousToken(walkToken);
    setCursors([null]);
  }
  const cursor = cursors[cursors.length - 1] ?? null;

  const page = useFetchQuery({
    key: KEYS.page(props.entityName, cursor, limit),
    enabled: entity !== null,
    fetch: async () => {
      if (entity === null) throw new Error(`No entity registered as '${props.entityName}'`);
      return entity.list(cursor === null ? { limit } : { limit, cursor });
    },
  });

  // One query for every relation target on this descriptor rather than one per field: two fields
  // pointing at the same entity share a load, and the whole index refreshes as a unit.
  const relations = useFetchQuery({
    key: KEYS.relationTitles(props.entityName),
    enabled: entity !== null,
    fetch: async () => {
      if (entity === null) return {};
      return loadRelationIndex(entity.descriptor, (name) => deps.port.getEntity(name));
    },
  });

  const nextCursor = page.data?.nextCursor ?? null;
  return {
    descriptor: entity?.descriptor ?? null,
    rows: page.data?.items ?? null,
    relations: relations.data ?? {},
    total: page.data?.total,
    error: page.error ? describeApiError(page.error, "Failed to load rows") : null,
    loading: page.status === "loading",
    hasNext: nextCursor !== null,
    hasPrevious: cursors.length > 1,
    goNext: () => {
      if (nextCursor !== null) setCursors((walked) => [...walked, nextCursor]);
    },
    goPrevious: () => {
      setCursors((walked) => (walked.length > 1 ? walked.slice(0, -1) : walked));
    },
    offset: (cursors.length - 1) * limit,
    limit,
  };
}

export function useWiredEntityList(props: {
  entityName: string;
  limitParam: string | null;
}): EntityListController {
  return useEntityList(props, { port: defaultEntitiesRegistryPort });
}
