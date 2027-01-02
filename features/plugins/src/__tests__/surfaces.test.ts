import { mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSqlitePluginRegistry, createMemoryPluginRegistry, createPluginsService, createPluginSurfaceHost } from '../index.ts';
import { samplePackage } from '../testing/index.ts';

async function setup() {
  const service = await createPluginsService({ registry: createMemoryPluginRegistry() });
  await service.install(samplePackage());
  const host = createPluginSurfaceHost({ service, mountPath: '/plugin-surface', handlers: () => ({ ping: async ({ payload }) => ({ echo: (payload as { text: string }).text }) }) });
  return { service, host };
}

describe('plugin surface host (Jini admin-surfaces)', () => {
  it('shows nothing for a disabled plugin and serves nothing', async () => {
    const { host, service } = await setup();
    await service.disable('hello-widget');
    expect(await host.list('hello-widget')).toEqual({ surfaces: [] });
    expect(await host.serve({ pluginId: 'hello-widget', surfaceId: 'main', path: 'ui/index.html' })).toMatchObject({ ok: false, reason: 'disabled' });
    expect(await host.dispatch({ pluginId: 'hello-widget', surfaceId: 'main', action: 'ping', payload: { text: 'x' } })).toMatchObject({ ok: false, error: { code: 'plugin-disabled' } });
    expect(await host.bootstrap({ pluginId: 'hello-widget', surfaceId: 'main' })).toBeUndefined();
  });
  it('lists an enabled plugin surface with a src under the mount path', async () => {
    const { host, service } = await setup();
    await service.enable('hello-widget');
    const { surfaces } = await host.list('hello-widget');
    expect(surfaces).toEqual([expect.objectContaining({ id: 'main', title: 'Hello', src: '/plugin-surface/hello-widget/main/ui/index.html', actions: [expect.objectContaining({ name: 'ping' })] })]);
  });
  it('serves declared files with the strict CSP headers and refuses undeclared ones', async () => {
    const { host, service } = await setup();
    await service.enable('hello-widget');
    const entry = await host.serve({ pluginId: 'hello-widget', surfaceId: 'main', path: 'ui/index.html' });
    expect(entry).toMatchObject({ ok: true });
    if (entry.ok) {
      expect(entry.headers['Content-Security-Policy']).toContain("default-src 'none'");
      expect(entry.headers['Content-Security-Policy']).toContain('sandbox allow-scripts');
      expect(entry.headers['X-Content-Type-Options']).toBe('nosniff');
      expect(entry.headers['Access-Control-Allow-Origin']).toBeUndefined();
      const script = await host.serve({ pluginId: 'hello-widget', surfaceId: 'main', path: 'ui/app.js' });
      expect(script).toMatchObject({ ok: true, headers: { 'Access-Control-Allow-Origin': '*', 'Referrer-Policy': 'no-referrer' } });
    }
    expect(await host.serve({ pluginId: 'hello-widget', surfaceId: 'main', path: 'manifest.json' })).toMatchObject({ ok: false, reason: 'not-declared' });
    expect(await host.serve({ pluginId: 'hello-widget', surfaceId: 'main', path: '../x' })).toMatchObject({ ok: false, reason: 'not-declared' });
    expect(await host.serve({ pluginId: 'hello-widget', surfaceId: 'nope', path: 'ui/index.html' })).toMatchObject({ ok: false, reason: 'not-found' });
  });
  it('fails closed when a declared asset is missing or resolves outside the installed root', async () => {
    const dataDir = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'plugin-assets-'));
    let registry: Awaited<ReturnType<typeof createSqlitePluginRegistry>> | undefined;
    try {
      registry = await createSqlitePluginRegistry({ dataDir });
      const service = await createPluginsService({ registry });
      const host = createPluginSurfaceHost({ service, mountPath: '/plugin-surface' });
      await service.install(samplePackage());
      await service.enable('hello-widget');
      const read = () => host.serve({ pluginId: 'hello-widget', surfaceId: 'main', path: 'ui/app.js' });
      const app = join(dataDir, 'plugins/hello-widget/ui/app.js');
      const outside = join(dataDir, 'outside.js');
      await unlink(app);
      await writeFile(outside, 'outside marker');
      await symlink(outside, app);
      await expect(read()).resolves.toMatchObject({ ok: false, reason: 'not-found' });
      await unlink(app);
      await expect(read()).resolves.toMatchObject({ ok: false, reason: 'not-found' });
      await symlink(join(dataDir, 'plugins/hello-widget/jenzi.plugin.json'), app);
      await expect(read()).resolves.toMatchObject({ ok: false, reason: 'not-found' });
      await unlink(app);
      await writeFile(app, 'window.restored = true;');
      await expect(read()).resolves.toMatchObject({ ok: true, body: 'window.restored = true;' });
    } finally { registry?.close(); await rm(dataDir, { recursive: true, force: true }); }
  });
  it('dispatches only declared actions with schema-valid input', async () => {
    const { host, service } = await setup();
    await service.enable('hello-widget');
    const call = (action: string, payload: unknown) => host.dispatch({ pluginId: 'hello-widget', surfaceId: 'main', action, payload });
    expect(await call('ping', { text: 'hi' })).toEqual({ ok: true, result: { echo: 'hi' } });
    expect(await call('ping', { text: 5 })).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
    expect(await call('delete-everything', {})).toMatchObject({ ok: false, error: { code: 'action-undeclared' } });
  });
  it('renders the frame with sandbox allow-scripts and never allow-same-origin', async () => {
    const { host } = await setup();
    const attributes = host.frameAttributes({ src: '/x', title: 'x' });
    expect(attributes.sandbox).toBe('allow-scripts');
    expect(attributes.sandbox).not.toContain('allow-same-origin');
  });
});
