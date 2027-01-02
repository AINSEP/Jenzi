import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fixedSdk } from './expo-fake-npm.ts';
import { createPhonePreview } from '../src/server/expo-phone.ts';
import type { PreviewPhoneRunner } from '../src/server/expo-host.ts';
import { linkedLayouts, linkedMetroConfig } from '../src/server/linked.ts';

const expoAppFiles = {
  'package.json': JSON.stringify({ name: 'jenzi-expo-app', main: 'index.js', dependencies: { expo: '58.1.1' } }),
  'app.json': JSON.stringify({ expo: { name: 'Jenzi Expo app', slug: 'jenzi-expo-app' } }),
  'index.js': "import { registerRootComponent } from 'expo';\nimport App from './src/App';\n\nregisterRootComponent(App);\n",
};
const expoFacesFiles = {
  'package.json': JSON.stringify({ name: 'jenzi-expo-app', private: true, dependencies: { expo: '58.1.1' } }),
  'mobile/package.json': JSON.stringify({ name: 'jenzi-expo-app-mobile', private: true, main: 'index.js' }),
  'mobile/app.json': expoAppFiles['app.json'],
  'mobile/index.js': expoAppFiles['index.js'],
};
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

async function listFiles(root: string, dir = root): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.filter(entry => entry.name !== 'node_modules').map(entry =>
    entry.isDirectory() ? listFiles(root, join(dir, entry.name)) : [relative(root, join(dir, entry.name))]));
  return nested.flat().sort();
}

/** Start a phone preview for these files and report what Metro would have been given. */
async function stage(files: Record<string, string>, layout: 'src' | 'faces', appModules?: string,
  { id = 'app-1', name = 'Pocket Steps', linkedLayout, assetBytes, inspect }: {
    id?: string; name?: string; linkedLayout?: keyof typeof linkedLayouts; assetBytes?: Record<string, Uint8Array>;
    inspect?: (root: string, cwd: string) => Promise<void>;
  } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jenzi-phone-stage-'));
  dirs.push(dataDir);
  let seen: { core?: string[]; cwd: string; root: string; files: string[]; appJson: { expo: { slug: string } };
    packageJson: unknown; index: string; metro: string; appModules?: string; help?: string; photo?: Buffer } | undefined;
  const runPhone: PreviewPhoneRunner = async ({ stage: prepareStage, send }) => {
    const { cwd } = await prepareStage({ signal: new AbortController().signal });
    const root = join(dataDir, 'expo', 'phone', (await readdir(join(dataDir, 'expo', 'phone'), { withFileTypes: true })).find(entry => entry.isDirectory())!.name);
    const base = relative(root, cwd);
    const staged = await listFiles(root);
    seen = { core: layout === 'faces' ? await readdir(join(root, 'core')) : undefined, cwd: base, root, files: staged, appJson: JSON.parse(await readFile(join(cwd, 'app.json'), 'utf8')),
      packageJson: JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')), index: await readFile(join(cwd, 'index.js'), 'utf8'),
      help: staged.includes(join(base, 'assets/help.md')) ? await readFile(join(cwd, 'assets/help.md'), 'utf8') : undefined,
      photo: staged.includes('assets/photo.jpg') ? await readFile(join(root, 'assets/photo.jpg')) : undefined,
      metro: await readFile(join(cwd, 'metro.config.cjs'), 'utf8'), appModules: await realpath(join(root, 'app_modules')).catch(() => undefined) };
    await inspect?.(root, cwd);
    send('exp://192.0.2.10:8081');
  };
  const phone = createPhonePreview({ dataDir, sdk: fixedSdk(join(dataDir, 'sdk')), metroConfig: '// metro', runPhone, expoAppFiles, expoFacesFiles, expoDependencies: { react: '19.3.0' } });
  const linked = linkedLayout && { files, modules: join(dataDir, 'linked-sdk'), mobile: linkedLayouts[linkedLayout].mobile,
    metroConfig: linkedMetroConfig(linkedLayouts[linkedLayout]), board: async () => {} };
  await phone.open({ id, signal: new AbortController().signal, send: () => {},
    prepare: async () => ({ app: { name }, files, layout, appModules, linked, assetBytes }) });
  return seen!;
}

describe('a Mobile app on the phone', () => {
  it('stages exact binary bytes for Metro outside the face directory', async () => {
    const photo = Buffer.from([255, 216, 255, 217]);
    const seen = await stage({ 'mobile/src/App.tsx': 'export default null;' }, 'faces', undefined,
      { assetBytes: { 'assets/photo.jpg': photo } });
    expect(seen.photo).toEqual(photo);
    expect(seen.metro).toContain('assets');
  });

  it.each(['src', 'faces'] as const)('keeps Markdown assets for Metro and excludes project docs (%s)', async layout => {
    const prefix = layout === 'faces' ? 'mobile/' : '';
    const help = '# On-device help\n\nPress **Start** to begin.\n';
    const seen = await stage({
      [prefix + 'src/App.tsx']: 'export default function App() { return null; }',
      [prefix + 'assets/help.md']: help,
      'README.md': 'developer notes',
    }, layout);
    expect(seen.files).not.toContain('README.md');
    expect(seen.help).toBe(help);
  });

  // Spec web-mobile-both, slice 2b: a new Mobile app keeps its phone face in mobile/ and shared code in core/.
  it('runs Metro from mobile/ with core/ beside it', async () => {
    const seen = await stage({
      'mobile/src/App.tsx': "import { useSteps } from '../../core/hooks.ts';\nexport default function App() { return null; }\n",
      'core/hooks.ts': 'export function useSteps() { return 3; }\n',
      'README.md': 'not source',
    }, 'faces');
    expect(seen.cwd).toBe('mobile');
    expect(seen.files).toEqual(['core/hooks.ts', 'mobile/app.json', 'mobile/index.js', 'mobile/jenzi-phone-dev.js',
      'mobile/jenzi-phone-entry.js', 'mobile/metro.config.cjs', 'mobile/modules/jenzi-phone/expo-module.config.json',
      'mobile/modules/jenzi-phone/package.json', 'mobile/modules/jenzi-phone/relay.cjs',
      'mobile/package.json', 'mobile/src/App.tsx', 'package.json']);
    expect(seen.appJson).toMatchObject({ expo: { name: 'Pocket Steps' } });
    // Metro must watch core/, or it cannot resolve ../../core imports, and core/ keeps Both's platform import ban.
    expect(seen.metro).toContain('config.watchFolders = [core, modules];');
    expect(seen.metro).toContain('core/ cannot import');
  });

  it('creates the Metro watch folder for a Web app that added Phone without shared files', async () => {
    const seen = await stage({ 'mobile/src/App.tsx': 'export default function App() { return null; }' }, 'faces');
    expect(seen.core).toEqual([]);
  });

  it('refuses a faces app whose only App.tsx is in core/', async () => {
    await expect(stage({
      'core/App.tsx': 'export default function App() { return null; }\n',
      'core/hooks.ts': 'export function useSteps() { return 3; }\n',
    }, 'faces')).rejects.toThrow('Build an Expo app in this workspace before opening the phone preview.');
  });

  it('still runs an app made before slice 2b from its src/ folder', async () => {
    const seen = await stage({ 'src/App.tsx': 'export default function App() { return null; }\n', 'src/hooks.ts': 'export {};\n' }, 'src');
    expect(seen.cwd).toBe('');
    expect(seen.files).toEqual(['app.json', 'index.js', 'jenzi-phone-dev.js', 'jenzi-phone-entry.js', 'metro.config.cjs',
      'modules/jenzi-phone/expo-module.config.json', 'modules/jenzi-phone/package.json', 'modules/jenzi-phone/relay.cjs',
      'package.json', 'src/App.tsx', 'src/hooks.ts']);
    expect(seen.metro).toContain('config.watchFolders = [phoneModules];');
  });

  it.each(['jenzi-phone-dev.js', 'JENZI-phone-entry.js', 'modules/jenzi-phone/relay.cjs'])(
    'rejects a preview-only path collision without touching the source (%s)', async path => {
      const files = { 'mobile/src/App.tsx': 'export default () => null;', ['mobile/' + path]: 'keep this source' };
      await expect(stage(files, 'faces')).rejects.toThrow(/conflicts with the phone preview runtime/);
      expect(files['mobile/' + path]).toBe('keep this source');
    });

  it.each(['src', 'faces', 'linked', 'linked-legacy'] as const)('keeps the Expo Go slug stable per app and distinct for same-name apps (%s)', async kind => {
    const linkedLayout = kind === 'linked' ? 'faces' : kind === 'linked-legacy' ? 'legacy' : undefined;
    const face = linkedLayout ? linkedLayouts[linkedLayout].mobile + '/' : kind === 'src' ? '' : 'mobile/';
    const config = linkedLayout
      ? await readFile(new URL('../../../examples/linked-task-list/mobile/app.json', import.meta.url), 'utf8')
      : expoAppFiles['app.json'];
    const files = {
      ...(linkedLayout && { [linkedLayouts[linkedLayout].core + '/hooks.ts']: 'export {};' }),
      [face + 'app.json']: config, [face + 'package.json']: expoAppFiles['package.json'],
      [face + 'index.js']: expoAppFiles['index.js'], [face + 'src/App.tsx']: 'export default () => null;',
    };
    const slug = async (id: string, name?: string) => {
      const result = await stage(files, face === 'mobile/' ? 'faces' : 'src', undefined, { id, name, linkedLayout });
      return result.appJson.expo.slug;
    };
    const first = await slug('a5f4db62-2867-423a-84ad-191500000001');
    const second = await slug('a5f4db62-2867-423a-84ad-191500000002');
    expect(first).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(second).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(second).not.toBe(first);
    expect(await slug('a5f4db62-2867-423a-84ad-191500000001', 'Renamed')).toBe(first);
    expect(files[face + 'app.json']).toBe(config);
  });

  it.each(['faces', 'legacy'] as const)('keeps linked app settings and entry code when staging %s', async linkedLayout => {
    const face = linkedLayouts[linkedLayout].mobile + '/';
    const appJson = { expo: { name: 'Field Notes', slug: 'field-notes', scheme: 'fieldnotes', plugins: ['expo-camera'],
      android: { permissions: ['CAMERA'] }, ios: { icon: './icon.png' } } };
    const manifest = await readFile(new URL('../../../examples/linked-task-list/mobile/package.json', import.meta.url), 'utf8');
    const entry = "import './src/init';\n" + expoAppFiles['index.js'];
    const seen = await stage({
      [linkedLayouts[linkedLayout].core + '/hooks.ts']: 'export {};',
      [face + 'app.json']: JSON.stringify(appJson), [face + 'package.json']: manifest,
      [face + 'index.js']: entry, [face + 'src/init.js']: 'export {};', [face + 'src/App.tsx']: 'export default () => null;',
    }, linkedLayout === 'faces' ? 'faces' : 'src', undefined, { linkedLayout });
    expect(seen.appJson).toEqual(appJson);
    expect(seen.packageJson).toEqual(JSON.parse(manifest));
    expect(seen.index).toBe(entry);
  });

  // Owner 2026-12-16: the app's own Expo config decides. Jenzi's scaffold only fills files the app does not have.
  it('keeps the app\'s own app.json, package.json and index.js and fills only what is missing', async () => {
    const appJson = { expo: { name: 'Field Notes', slug: 'field-notes', scheme: 'fieldnotes', icon: './assets/icon.png',
      plugins: [['expo-camera', { cameraPermission: 'Take photos of notes' }]] } };
    const seen = await stage({
      'mobile/app.json': JSON.stringify(appJson),
      'mobile/package.json': JSON.stringify({ name: 'field-notes', private: true, main: 'expo-router/entry' }),
      'mobile/app/_layout.tsx': "import { Stack } from 'expo-router';\nexport default function Layout() { return <Stack />; }\n",
      'mobile/app/(tabs)/[id].tsx': 'export default function Note() { return null; }\n',
      'mobile/assets/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    }, 'faces');
    expect(seen.appJson).toEqual(appJson);
    expect(seen.packageJson).toMatchObject({ main: 'expo-router/entry' });
    expect(seen.files).toEqual(expect.arrayContaining(['mobile/app/_layout.tsx', 'mobile/app/(tabs)/[id].tsx', 'mobile/assets/icon.svg',
      'mobile/index.js', 'package.json']));
  });

  // Packages the app added itself (workspace.add_package) resolve before the shared Expo SDK cache.
  it.each(['src', 'faces'] as const)('lets Metro resolve the app\'s own installed packages first (%s layout)', async layout => {
    const deps = await mkdtemp(join(tmpdir(), 'jenzi-app-deps-'));
    dirs.push(deps);
    await mkdir(join(deps, 'node_modules'));
    const entry = layout === 'faces' ? 'mobile/src/App.tsx' : 'src/App.tsx';
    const seen = await stage({ [entry]: 'export default function App() { return null; }\n' }, layout, join(deps, 'node_modules'));
    expect(seen.appModules).toBe(await realpath(join(deps, 'node_modules')));
    expect(seen.metro).toContain('app_modules');
    expect(seen.metro).toContain('nodeModulesPaths.unshift(appModules)');
  });
});

it('stages the inbox and its universal core with app modules alongside the shared SDK', async () => {
  const deps = await mkdtemp(join(tmpdir(), 'jenzi-inbox-stage-'));
  dirs.push(deps);
  const modules = join(deps, 'node_modules');
  const native = '@jini-ai/rn-app-modules';
  const core = '@jini-ai/core';
  const manifests = {
    [native]: { version: '0.1.1', exports: {
      './notifications': { 'react-native': './dist/notifications/index.js' },
      './notifications/core': { import: './dist/notifications/core/index.js' },
    }, dependencies: { [core]: '^0.7.31' }, peerDependencies: { react: '^19.0.0', 'react-native': '*' } },
    [core]: { version: '0.7.46', exports: { './optimistic-concurrency': './optimistic-concurrency.js' } },
  };
  for (const [name, manifest] of Object.entries(manifests)) {
    await mkdir(join(modules, name), { recursive: true });
    await writeFile(join(modules, name, 'package.json'), JSON.stringify(manifest));
  }
  const entries = {
    './dist/notifications/index.js': "export { createNotificationsClient } from './core/index.js'; export function NotificationsInboxView() {}",
    './dist/notifications/core/index.js': "export { RecordVersionConflictError } from '@jini-ai/core/optimistic-concurrency'; export function createNotificationsClient() {}",
  };
  for (const [path, content] of Object.entries(entries)) {
    const target = join(modules, native, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  await writeFile(join(modules, core, 'optimistic-concurrency.js'), 'export class RecordVersionConflictError extends Error {}');
  const screen = "export { NotificationsInboxView as default } from '@jini-ai/rn-app-modules/notifications';";
  const logic = "export { createNotificationsClient } from '@jini-ai/rn-app-modules/notifications/core';";
  for (const layout of ['src', 'faces'] as const) {
    const entry = layout === 'faces' ? 'mobile/src/App.tsx' : 'src/App.tsx';
    const shared = layout === 'faces' ? 'core/inbox/client.ts' : 'src/inbox/client.ts';
    const files = { ...(layout === 'faces' ? expoFacesFiles : expoAppFiles), [entry]: screen, [shared]: logic };
    const seen = await stage(files, layout, modules, {
      linkedLayout: layout === 'faces' ? 'faces' : undefined,
      async inspect(root, cwd) {
        expect(await readFile(join(cwd, 'src/App.tsx'), 'utf8')).toBe(screen);
        expect(await readFile(join(root, shared), 'utf8')).toBe(logic);
        const stagedPackage = join(root, 'app_modules', native);
        expect(await readFile(join(stagedPackage, manifests[native].exports['./notifications']['react-native']), 'utf8'))
          .toContain('NotificationsInboxView');
        expect(await readFile(join(stagedPackage, manifests[native].exports['./notifications/core'].import), 'utf8'))
          .toContain('createNotificationsClient');
        for (const [name, manifest] of Object.entries(manifests)) {
          expect(JSON.parse(await readFile(join(root, 'app_modules', name, 'package.json'), 'utf8'))).toEqual(manifest);
        }
      },
    });
    expect(seen.metro).toContain('nodeModulesPaths.unshift(appModules)');
    expect(seen.metro).toContain('"react"');
    expect(seen.metro).toContain('nodeModulesPaths: [sdkModules]');
  }
});
