import type { Capability } from "./ports.js";

/**
 * The app manifest — the single source of truth for "what this app is".
 * Humans, AI tools, local dev, and (later) cloud deploy all read this.
 *
 * Kept deliberately small for the prototype: one resource model + which
 * providers back which capabilities.
 */

export type FieldType = "string" | "number" | "boolean" | "datetime";

export interface FieldDef {
  name: string;
  type: FieldType;
  required?: boolean;
}

export interface ResourceDef {
  /** e.g. "member" — becomes a table + CRUD + (later) admin + API. */
  name: string;
  fields: FieldDef[];
}

export interface AppManifest {
  name: string;
  /** capability -> provider id (e.g. { db: "sqlite", auth: "better-auth" }). */
  providers: Partial<Record<Capability, string>>;
  resources: ResourceDef[];
}

/** Identity helper for type-checked manifests (the authoring façade). */
export function defineApp(manifest: AppManifest): AppManifest {
  return manifest;
}
