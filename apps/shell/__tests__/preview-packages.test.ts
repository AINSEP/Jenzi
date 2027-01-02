import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { isAppTestPath } from '../server/app-test-layout.ts';
import { previewPackages } from '../server/shipping-packages.ts';

const catalog = Object.fromEntries(['expo', 'react-native', 'expo-camera', 'expo-audio', 'expo-router', 'expo-build-properties',
  'react-native-svg', 'react-native-worklets', 'expo-haptics', '@expo/vector-icons', 'jest-expo'].map(name => [name, '1.0.0']));
let modules: string;
beforeAll(async () => {
  modules = await mkdtemp(join(tmpdir(), 'jenzi-app-packages-'));
  for (const [name, manifest] of Object.entries({
    charts: { dependencies: { drawing: '1' } }, drawing: { peerDependencies: { 'react-native-svg': '*' } },
    buttons: { peerDependencies: { 'expo-haptics': '*' }, peerDependenciesMeta: { 'expo-haptics': { optional: true } } },
    unused: { dependencies: { 'expo-audio': '1' } },
  })) {
    await mkdir(join(modules, name));
    await writeFile(join(modules, name, 'package.json'), JSON.stringify(manifest));
  }
});
afterAll(() => rm(modules, { recursive: true, force: true }));
const needed = async (platform: string, files: Record<string, string>) =>
  (await previewPackages({ platform, files }, [modules], catalog, isAppTestPath)).sort();

it('finds packages in imports, requires, the entry, config plugins and config files of a Mobile app', async () => {
  expect(await needed('expo', {
    'mobile/src/App.tsx': "import { CameraView } from 'expo-camera/next'; import type { A } from 'expo-audio'; const icons = () => require('@expo/vector-icons/Ionicons');",
    'mobile/package.json': '{"main":"expo-router/entry"}',
    'mobile/app.json': '{"expo":{"plugins":[["expo-build-properties",{}],"./local-plugin"]}}',
    'mobile/babel.config.js': "module.exports = { presets: ['babel-preset-expo'], plugins: ['react-native-worklets/plugin'] };",
    'core/left-pad.ts': "export * from 'not-in-the-catalog';",
  })).toEqual(['@expo/vector-icons', 'expo-build-properties', 'expo-camera', 'expo-router', 'react-native-worklets']);
});

it('follows the app’s own packages to what they need, and only the ones the app uses', async () => {
  expect(await needed('expo', { 'mobile/src/App.tsx': "import 'charts'; import 'buttons';" })).toEqual(['expo-haptics', 'react-native-svg']);
});

it('leaves out the web face of a Both app, tests, and files that do not parse yet', async () => {
  expect(await needed('linked', {
    'web/src/App.tsx': "import 'expo-audio';", 'core/rules.ts': "import 'expo-haptics';",
    'mobile/src/App.tsx': "import 'expo-camera';", 'mobile/src/Broken.tsx': "import 'expo-router'; <",
    'mobile/src/App.test.tsx': "import 'jest-expo';",
  })).toEqual(['expo-camera', 'expo-haptics']);
});
