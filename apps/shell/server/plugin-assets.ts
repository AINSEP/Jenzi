import { createAdminSurfaceBootstrap, createAdminSurfaceMount, type AdminSurfaceDescriptor } from '@jini-ai/agent-plugins/admin-surfaces';

type Surface = Pick<AdminSurfaceDescriptor, 'id' | 'entry' | 'files'>;
type Mount = { plugin: string; expiresAt: number; entry: string; modules: Set<string> };
const root = '/api/plugin-assets/';

// Sandboxed module requests cannot carry the owner's cookie. Bind a separate
// Jini mount nonce to just this frame's static files, never to its actions.
export function createPluginAssetMounts(now = Date.now) {
  const active = new Map<string, Mount>();
  let generation = 0;
  return {
    forPlugin(plugin: string) {
      const current = generation;
      return ({ id, entry, files }: Surface) => {
        if (current !== generation) throw new Error('Plugin access changed.');
        const nowMs = now();
        for (const [key, mount] of active) if (mount.expiresAt <= nowMs) active.delete(key);
        if (active.size >= 256) active.delete(active.keys().next().value!);
        const { mountId } = createAdminSurfaceMount({ surfaceId: id });
        const { expiresAt } = createAdminSurfaceBootstrap({ surfaceId: id, data: {}, nowMs });
        const prefix = plugin + '/' + id + '/';
        const modules = new Set(files.filter(path => /\.m?js$/.test(path)).map(path => prefix + path));
        active.set(mountId, { plugin, expiresAt, entry: prefix + entry, modules });
        return root + '~' + mountId + '/' + prefix + entry;
      };
    },
    resolve(path: string, kind: 'entry' | 'module') {
      const match = /^\/api\/plugin-assets\/~([a-f0-9]{32})\/(.+)$/.exec(path);
      if (!match) return;
      const mount = active.get(match[1]!);
      const file = match[2]!;
      if (!mount || mount.expiresAt <= now()) return;
      if (kind === 'entry' ? file === mount.entry : mount.modules.has(file)) return root + file;
    },
    revoke(plugin: string) {
      generation++;
      for (const [key, mount] of active) if (mount.plugin === plugin) active.delete(key);
    },
    reset() {
      generation++;
      active.clear();
    },
  };
}
