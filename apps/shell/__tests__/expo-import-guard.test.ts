import { describe, expect, it } from 'vitest';
import { planFeature } from '../server/move-feature.ts';
import { expoDependencies } from '../server/starter.ts';

// CI guard: Jenzi must never refuse a package Expo's own SDK list supports. Expo, Metro and the app's
// package.json decide what a phone screen can import; move-feature only checks the split between faces.
// The list comes from the exact Expo version Jenzi pins, read from the npm CDN, so a new SDK needs no edit here.
async function expoList(): Promise<Record<string, string>> {
  const urls = [`https://cdn.jsdelivr.net/npm/expo@${expoDependencies.expo}/bundledNativeModules.json`,
    `https://unpkg.com/expo@${expoDependencies.expo}/bundledNativeModules.json`];
  const errors: string[] = [];
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (response.ok) return await response.json() as Record<string, string>;
      errors.push(`${url}: HTTP ${response.status}`);
    } catch (error) { errors.push(`${url}: ${(error as Error).message}`); }
  }
  throw new Error('Could not read Expo\'s bundledNativeModules.json. ' + errors.join('; '));
}

// Sub-paths of packages Jenzi installs. Exact-name matching refused these on the phone (QA run 49743558407).
const subPaths = ['@expo/ui/swift-ui', '@expo/ui/swift-ui/modifiers', '@expo/ui/jetpack-compose', 'expo/fetch', 'expo-router/native-tabs'];

function featureWithPhoneImport(name: string) {
  const source = {
    'core/mix.ts': 'export const mix = 1;\n',
    'web/src/App.jsx': "import { mix } from '../../core/mix';\nexport default function App() { return mix; }\n",
    'mobile/src/App.tsx': `import { mix } from '../../core/mix';\nimport * as m from '${name}';\nexport default function App() { return [mix, m]; }\n`,
  };
  return { source, files: Object.keys(source).map(path => ({ from: path, path })) };
}

describe('move-feature accepts every import Expo supports', () => {
  it('lets a phone screen import every package in Expo\'s SDK list and their sub-paths', async () => {
    const names = [...Object.keys(await expoList()), ...subPaths];
    expect(names.length).toBeGreaterThan(100);
    const refused: string[] = [];
    for (const name of names) {
      const { source, files } = featureWithPhoneImport(name);
      await planFeature(source, files).catch((error: Error) => refused.push(`${name}: ${error.message.split('\n')[0]}`));
    }
    expect(refused).toEqual([]);
  }, 120_000);

  it('lets a phone screen import an npm package outside Expo\'s list; Metro reports it if the app has not installed it', async () => {
    const { source, files } = featureWithPhoneImport('date-fns/format');
    await expect(planFeature(source, files)).resolves.toHaveProperty(['mobile/src/App.tsx']);
  });

  it('lets shared core/ import platform-neutral packages, and still keeps platform runtimes out of core/', async () => {
    const source = {
      'core/mix.ts': "import { z } from 'zod';\nexport const mix = z;\n",
      'web/src/App.jsx': "import { mix } from '../../core/mix';\nexport default function App() { return mix; }\n",
    };
    const files = Object.keys(source).map(path => ({ from: path, path }));
    await expect(planFeature(source, files)).resolves.toHaveProperty(['core/mix.ts']);
    const platform = { ...source, 'core/mix.ts': "import { View } from 'react-native';\nexport const mix = View;\n" };
    await expect(planFeature(platform, files)).rejects.toThrow(/core\/ cannot import react-native/);
  });
});
