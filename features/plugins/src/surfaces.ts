/**
 * @file Runs an enabled plugin's UI through Jini's admin-surfaces (`@jini-ai/agent-plugins/admin-surfaces`):
 * the CSP/headers, action dispatcher, action schema checks and frame attributes are Jini's; this file
 * only maps "enabled plugin + declared file" onto them. No iframe runtime is written here.
 * Transport-free: the shell mounts `serve` and `dispatch` on its routes.
 */
import {
  AdminSurfaceActionError, adminSurfaceFrameAttributes, createAdminSurfaceActionDispatcher, createAdminSurfaceBootstrap,
  type AdminSurfaceActionHandler, type AdminSurfaceActionOutcome, type AdminSurfaceDescriptor,
  readAdminSurfaceFile,
} from '@jini-ai/agent-plugins/admin-surfaces';
import { readInstalledAdminSurfaceFile } from '@jini-ai/agent-plugins/admin-surfaces/node';
import type { PluginsService } from './service.ts';

// The shell's own request limit. No larger file could have been installed, so an older plugin keeps working.
const servedFileBytes = 64 * 1024 * 1024;

/** One admitted surface as the Jini admin frame hook lists it. */
export interface PluginSurfaceSummary { readonly id: string; readonly title: string; readonly src: string; readonly actions: AdminSurfaceDescriptor['actions']; readonly linkOrigins?: readonly string[] }
export type ServeResult =
  | { readonly ok: true; readonly body: string; readonly headers: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly reason: 'disabled' | 'not-found' | 'not-declared' | 'too-large' };

async function admittedPlugin(service: PluginsService, pluginId: string) {
  if (!service.isEnabled(pluginId)) return undefined;
  const plugin = await service.registry.get(pluginId);
  return plugin?.enabled ? plugin : undefined;
}

class AssetMissing extends Error {}

async function serveAdmittedFile({ registry }: PluginsService, pluginId: string, descriptor: AdminSurfaceDescriptor, path: string) {
  const packageRoot = registry.installedRoot?.(pluginId);
  const surface = { plugin: { pluginId, packageRoot: packageRoot ?? '' }, descriptor };
  if (packageRoot) return readInstalledAdminSurfaceFile({ surface, path, maxBytes: servedFileBytes });
  // A registry without a folder (the in-memory one) hands over its own copy of the file.
  try {
    return await readAdminSurfaceFile({ surface, path, async readFile({ filename }) {
      const body = await registry.readFile(pluginId, filename);
      if (body === undefined) throw new AssetMissing();
      return body;
    } });
  } catch (error) {
    if (error instanceof AssetMissing) return { ok: false, reason: 'not-found' } as const;
    throw error;
  }
}

/**
 * @param options.mountPath - URL prefix the shell serves files under; the frame `src` is `<mountPath>/<plugin>/<surface>/<entry>`.
 * @param options.handlers - the host's implementation of each declared action, per plugin (no handler = `action-unavailable`).
 */
export function createPluginSurfaceHost(options: {
  readonly service: PluginsService;
  readonly mountPath: string;
  readonly handlers?: (pluginId: string) => Readonly<Record<string, AdminSurfaceActionHandler<unknown>>>;
}) {
  const { service, mountPath } = options;
  async function surfaceOf(pluginId: string, surfaceId: string): Promise<AdminSurfaceDescriptor | undefined> {
    return (await admittedPlugin(service, pluginId))?.surfaces.find((surface) => surface.id === surfaceId);
  }
  const failure = (code: string, message: string): AdminSurfaceActionOutcome => ({ ok: false, error: { code, message, retryable: false } });
  return {
    async list(pluginId: string, frameSource?: (surface: AdminSurfaceDescriptor) => string): Promise<{ readonly surfaces: readonly PluginSurfaceSummary[] }> {
      const plugin = await admittedPlugin(service, pluginId);
      if (plugin === undefined) return { surfaces: [] };
      return { surfaces: plugin.surfaces.map((surface) => ({
        id: surface.id, title: surface.title, actions: surface.actions,
        src: frameSource?.(surface) ?? `${mountPath}/${pluginId}/${surface.id}/${surface.entry}`,
      })) };
    },
    async serve(required: { readonly pluginId: string; readonly surfaceId: string; readonly path: string }): Promise<ServeResult> {
      if (!service.isEnabled(required.pluginId)) return { ok: false, reason: 'disabled' };
      const descriptor = await surfaceOf(required.pluginId, required.surfaceId);
      if (descriptor === undefined) return { ok: false, reason: 'not-found' };
      return serveAdmittedFile(service, required.pluginId, descriptor, required.path);
    },
    async dispatch(required: { readonly pluginId: string; readonly surfaceId: string; readonly action: string; readonly payload: unknown }): Promise<AdminSurfaceActionOutcome> {
      if (!service.isEnabled(required.pluginId)) return failure('plugin-disabled', 'This plugin is switched off.');
      const descriptor = await surfaceOf(required.pluginId, required.surfaceId);
      if (descriptor === undefined) return failure('surface-not-found', 'This plugin has no such view.');
      const handlers = options.handlers?.(required.pluginId) ?? {};
      return createAdminSurfaceActionDispatcher({ descriptor, handlers }).dispatch({ action: required.action, payload: required.payload, context: { pluginId: required.pluginId } });
    },
    /** Short-lived bootstrap with no secrets: the frame needs none yet. */
    async bootstrap(required: { readonly pluginId: string; readonly surfaceId: string }, nowMs = Date.now()) {
      if (!await surfaceOf(required.pluginId, required.surfaceId)) return undefined;
      return createAdminSurfaceBootstrap({ surfaceId: required.surfaceId, data: { pluginId: required.pluginId }, nowMs });
    },
    /** `sandbox="allow-scripts"`, never `allow-same-origin`, `referrerPolicy="no-referrer"`. */
    frameAttributes: (required: { readonly src: string; readonly title: string }) => adminSurfaceFrameAttributes(required),
  };
}
export { AdminSurfaceActionError };
