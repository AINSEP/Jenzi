/** Local admission, containment and file-header adapter until Jini exposes the three host seams. */
import { readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { readAdminSurfaceFile, type AdminSurfaceDescriptor } from '@jini-ai/agent-plugins/admin-surfaces';
import { pathContains } from '@jini-ai/core/primitives';
import type { PluginsService } from './service.ts';

export async function admittedPlugin(service: PluginsService, pluginId: string) {
  if (!service.isEnabled(pluginId)) return undefined;
  const plugin = await service.registry.get(pluginId);
  return plugin?.enabled ? plugin : undefined;
}

class AssetMissing extends Error {}

async function containedRead(root: string, filename: string) {
  const physicalRoot = await realpath(root);
  // Reject a replaced package directory too, even when its parent contains platform symlinks.
  if (physicalRoot !== join(await realpath(dirname(root)), basename(root))) throw new AssetMissing();
  const physicalFile = await realpath(join(physicalRoot, filename));
  if (physicalFile === physicalRoot || !pathContains({ root: physicalRoot, target: physicalFile }, { separator: sep })) {
    throw new AssetMissing();
  }
  return readFile(physicalFile, 'utf8');
}

export async function serveAdmittedFile(service: PluginsService, pluginId: string, descriptor: AdminSurfaceDescriptor, path: string) {
  try {
    return await readAdminSurfaceFile({
      surface: { plugin: { pluginId, packageRoot: '' }, descriptor },
      path,
      async readFile({ filename }) {
        const root = service.registry.installedRoot?.(pluginId);
        const body = root ? await containedRead(root, filename) : await service.registry.readFile(pluginId, filename);
        if (body === undefined) throw new AssetMissing();
        return body;
      },
    });
  } catch (error) {
    if (error instanceof AssetMissing || ['ENOENT', 'ENOTDIR', 'ELOOP', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      return { ok: false, reason: 'not-found' } as const;
    }
    throw error;
  }
}
