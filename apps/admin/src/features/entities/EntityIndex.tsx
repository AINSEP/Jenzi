import { DataTable } from "@jini-ai/admin/react";
import { agentHandle } from "@jini-ai/agentic";
import { buildAgentListHandles } from "@/lib/agent-list-handles";
import { entityHref } from "./rules";
import { useWiredEntityIndex } from "./hooks/use-entity-index.hooks";

/**
 * @file The `entities` panel's index — `/admin/entities`.
 *
 * One sidebar row and one index page rather than a row per entity, because a panel is what
 * `buildNav` derives a row from and panels are frozen at module import. This is the visible cost of
 * registering entities at runtime; the benefit is that every entity lives under one panel's URL
 * space, so an entity can never collide with a panel id.
 */

export interface EntityIndexProps {
  /** Dependency injection seam for tests. */
  useEntityIndexHook?: typeof useWiredEntityIndex;
}

export function EntityIndex({ useEntityIndexHook = useWiredEntityIndex }: EntityIndexProps) {
  const { entities } = useEntityIndexHook();
  const rowHandles = buildAgentListHandles(
    "entity-index-row",
    entities.map(({ descriptor }) => descriptor.name),
  );

  return (
    <div className="page">
      <div
        className="page-header"
        {...agentHandle("entity-index-header", {
          role: "region",
          label: "Registered entities header",
        })}
      >
        <div className="page-header-text">
          <p className="page-kicker">Data</p>
          <h1 className="page-title">Data</h1>
          <p className="page-description">
            Entities this application registered through <code>AdminEntityPort</code>. Each one is
            rendered from its own descriptor — there is no hand-written screen for any of them.
          </p>
        </div>
      </div>

      <DataTable
        rows={[...entities]}
        rowKey={({ descriptor }) => descriptor.name}
        empty={
          <div className="card">
            <div className="empty-state">
              <p>No entities registered.</p>
              <p className="muted-cell">
                Add one to <code>src/entity-registry.ts</code> — nothing else needs to change.
              </p>
            </div>
          </div>
        }
        columns={[
          {
            key: "name",
            header: "Entity",
            cell: ({ descriptor }, index) => (
              <a
                href={entityHref(descriptor.name)}
                {...agentHandle(`${rowHandles[index]}-open`, {
                  role: "link",
                  label: `Open the ${descriptor.labelPlural} list`,
                })}
              >
                {descriptor.labelPlural}
              </a>
            ),
          },
          { key: "key", header: "Name", cell: ({ descriptor }) => <code>{descriptor.name}</code> },
          { key: "title", header: "Title field", cell: ({ descriptor }) => <code>{descriptor.titleField}</code> },
          { key: "fields", header: "Fields", cell: ({ fieldCount }) => fieldCount },
          { key: "relations", header: "Relations", cell: ({ relationCount }) => relationCount },
        ]}
      />
    </div>
  );
}
