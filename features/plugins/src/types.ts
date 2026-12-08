import type { AdminSurfaceDescriptor } from '@jini-ai/agent-plugins/admin-surfaces';

/** A plugin as the app sees it. `surfaces` are Jini admin-surface descriptors (sandboxed iframes). */
export interface InstalledPlugin {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  /** Id of a linked agent plugin (Tovu's two-record model); the bridge mirrors `enabled` into it. */
  readonly agentPlugin?: string;
  readonly enabled: boolean;
  readonly installedAt: string;
  readonly surfaces: readonly AdminSurfaceDescriptor[];
}

/** An installable bundle read into memory: the manifest text plus its declared text files. */
export interface PluginPackage {
  readonly manifestRaw: string;
  readonly files: Readonly<Record<string, string>>;
}

/** The registry's enabled-state change, fired to listeners. */
export interface ActivationChange { readonly id: string; readonly enabled: boolean }
