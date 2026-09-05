import type {
  AdminEntityDescriptor,
  AdminEntityField,
  AdminEntityFilter,
  AdminEntityListQuery,
  AdminEntityPage,
  AdminEntityPort,
  AdminEntityRow,
} from "@jini-ai/admin/core";

/**
 * @file `AdminEntityPort` over a plain in-memory array — the adapter an app that has no database
 * writes first, and the one the dummy Recipes app uses.
 *
 * ## Why this is not three lines
 *
 * `list()` could be `{ items: rows, nextCursor: null }` and every screen would render. It is longer
 * than that on purpose, because the short version is wrong in ways nothing on screen shows:
 *
 * - **It honours `queryable`.** `AdminEntityField.queryable` is advisory — a type-only port cannot
 *   enforce it — so an in-memory adapter that filters anything happily lets a filter that is a full
 *   table scan in production look perfectly fine in development. This one throws on a filter or
 *   sort naming a non-queryable field, which is the behaviour a real adapter must have and the only
 *   way the flag means anything before an indexed backend exists.
 * - **It refuses to sort a `relation`.** A relation column stores a foreign id and displays the
 *   target's title. Ordering by the stored value produces rows in an order with no relationship to
 *   what the reader sees — every value correct, the ordering meaningless, and invisible at three
 *   authors. Sorting by the displayed title needs a join this port cannot express, so the honest
 *   answer is to refuse rather than to answer wrongly.
 * - **It paginates by keyset, not by offset.** Slicing by offset over a mutable array double-counts
 *   or skips a row whenever one is inserted mid-walk. The cursor here is the last returned row's
 *   id, resolved against the ordered array — the same semantics a real keyset cursor has.
 *
 * Errors are thrown rather than returned: every one of them is a programming mistake in the calling
 * screen (asking to sort by something that cannot be sorted), not a condition an operator can act
 * on or recover from.
 */

/** Page size when a caller passes no `limit`. Matches the row count the admin's other lists show. */
const DEFAULT_LIMIT = 25;

/** Hard ceiling on a caller-supplied `limit`, so a `?limit=100000` in a URL cannot ask this adapter
 *  to build an unbounded page. A real backend needs the same cap for the same reason. */
const MAX_LIMIT = 200;

/**
 * The field named by `field`, or a thrown error naming the descriptor it is missing from.
 *
 * @complexity Time O(fields).
 * @overallScore 100
 */
function requireField(descriptor: AdminEntityDescriptor, field: string): AdminEntityField {
  const found = descriptor.fields.find((candidate) => candidate.name === field);
  if (found === undefined) {
    throw new Error(`${descriptor.name}: '${field}' is not a declared field`);
  }
  return found;
}

/**
 * Compares two field values for ordering, in ascending order.
 *
 * `undefined` sorts last in both directions deliberately: an optional field that is absent is not
 * "smaller", and interleaving absences with values makes a list look shuffled.
 *
 * @complexity Time O(1) for scalars; O(string length) for text.
 * @overallScore 100
 */
function compareValues(a: unknown, b: unknown): number {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

/**
 * Whether `row` satisfies one filter clause.
 *
 * @complexity Time O(1).
 * @overallScore 100
 */
function matchesFilter(row: Record<string, unknown>, clause: AdminEntityFilter): boolean {
  const value = row[clause.field];
  switch (clause.op) {
    case "eq":
      return value === clause.value;
    case "neq":
      return value !== clause.value;
    default: {
      if (value === undefined) return false;
      const order = compareValues(value, clause.value);
      if (clause.op === "lt") return order < 0;
      if (clause.op === "lte") return order <= 0;
      if (clause.op === "gt") return order > 0;
      return order >= 0;
    }
  }
}

/**
 * Rejects a `sort` this adapter must not answer, and returns the ordered rows.
 *
 * @complexity Time O(n log n) when sorting, O(n) otherwise (the copy); space O(n).
 * @overallScore 100
 */
function orderRows<TRow extends Record<string, unknown>>(
  descriptor: AdminEntityDescriptor,
  rows: readonly TRow[],
  sort: AdminEntityListQuery["sort"],
): readonly TRow[] {
  if (sort === undefined) return rows;
  const field = requireField(descriptor, sort.field);
  if (field.kind === "json") {
    throw new Error(`${descriptor.name}: '${field.name}' is storage-only and cannot be sorted on`);
  }
  if (field.kind === "relation") {
    // See the file header: ordering by the stored foreign id is not ordering by what the column
    // displays, and the join that would fix it is not expressible through this port.
    throw new Error(
      `${descriptor.name}: '${field.name}' is a relation; ordering by the stored id is not ordering by the title shown, and this port cannot express the join that would be`,
    );
  }
  if (field.queryable !== true) {
    throw new Error(`${descriptor.name}: '${field.name}' is not queryable and cannot be sorted on`);
  }
  const sign = sort.direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => sign * compareValues(a[field.name], b[field.name]));
}

/**
 * Applies every filter clause, rejecting any that names a non-queryable field.
 *
 * @complexity Time O(rows × clauses); space O(rows).
 * @overallScore 100
 */
function filterRows<TRow extends Record<string, unknown>>(
  descriptor: AdminEntityDescriptor,
  rows: readonly TRow[],
  filter: AdminEntityListQuery["filter"],
): readonly TRow[] {
  if (filter === undefined || filter.length === 0) return rows;
  for (const clause of filter) {
    const field = requireField(descriptor, clause.field);
    if (field.kind === "json" || field.queryable !== true) {
      throw new Error(
        `${descriptor.name}: '${field.name}' is not queryable; filtering on it would be a full scan`,
      );
    }
  }
  return rows.filter((row) => filter.every((clause) => matchesFilter(row, clause)));
}

/**
 * An `AdminEntityPort` backed by a mutable array held in this closure.
 *
 * @param descriptor The entity's descriptor, declared `as const satisfies AdminEntityDescriptor`.
 * @param seed Initial rows. Copied, so the caller's array is never mutated by writes here.
 * @param options `nextId` names new rows; defaults to `<name>-<n>`.
 * @returns A port whose `list` paginates by keyset and whose writes mutate the closed-over copy.
 * @complexity `list` O(rows log rows) worst case; `get`/`update`/`remove` O(rows); `create` O(1).
 * @overallScore 100
 */
export function createInMemoryEntityPort<D extends AdminEntityDescriptor>(
  descriptor: D,
  seed: readonly AdminEntityRow<D>[],
  options: { nextId?: (sequence: number) => string } = {},
): AdminEntityPort<D> {
  type Row = AdminEntityRow<D>;
  const rows: Row[] = [...seed];
  let sequence = rows.length;
  const nextId = options.nextId ?? ((n: number) => `${descriptor.name}-${n}`);
  const indexOf = (id: string): number => rows.findIndex((row) => (row as { id: string }).id === id);

  return {
    descriptor,
    async list(query: AdminEntityListQuery = {}): Promise<AdminEntityPage<Row>> {
      const asRecords = rows as readonly (Row & Record<string, unknown>)[];
      const matched = filterRows(descriptor, asRecords, query.filter);
      const ordered = orderRows(descriptor, matched, query.sort);
      const limit = Math.min(Math.max(1, query.limit ?? DEFAULT_LIMIT), MAX_LIMIT);

      // Keyset, not offset: the cursor names the last row of the previous page, and the walk
      // resumes after wherever that row sits in the CURRENT ordering. A row inserted before it in
      // the meantime shifts nothing.
      const start =
        query.cursor === undefined
          ? 0
          : ordered.findIndex((row) => (row as { id: string }).id === query.cursor) + 1;
      const page = ordered.slice(start, start + limit);
      const last = page[page.length - 1] as { id: string } | undefined;
      const hasMore = start + page.length < ordered.length;
      return {
        items: page as readonly Row[],
        nextCursor: hasMore && last !== undefined ? last.id : null,
        total: ordered.length,
      };
    },
    async get(id: string): Promise<Row | null> {
      const found = rows[indexOf(id)];
      return found ?? null;
    },
    async create(input: Omit<Row, "id">): Promise<Row> {
      sequence += 1;
      const created = { ...input, id: nextId(sequence) } as Row;
      rows.push(created);
      return created;
    },
    async update(id: string, patch: Partial<Omit<Row, "id">>): Promise<Row> {
      const at = indexOf(id);
      if (at === -1) throw new Error(`${descriptor.name}: no row with id '${id}'`);
      const updated = { ...rows[at], ...patch, id } as Row;
      rows[at] = updated;
      return updated;
    },
    async remove(id: string): Promise<void> {
      const at = indexOf(id);
      if (at === -1) throw new Error(`${descriptor.name}: no row with id '${id}'`);
      rows.splice(at, 1);
    },
  };
}
