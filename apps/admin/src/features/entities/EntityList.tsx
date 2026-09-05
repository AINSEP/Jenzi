import { DataTable } from "@jini-ai/admin/react";
import { agentHandle } from "@jini-ai/agentic";
import type { AdminEntityField, AdminEntityRowData } from "@jini-ai/admin/core";
import { formatTimestamp } from "@/lib/format-timestamp";
import { buildAgentListHandles } from "@/lib/agent-list-handles";
import {
  NEW_ENTITY_ID,
  RELATION_OPTION_LIMIT,
  entitiesIndexHref,
  entityHref,
  type RelationIndex,
} from "./rules";
import { useWiredEntityList } from "./hooks/use-entity-list.hooks";

/**
 * @file The generic entity list — `/admin/entities/{entityName}`.
 *
 * No entity name appears anywhere in this file. Columns, labels, cell rendering and the link target
 * all come from the descriptor the port advertises, which is the claim the whole port exists to
 * make good on.
 *
 * Every piece of state lives in `hooks/use-entity-list.hooks.ts`; what stays here is presentation.
 *
 * ## No column supplies `DataTableColumn.sort`, and that is deliberate
 *
 * `DataTable` sorts client-side, over the rows it was handed — which for this screen is one
 * server-cut page. Adding `sort` to a column here is a genuinely tempting one-liner (`DataTable`
 * would render the caret and the `aria-sort` for free) and it would be wrong: it reorders the
 * visible page only, so at one page it looks perfect and at two pages it silently means nothing.
 * See the hook's file header for where sorting must live instead. This absence needs to survive
 * code review, so it is written down rather than merely being an omission.
 */

export interface EntityListProps {
  entityName: string;
  /** Raw `?limit=` from the route, resolved by the hook. See `resolveEntityPageSize`. */
  limitParam: string | null;
  /** Dependency injection seam for tests — the same convention every other feature here uses. */
  useEntityListHook?: typeof useWiredEntityList;
}

/** One cell, rendered from the field's declared kind alone. */
function EntityCell(props: { field: AdminEntityField; row: AdminEntityRowData; relations: RelationIndex }) {
  const { field, row, relations } = props;
  const value = row[field.name];
  if (value === undefined || value === null) return <span className="muted-cell">—</span>;

  switch (field.kind) {
    case "relation": {
      const id = typeof value === "string" ? value : String(value);
      const title = relations[field.target]?.titles[id];
      // A dangling reference renders as the raw id, visibly marked — never as a blank cell.
      // Nothing enforces referential integrity on a relation (not this port, not any adapter), so
      // a deleted target is a state this screen must be able to show honestly.
      if (title === undefined) {
        return (
          <span className="muted-cell" title={`No ${field.target} with id "${id}"`}>
            {id} <span aria-hidden="true">⚠</span>
          </span>
        );
      }
      return <span>{title}</span>;
    }
    case "json":
      return <code>{JSON.stringify(value)}</code>;
    case "boolean":
      return <span>{value === true ? "Yes" : "No"}</span>;
    case "datetime":
      return <span>{typeof value === "string" ? formatTimestamp(value) : String(value)}</span>;
    default:
      return <span>{String(value)}</span>;
  }
}

export function EntityList({
  entityName,
  limitParam,
  useEntityListHook = useWiredEntityList,
}: EntityListProps) {
  const list = useEntityListHook({ entityName, limitParam });

  if (list.descriptor === null) {
    return <div className="notice error">Unknown entity "{entityName}".</div>;
  }
  const { descriptor } = list;
  if (list.error && !list.rows) return <div className="notice error">{list.error}</div>;
  if (!list.rows) return <div className="notice">Loading {descriptor.labelPlural.toLowerCase()}…</div>;

  const rowHandles = buildAgentListHandles("entity-row", list.rows.map((row) => row.id));
  const truncatedTargets = Object.entries(list.relations)
    .filter(([, target]) => target.truncated)
    .map(([name]) => name);
  const shownFrom = list.offset + 1;
  const shownTo = list.offset + list.rows.length;

  return (
    <div className="page">
      <p className="muted-cell">
        <a href={entitiesIndexHref()}>Data</a> / {descriptor.labelPlural}
      </p>
      <div
        className="page-header"
        {...agentHandle("entity-list-header", {
          role: "region",
          label: "Entity list header — this entity's name and its New button",
        })}
      >
        <div className="page-header-text">
          <p className="page-kicker">Data</p>
          <h1 className="page-title">{descriptor.labelPlural}</h1>
          <p className="page-description">
            Every {descriptor.labelSingular.toLowerCase()} this application has registered.
          </p>
        </div>
        <div className="page-actions">
          <a
            href={entityHref(descriptor.name, NEW_ENTITY_ID)}
            {...agentHandle("entity-list-new", {
              role: "link",
              label: `Create a new ${descriptor.labelSingular}`,
            })}
          >
            <button>New {descriptor.labelSingular.toLowerCase()}</button>
          </a>
        </div>
      </div>

      {list.error ? <div className="notice error">{list.error}</div> : null}

      <DataTable
        rows={[...list.rows]}
        rowKey={(row) => row.id}
        empty={
          <div className="card">
            <div className="empty-state">
              <p>No {descriptor.labelPlural.toLowerCase()} yet.</p>
            </div>
          </div>
        }
        columns={descriptor.fields.map((field) => ({
          key: field.name,
          header: field.label ?? field.name,
          // NO `sort` key. See this file's header — adding one here is the trap.
          cell: (row: AdminEntityRowData, index: number) =>
            field.name === descriptor.titleField ? (
              <a
                href={entityHref(descriptor.name, row.id)}
                {...agentHandle(`${rowHandles[index]}-edit`, {
                  role: "link",
                  label: "Open this row's editor",
                })}
              >
                <EntityCell field={field} row={row} relations={list.relations} />
              </a>
            ) : (
              <EntityCell field={field} row={row} relations={list.relations} />
            ),
        }))}
      />

      <div className="entities-pager">
        <p className="muted-cell">
          {list.rows.length === 0
            ? "No rows"
            : `Showing ${shownFrom}–${shownTo}${list.total === undefined ? "" : ` of ${list.total}`}`}
        </p>
        <div className="editor-actions">
          <button
            type="button"
            className="btn-secondary"
            disabled={!list.hasPrevious}
            onClick={list.goPrevious}
            {...agentHandle("entity-list-previous", { role: "button", label: "Previous page" })}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={!list.hasNext}
            onClick={list.goNext}
            {...agentHandle("entity-list-next", { role: "button", label: "Next page" })}
          >
            Next
          </button>
        </div>
      </div>

      {truncatedTargets.length > 0 ? (
        <p className="muted-cell">
          Showing only the first {RELATION_OPTION_LIMIT} rows of {truncatedTargets.join(", ")} when resolving
          related names; a related row beyond that shows as its id.
        </p>
      ) : null}
    </div>
  );
}
