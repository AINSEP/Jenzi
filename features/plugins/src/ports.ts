import type { InstalledPlugin, PluginPackage } from './types.ts';

/** Where installed plugins live. Adapters: memory double, Jini SQLite activation repo plus files. */
export interface PluginRegistry {
  list(): Promise<readonly InstalledPlugin[]>;
  get(id: string): Promise<InstalledPlugin | undefined>;
  /** Installs disabled. @throws PluginError conflict | invalid-manifest | path-escape | missing-file. */
  install(pkg: PluginPackage): Promise<InstalledPlugin>;
  /** @throws PluginError not-found. */
  setEnabled(id: string, enabled: boolean): Promise<InstalledPlugin>;
  /** @throws PluginError not-found | enabled (turn it off first). */
  remove(id: string): Promise<void>;
  /** A declared file's text, or undefined when the plugin or file is unknown. */
  /** Installed package root for the admin-surface host's serving-time containment check. */
  installedRoot?(id: string): string;
  readFile(id: string, path: string): Promise<string | undefined>;
}
