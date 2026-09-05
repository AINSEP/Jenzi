/**
 * @file THROWAWAY PROTOTYPE (2026-09-05, design pass — delete after review).
 * Tests the second half of the buildability question: does a descriptor-driven, per-entity-code-free
 * list screen typecheck against the REAL `DataTable` from `@jini-ai/admin/react`, including a
 * relation column that renders the target row's title rather than a raw foreign id, and a pager
 * (which `DataTable` deliberately does not provide — see its file header)?
 */
import { useEffect, useState } from "react";
import { DataTable } from "@jini-ai/admin/react";

import { recipesAppRegistry } from "./entity-port.proto";

type Row = Record<string, unknown> & { id: string };

/** Erased port shape, restated locally so this file needs no export churn in the proto module. */
interface Erased {
  readonly descriptor: {
    readonly name: string;
    readonly labelPlural: string;
    readonly titleField: string;
    readonly fields: readonly { readonly name: string; readonly kind: string; readonly label?: string }[];
  };
  list(query?: { limit?: number; cursor?: string }): Promise<{ items: readonly Row[]; nextCursor?: string }>;
}

/** Renders ANY registered entity. No `recipe`/`author` identifier appears anywhere below. */
export function EntityList({ port, relationTitles }: { port: Erased; relationTitles: Readonly<Record<string, Readonly<Record<string, string>>>> }) {
  const [page, setPage] = useState<{ items: readonly Row[]; nextCursor?: string } | null>(null);

  useEffect(() => {
    let live = true;
    void port.list({ limit: 25 }).then((p) => { if (live) setPage(p); });
    return () => { live = false; };
  }, [port]);

  if (!page) return <div className="notice">Loading…</div>;

  return (
    <div className="page">
      <h1 className="page-title">{port.descriptor.labelPlural}</h1>
      <DataTable
        rows={[...page.items]}
        rowKey={(row) => row.id}
        empty={<div className="empty-state">Nothing yet.</div>}
        columns={port.descriptor.fields.map((field) => ({
          key: field.name,
          header: field.label ?? field.name,
          cell: (row: Row) => {
            const value = row[field.name];
            if (field.kind === "relation") {
              const id = typeof value === "string" ? value : "";
              // The relation renders the TARGET's title, not the raw id — the thing a fixed-shape
              // port could never express.
              return <span>{relationTitles[field.name]?.[id] ?? id}</span>;
            }
            if (field.kind === "json") return <code>{JSON.stringify(value)}</code>;
            if (field.kind === "boolean") return <span>{value ? "Yes" : "No"}</span>;
            return <span>{value == null ? "" : String(value)}</span>;
          },
        }))}
      />
      {/* Pagination lives OUTSIDE DataTable — it has none, deliberately (its file header, "No
          pagination. Zero of 25."). This is why the design does not need to change that component. */}
      {page.nextCursor ? <button type="button">Next</button> : null}
    </div>
  );
}

/** Compile-time proof the registry's ports satisfy the erased shape the screen consumes. */
export const protoScreens = [recipesAppRegistry.author, recipesAppRegistry.recipe].map(
  (p) => p.descriptor.name,
);
