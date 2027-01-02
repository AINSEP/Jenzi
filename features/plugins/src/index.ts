/** @file `@jenzi/plugins`: HTML/JS plugins (sandboxed iframe via Jini admin-surfaces). Imports no app, Electron or feature. */
export { PluginError, type PluginErrorCode } from './errors.ts';
export type { ActivationChange, InstalledPlugin, PluginPackage } from './types.ts';
export type { PluginRegistry } from './ports.ts';
export { MANIFEST_FILENAME, packageLimits, parseManifest, validatePackage, type ParsedManifest } from './manifest.ts';
export { createMemoryPluginRegistry } from './memory.ts';
export { createSqlitePluginRegistry } from './sqlite-store.ts';
export { readPluginFolder } from './folder.ts';
export { createPluginsService, type PluginsService } from './service.ts';
export { createPluginTools, pluginToolCatalog, type PluginToolName, type PluginTool, type PluginSummary, type ToolResult } from './tools.ts';
export { createPluginSurfaceHost, type PluginSurfaceSummary, type ServeResult } from './surfaces.ts';
