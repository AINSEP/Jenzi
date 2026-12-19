import { describe, expect, it } from 'vitest';
import { planFeature } from '../server/move-feature.ts';
import expoCatalog from '../../../features/preview/src/server/assets/expo/bundledNativeModules.json' with { type: 'json' };

// Jenzi accepts every package in the exact pinned Expo catalog. The linked-starter CI job
// compares this offline copy byte for byte with the locked Expo dependency.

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
    const names = [...Object.keys(expoCatalog), ...subPaths];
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
