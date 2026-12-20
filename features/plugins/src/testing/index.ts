/**
 * @file `@jenzi/plugins/testing`: the shared contract tests every `PluginRegistry` adapter must pass,
 * plus a sample package builder. The runner takes the test API as an argument so this module
 * does not depend on a test framework.
 */
import type { PluginPackage, PluginRegistry } from '../index.ts';

/** The slice of a test framework the contract needs (vitest and jest both fit). */
export interface ContractHarness {
  readonly describe: (name: string, body: () => void) => void;
  readonly it: (name: string, body: () => Promise<void>) => void;
  readonly expect: (actual: unknown) => any;
}

/** One registry under test; `reopen` builds a NEW registry over the same storage (a restart). */
export interface RegistryUnderTest {
  readonly registry: PluginRegistry;
  readonly reopen: () => Promise<PluginRegistry>;
}

/** A valid one-surface package; override any part. */
export function samplePackage(overrides: { readonly id?: string; readonly manifest?: Record<string, unknown>; readonly files?: Record<string, string> } = {}): PluginPackage {
  const id = overrides.id ?? 'hello-widget';
  const manifest = {
    schemaVersion: 1, id, name: 'Hello widget', version: '1.0.0',
    surfaces: [{
      id: 'main', title: 'Hello', entry: 'ui/index.html', files: ['ui/app.js'],
      actions: [{ name: 'ping', input: { type: 'object', properties: { text: { type: 'string', maxLength: 50 } }, required: ['text'] } }],
    }],
    ...overrides.manifest,
  };
  return {
    manifestRaw: JSON.stringify(manifest),
    files: { 'ui/index.html': '<!doctype html><script src="app.js"></script>', 'ui/app.js': 'window.ready = true;', ...overrides.files },
  };
}

async function rejectsWith(expect: ContractHarness['expect'], work: Promise<unknown>, code: string): Promise<void> {
  let caught: unknown;
  try { await work; } catch (error) { caught = error; }
  expect(caught).toBeDefined();
  expect((caught as { code?: string }).code).toBe(code);
}

/** Registers the registry contract. @param label - the adapter's name in the test titles. */
export function runPluginRegistryContractTests(harness: ContractHarness, label: string, make: () => Promise<RegistryUnderTest>): void {
  const { describe, it, expect } = harness;
  describe(`PluginRegistry contract: ${label}`, () => {
    it('installs a package, lists it disabled, and serves only declared files', async () => {
      const { registry } = await make();
      const installed = await registry.install(samplePackage({ manifest: { metadata: { future: true } } }));
      expect(installed).toMatchObject({ id: 'hello-widget', name: 'Hello widget', version: '1.0.0', enabled: false });
      expect((await registry.list()).map((plugin) => plugin.id)).toEqual(['hello-widget']);
      expect(await registry.readFile('hello-widget', 'ui/app.js')).toBe('window.ready = true;');
      expect(await registry.readFile('hello-widget', 'ui/other.js')).toBeUndefined();
    });
    it('conflicts on a second install of the same id and keeps the first', async () => {
      const { registry } = await make();
      await registry.install(samplePackage());
      await rejectsWith(expect, registry.install(samplePackage({ manifest: { name: 'Other' } })), 'conflict');
      expect((await registry.get('hello-widget'))?.name).toBe('Hello widget');
    });
    it('enables and disables, and refuses to remove an enabled plugin', async () => {
      const { registry } = await make();
      await registry.install(samplePackage());
      expect((await registry.setEnabled('hello-widget', true)).enabled).toBe(true);
      await rejectsWith(expect, registry.remove('hello-widget'), 'enabled');
      expect((await registry.setEnabled('hello-widget', false)).enabled).toBe(false);
      await registry.remove('hello-widget');
      expect(await registry.list()).toEqual([]);
      expect(await registry.readFile('hello-widget', 'ui/app.js')).toBeUndefined();
    });
    it('reports not-found for an unknown id', async () => {
      const { registry } = await make();
      await rejectsWith(expect, registry.setEnabled('nope', true), 'not-found');
      await rejectsWith(expect, registry.remove('nope'), 'not-found');
    });
    it('keeps enabled state and files across a reload', async () => {
      const { registry, reopen } = await make();
      await registry.install(samplePackage());
      await registry.install(samplePackage({ id: 'second-widget' }));
      await registry.setEnabled('hello-widget', true);
      const again = await reopen();
      const byId = Object.fromEntries((await again.list()).map((plugin) => [plugin.id, plugin.enabled]));
      expect(byId).toEqual({ 'hello-widget': true, 'second-widget': false });
      expect(await again.readFile('hello-widget', 'ui/index.html')).toContain('<script');
    });
    it('rejects bad manifests and installs nothing', async () => {
      const { registry } = await make();
      for (const bad of [
        'not json',
        JSON.stringify({ schemaVersion: 1, id: 'Bad_Id', name: 'x', version: '1.0.0', surfaces: [] }),
        JSON.stringify({ schemaVersion: 2, id: 'ok-id', name: 'x', version: '1.0.0', surfaces: [] }),
      ]) await rejectsWith(expect, registry.install({ manifestRaw: bad, files: {} }), 'invalid-manifest');
      const noSurfaces = samplePackage({ manifest: { surfaces: [] } });
      await rejectsWith(expect, registry.install(noSurfaces), 'invalid-manifest');
      const badAction = samplePackage({ manifest: { surfaces: [{ id: 'main', title: 'x', entry: 'ui/index.html', actions: [{ name: 'Bad Name', input: { type: 'object' } }] }] } });
      await rejectsWith(expect, registry.install(badAction), 'invalid-manifest');
      expect(await registry.list()).toEqual([]);
    });
    it('rejects a declared file that is missing', async () => {
      const { registry } = await make();
      const pkg = samplePackage();
      const { 'ui/app.js': _gone, ...files } = pkg.files;
      await rejectsWith(expect, registry.install({ ...pkg, files }), 'missing-file');
    });
    it('rejects path escapes in file names and in declared entries', async () => {
      const { registry } = await make();
      await rejectsWith(expect, registry.install(samplePackage({ files: { '../evil.js': 'x' } })), 'path-escape');
      await rejectsWith(expect, registry.install(samplePackage({ files: { '/abs.js': 'x' } })), 'path-escape');
      const entryEscape = samplePackage({ manifest: { surfaces: [{ id: 'main', title: 'x', entry: '../outside.html', actions: [] }] } });
      await rejectsWith(expect, registry.install(entryEscape), 'invalid-manifest');
      expect(await registry.list()).toEqual([]);
    });
    it('refuses a surface that names a server-side handler module', async () => {
      const { registry } = await make();
      const pkg = samplePackage({ manifest: { surfaces: [{ id: 'main', title: 'x', entry: 'ui/index.html', handlerModule: 'server/h.mjs', actions: [{ name: 'a', input: { type: 'object' }, result: { type: 'object' } }] }] }, files: { 'server/h.mjs': 'export default {}' } });
      await rejectsWith(expect, registry.install(pkg), 'invalid-manifest');
    });
  });
}
