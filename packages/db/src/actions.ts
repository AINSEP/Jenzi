import type { ProviderRegistry, ResourceDef, Tool, ToolRegistry } from "@chassis/core";

/**
 * db/actions.ts — registers the db domain's AI-callable tools into the registry.
 * Every package does this; the AI discovers them via search_tools rather than
 * having them all preloaded. This is what lets a user say "add a field to
 * members" in chat and have it happen.
 */

const SQL_TYPE: Record<string, string> = {
  string: "TEXT",
  number: "REAL",
  boolean: "INTEGER",
  datetime: "TEXT",
};

export function registerDbActions(tools: ToolRegistry, providers: ProviderRegistry): void {
  const src = { package: "@chassis/db", capability: "db", provider: "sqlite" } as const;

  const ensureTable: Tool = {
    name: "db.ensureResourceTable",
    description: "Create the table for a resource if it does not exist (id + fields).",
    inputSchema: {
      type: "object",
      properties: { resource: { type: "object" } },
      required: ["resource"],
    },
    source: src,
    permissions: ["db:write"],
    async handler(input) {
      const resource = input.resource as ResourceDef;
      const cols = resource.fields
        .map((f) => `"${f.name}" ${SQL_TYPE[f.type] ?? "TEXT"}${f.required ? " NOT NULL" : ""}`)
        .join(", ");
      const sql = `CREATE TABLE IF NOT EXISTS "${resource.name}" (id INTEGER PRIMARY KEY AUTOINCREMENT${cols ? ", " + cols : ""})`;
      await providers.get("db").exec(sql);
      return { ok: true, table: resource.name };
    },
  };

  const addField: Tool = {
    name: "db.addField",
    description: "Add a new column/field to an existing resource table.",
    inputSchema: {
      type: "object",
      properties: {
        resource: { type: "string" },
        name: { type: "string" },
        type: { type: "string", enum: ["string", "number", "boolean", "datetime"] },
      },
      required: ["resource", "name", "type"],
    },
    source: src,
    permissions: ["db:write"],
    async handler(input) {
      const { resource, name, type } = input as { resource: string; name: string; type: string };
      const sql = `ALTER TABLE "${resource}" ADD COLUMN "${name}" ${SQL_TYPE[type] ?? "TEXT"}`;
      await providers.get("db").exec(sql);
      return { ok: true, resource, field: name };
    },
  };

  const listRows: Tool = {
    name: "db.list",
    description: "List rows from a resource table.",
    inputSchema: {
      type: "object",
      properties: { resource: { type: "string" }, limit: { type: "number" } },
      required: ["resource"],
    },
    source: src,
    permissions: ["db:read"],
    async handler(input) {
      const { resource, limit = 50 } = input as { resource: string; limit?: number };
      return providers.get("db").query(`SELECT * FROM "${resource}" LIMIT ?`, [limit]);
    },
  };

  const insertRow: Tool = {
    name: "db.insert",
    description: "Insert a row into a resource table.",
    inputSchema: {
      type: "object",
      properties: { resource: { type: "string" }, values: { type: "object" } },
      required: ["resource", "values"],
    },
    source: src,
    permissions: ["db:write"],
    async handler(input) {
      const { resource, values } = input as { resource: string; values: Record<string, unknown> };
      const keys = Object.keys(values);
      const placeholders = keys.map(() => "?").join(", ");
      const sql = `INSERT INTO "${resource}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${placeholders})`;
      const changes = await providers.get("db").exec(sql, Object.values(values));
      return { ok: true, inserted: changes };
    },
  };

  for (const tool of [ensureTable, addField, listRows, insertRow]) tools.register(tool);
}
