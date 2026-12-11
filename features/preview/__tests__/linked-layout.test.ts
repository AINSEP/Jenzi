import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { corePlatformImport } from '../src/server/core-boundary.ts';
import { isLinkedScaffold, isLinkedSourcePath, linkedLayout, linkedLayouts, linkedMetroConfig, linkedStarterFiles } from '../src/server/linked.ts';

const template = fileURLToPath(new URL('../../../examples/linked-task-list/', import.meta.url));
const starter = () => linkedStarterFiles(template);

// Spec web-mobile-both, slice 2: a new Both app is one shared core/ plus a web/ face and a mobile/ face.
describe('the Both starter layout', () => {
  it('starts new Both apps from core/, web/ and mobile/', async () => {
    const files = await starter();
    for (const path of ['core/logic.ts', 'core/ports.ts', 'web/index.html', 'web/src/App.tsx', 'mobile/index.js', 'mobile/src/App.tsx']) {
      expect(Object.keys(files), path).toContain(path);
    }
    expect(Object.keys(files).filter(path => /^(?:apps|packages)\//.test(path))).toEqual([]);
    expect(linkedLayout(files)).toBe(linkedLayouts.faces);
  });

  it('checks core/ with a tsconfig that has no DOM or platform globals, and each face with its own', async () => {
    const files = await starter();
    const shared = JSON.parse(files['tsconfig.json']!);
    expect(shared.include).toEqual(['core']);
    expect(shared.compilerOptions.lib.filter((lib: string) => /^dom/i.test(lib))).toEqual([]);
    expect(shared.compilerOptions.types).toEqual([]);
    expect(JSON.parse(files['web/tsconfig.json']!).compilerOptions.lib).toContain('DOM');
    expect(JSON.parse(files['mobile/tsconfig.json']!).include).toContain('../core');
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

  it('keeps the shell’s board rule pointed at the starter’s core', async () => {
    const preview = await readFile(new URL('../../../apps/shell/server/composition/slices/preview.ts', import.meta.url), 'utf8');
    expect(preview).toContain('examples/linked-task-list/core/logic.ts');
  });
});
