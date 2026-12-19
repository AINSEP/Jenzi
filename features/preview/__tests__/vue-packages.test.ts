import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { renderVuePreview } from '../src/server/render.ts';

// Owner 2026-12-16: Vue apps get packages like React apps. A package the app installed (deps/) bundles into Preview,
// and a package that imports vue shares the app's single Vue runtime.
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

async function appWith(packages: Record<string, string>) {
  const deps = await mkdtemp(join(tmpdir(), 'jenzi-vue-deps-'));
  dirs.push(deps);
  await writeFile(join(deps, 'package.json'), JSON.stringify({ dependencies: Object.fromEntries(Object.keys(packages).map(name => [name, '1.0.0'])) }));
  for (const [name, source] of Object.entries(packages)) {
    await mkdir(join(deps, 'node_modules', name), { recursive: true });
    await writeFile(join(deps, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'index.js' }));
    await writeFile(join(deps, 'node_modules', name, 'index.js'), source);
  }
  return deps;
}

const host = {
  root: process.cwd(), resolveRuntime: (name: string) => name, errorScript: '', storageScript: '',
  dependencyNames: async (directory: string) => new Set(Object.keys(JSON.parse(await import('node:fs/promises')
    .then(fs => fs.readFile(join(directory, 'package.json'), 'utf8'))).dependencies)),
  packageNameForImport: (path: string) => path.startsWith('@') ? path.split('/').slice(0, 2).join('/') : path.split('/')[0],
};

describe('Vue Preview packages', () => {
  it('uses the explicitly installed Vue for both app code and a dependency that imports Vue', async () => {
    const deps = await appWith({
      vue: 'export const version = "installed-vue";',
      'vue-label': 'import { version } from "vue"; export const label = "label:" + version;',
    });
    const fallback = join(deps, 'host-vue.js');
    await writeFile(fallback, 'export const version = "fallback-vue";');
    const html = await renderVuePreview(host, {
      'src/main.js': 'import { version } from "vue"; import { label } from "vue-label"; document.title = version + label;',
    }, pathToFileURL(fallback), deps);
    expect(html).toContain('installed-vue');
    expect(html).toContain('label:');
    expect(html).not.toContain('fallback-vue');
  });

  it('bundles a package the Vue app installed, sharing the host Vue runtime', async () => {
    const runtimeFile = join(await mkdtemp(join(tmpdir(), 'jenzi-vue-runtime-')), 'vue.js');
    dirs.push(join(runtimeFile, '..'));
    await writeFile(runtimeFile, 'export const createApp = () => ({ mount() {} }); export const RUNTIME = "host-vue";');
    const runtime = pathToFileURL(runtimeFile);
    const deps = await appWith({ 'vue-label': 'import { RUNTIME } from "vue"; export const label = "label-from-deps:" + RUNTIME;' });
    const html = await renderVuePreview(host, {
      'src/main.js': 'import { createApp } from "vue"; import { label } from "vue-label"; createApp().mount(label);',
    }, runtime, deps);
    expect(html).toContain('label-from-deps:');
    expect(html).toContain('host-vue');
  });
});
