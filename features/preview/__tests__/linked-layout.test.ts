import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { corePlatformImport } from '../src/server/core-boundary.ts';
import { dependenciesInstalled } from '../src/server/expo-cache.ts';
import { isLinkedScaffold, isLinkedSourcePath, linkedLayout, linkedLayouts, linkedLockedFiles, linkedMetroConfig, linkedStarterFiles, templateModulesReady } from '../src/server/linked.ts';

const pathFixture = vi.hoisted(() => ({ windowsRelative: false }));
vi.mock('node:path', async importOriginal => {
  const path = await importOriginal<typeof import('node:path')>();
  return { ...path, relative(from: string, to: string) {
    const relative = path.relative(from, to);
    return pathFixture.windowsRelative && from.endsWith('linked-task-list/') ? relative.replaceAll('/', '\\') : relative;
  } };
});

const template = fileURLToPath(new URL('../../../examples/linked-task-list/', import.meta.url));
const starter = () => linkedStarterFiles(template);

// Spec web-mobile-both, slice 2: a new Both app is one shared core/ plus a web/ face and a mobile/ face.
describe('the Both starter layout', () => {
  it('starts new Both apps from core/, web/ and mobile/', async () => {
    const files = await starter();
    expect(JSON.parse(files['jenzi.json']!)).toEqual({ version: 1, faces: ['web', 'mobile'] });
    expect(isLinkedScaffold('jenzi.json')).toBe(false);
    for (const path of ['core/logic.ts', 'core/ports.ts', 'web/index.html', 'web/src/App.tsx', 'mobile/index.js', 'mobile/src/App.tsx']) {
      expect(Object.keys(files), path).toContain(path);
    }
    expect(Object.keys(files).filter(path => /^(?:apps|packages)\//.test(path))).toEqual([]);
    expect(linkedLayout(files)).toBe(linkedLayouts.faces);
  });

  it('discovers source files when native relative paths have Windows separators', async () => {
    pathFixture.windowsRelative = true;
    try {
      const files = await starter();
      expect(files).toHaveProperty(['web/src/App.tsx']);
      expect(files).toHaveProperty(['mobile/src/App.tsx']);
      expect(files).toHaveProperty(['core/logic.ts']);
    } finally { pathFixture.windowsRelative = false; }
  });

  it('checks core/ with a tsconfig that has no DOM or platform globals, and each face with its own', async () => {
    const files = await starter();
    const shared = JSON.parse(files['tsconfig.json']!);
    expect(shared.include).toEqual(['core']);
    expect(shared.compilerOptions.lib.filter((lib: string) => /^dom/i.test(lib))).toEqual([]);
    expect(shared.compilerOptions.types).toEqual([]);
    expect(JSON.parse(files['web/tsconfig.json']!).compilerOptions.lib).toContain('DOM');
    expect(JSON.parse(files['mobile/tsconfig.json']!).include).toContain('../core');
    // The root has `types: []` to keep core DOM-free; the phone face adds Expo's globals (process.env.EXPO_PUBLIC_*, fetch, timers).
    expect(JSON.parse(files['mobile/tsconfig.json']!).compilerOptions?.types).toEqual(['expo/types']);
    for (const [path, source] of Object.entries(files)) {
      if (path.startsWith('core/')) expect(source, path).not.toMatch(/globalThis|window\.|document\.|localStorage|setTimeout\(|new AbortController|typeof fetch/);
    }
  });

  it('lints core/ against react-dom, React Native and Expo imports', async () => {
    const files = await starter();
    const lint = JSON.parse(files['oxlint.json']!);
    const rule = JSON.stringify(lint.overrides.find((entry: { files: string[] }) => entry.files.includes('core/**')).rules['no-restricted-imports']);
    for (const name of ['react-dom', 'react-native', 'react-native-*', 'expo', 'expo-*', '@expo/*']) expect(rule).toContain(`"${name}"`);
    expect(JSON.parse(files['package.json']!).scripts.lint).toMatch(/oxlint -c oxlint\.json/);
  });

  it('puts platform services behind ports: async storage, intent-level navigation and an injected fetch-like client', async () => {
    const ports = (await starter())['core/ports.ts']!;
    for (const port of ['HttpClient', 'KeyValueStorage', 'Navigator']) expect(ports).toMatch(new RegExp(`export type ${port}\\b`));
    expect(ports).toMatch(/getItem[^\n]*Promise/);
    expect(ports).toMatch(/navigate\(intent/);
  });

  it('bans platform imports from core/ in Metro, with no import allowlist for the phone face', async () => {
    const files = await starter();
    expect(files['mobile/metro.config.cjs']).toBe(linkedMetroConfig(linkedLayouts.faces));
    for (const layout of [linkedLayouts.faces, linkedLayouts.legacy]) {
      const config = linkedMetroConfig(layout);
      expect(config).toContain(corePlatformImport.source);
      expect(config).toContain(`'${layout.core}'`);
      expect(config).not.toMatch(/allowed|Unsupported/);
    }
  });

  it('lets the agent edit only the source folders of the app’s own layout', () => {
    expect(isLinkedSourcePath('core/logic.ts', linkedLayouts.faces)).toBe(true);
    expect(isLinkedSourcePath('web/src/App.tsx', linkedLayouts.faces)).toBe(true);
    expect(isLinkedSourcePath('mobile/src/App.tsx', linkedLayouts.faces)).toBe(true);
    expect(isLinkedSourcePath('packages/core/logic.ts', linkedLayouts.faces)).toBe(false);
    expect(isLinkedSourcePath('web/tsconfig.json', linkedLayouts.faces)).toBe(false);
    expect(isLinkedSourcePath('packages/core/logic.ts', linkedLayouts.legacy)).toBe(true);
    expect(isLinkedSourcePath('core/logic.ts', linkedLayouts.legacy)).toBe(false);
    expect(isLinkedScaffold('oxlint.json')).toBe(true);
    expect(isLinkedScaffold('apps/mobile/metro.config.cjs')).toBe(true);
  });
});

// Spec web-mobile-both: phone screens use the universal @expo/ui import first. Expo Go has it since SDK 56.
describe('Expo UI on the phone face', () => {
  it('pins @expo/ui to the version Expo SDK 58 bundles and locks it', async () => {
    const files = await starter();
    const manifest = JSON.parse(files['package.json']!);
    expect(manifest.dependencies.expo).toBe('58.1.1');
    expect(manifest.dependencies['@expo/ui']).toBe('~58.1.0');
    const lock = JSON.parse(files['package-lock.json']!);
    expect(lock.packages[''].dependencies['@expo/ui']).toBe('~58.1.0');
    expect(lock.packages['node_modules/@expo/ui'].version).toMatch(/^58\.1\.\d+$/);
  });

  it('builds the starter phone screen from the universal @expo/ui components', async () => {
    const files = await starter();
    const app = files['mobile/src/App.tsx']!;
    expect(app).toMatch(/from '@expo\/ui'/);
    expect(app).not.toMatch(/@expo\/ui\/(?:swift-ui|jetpack-compose)/);
    expect(app).not.toMatch(/\b(?:TextInput|Pressable|ScrollView|StyleSheet)\b[^\n]*from 'react-native'/);
    expect(files['mobile/src/hooks.ts']).toMatch(/useNativeState/);
  });

  it('serves the phone from the template\'s own packages only when every starter dependency is installed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'jenzi-template-'));
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { expo: '58.1.1', '@expo/ui': '~58.1.0' }, devDependencies: { vite: '7.2.4' } }));
      await mkdir(join(dir, 'node_modules/expo/bin'), { recursive: true });
      await writeFile(join(dir, 'node_modules/expo/bin/cli'), '');
      await writeFile(join(dir, 'node_modules/expo/package.json'), '{}');
      expect(await templateModulesReady(dir)).toBe(false);
      await mkdir(join(dir, 'node_modules/@expo/ui'), { recursive: true });
      await writeFile(join(dir, 'node_modules/@expo/ui/package.json'), '{}');
      expect(await templateModulesReady(dir)).toBe(true);
      // The Mobile SDK uses the same check, so an SDK installed before @expo/ui asks to install again.
      expect(await dependenciesInstalled(join(dir, 'node_modules'), ['expo', '@expo/ui'])).toBe(true);
      expect(await dependenciesInstalled(join(dir, 'node_modules'), ['expo', 'react-native'])).toBe(false);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

// Spec: moving existing apps to the new layout is out of scope, so a Both app made before slice 2 keeps building.
describe('existing Both apps', () => {
  it('still recognises the previous starter’s pinned files', () => {
    const { pinnedDigests } = linkedLayouts.legacy;
    expect(Object.keys(pinnedDigests).sort()).toEqual(['apps/mobile/app.json', 'apps/mobile/index.js', 'apps/mobile/metro.config.cjs',
      'apps/mobile/package.json', 'apps/web/index.html', 'package-lock.json', 'package.json', 'tsconfig.json']);
    const index = "import { registerRootComponent } from 'expo';\nimport App from './src/App';\nregisterRootComponent(App);\n";
    expect(pinnedDigests['apps/mobile/index.js']).toBe(createHash('sha256').update(index).digest('hex'));
    expect(linkedLayout({ 'packages/core/logic.ts': '', 'apps/web/src/App.tsx': '' })).toBe(linkedLayouts.legacy);
  });

  it('accepts a real app from the previous starter: legacy layout, every pinned file by digest, every source editable', async () => {
    // Shared with the real-SDK e2e apps/shell/e2e/linked-legacy-layout.test.mjs: the starter at commit 70284bd.
    const fixture = new URL('../../../apps/shell/e2e/fixtures/linked-legacy-layout.json.gz', import.meta.url);
    const files: Record<string, string> = JSON.parse(gunzipSync(await readFile(fixture)).toString('utf8'));
    const layout = linkedLayout(files);
    expect(layout).toBe(linkedLayouts.legacy);
    for (const path of layout.pinned) expect(createHash('sha256').update(files[path]!).digest('hex'), path).toBe(layout.pinnedDigests![path]);
    const sources = Object.keys(files).filter((path) => !layout.pinned.includes(path));
    expect(sources).toContain('packages/core/logic.ts');
    expect(sources).toContain('apps/mobile/src/App.tsx');
    for (const path of sources) expect(isLinkedSourcePath(path, layout), path).toBe(true);
    expect(linkedMetroConfig(layout)).toContain("'packages/core'");
  });

  // Owner 2026-12-16: only the manifests stay locked, because they describe the node_modules Jenzi supplies. The
  // entry points, app.json, index.html and tsconfig files are the app's own to change.
  it('locks only the package manifests and lockfile, in both layouts', () => {
    expect([...linkedLockedFiles(linkedLayouts.faces)].sort()).toEqual(['mobile/package.json', 'package-lock.json', 'package.json']);
    expect([...linkedLockedFiles(linkedLayouts.legacy)].sort()).toEqual(['apps/mobile/package.json', 'package-lock.json', 'package.json']);
  });
});
