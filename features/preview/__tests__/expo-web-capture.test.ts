import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { expoWebCapture } from '../src/server/expo-web-capture.ts';

it('bundles a private phone entry, resolves Expo UI and web variants, and keeps generated imports scoped', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-phone-capture-'));
  const modules = join(dir, 'node_modules');
  const entry = 'mobile/src/App.tsx';
  const capture = (source: string, extra = {}) => expoWebCapture({ modules, entry, core: 'core/',
    files: { [entry]: source, ...extra } });
  try {
    for (const [name, content] of Object.entries({
      'react-native-web/index.js': 'export const AppRegistry = globalThis.registry; export const View = "web-view";',
      '@expo/ui/index.js': 'export { Host } from "./Host";',
      '@expo/ui/Host.web.js': 'export const Host = "expo-host-web";',
      '@expo/ui/Host.js': 'export const Host = "wrong-host";',
      'not-allowed/index.js': 'export const value = "host-only";',
    })) {
      await mkdir(dirname(join(modules, name)), { recursive: true });
      await writeFile(join(modules, name), content);
    }
    const html = await capture(`import { View } from 'react-native'; import { Host } from '@expo/ui';
      import screen from './Screen'; export default () => [View, Host, screen];`, {
      'mobile/src/Screen.web.tsx': 'export default "web-screen";',
      'mobile/src/Screen.tsx': 'export default "wrong-screen";',
    });
    for (const marker of ['web-view', 'expo-host-web', 'web-screen']) expect(html).toContain(marker);
    expect(html).not.toMatch(/wrong-host|wrong-screen/);
    // Owner 2026-12-16: any package the SDK has bundles (no allowlist); a missing one fails with the bundler's own error.
    expect(await capture("import { value } from 'not-allowed'; export default () => value;")).toContain('host-only');
    await expect(capture("import 'not-installed-anywhere'; export default () => null;")).rejects.toThrow(/not-installed-anywhere/);
    for (const name of ['jenzi-phone-entry', 'jenzi-phone-launcher', '../../web/src/App']) {
      await expect(capture(`import '${name}'; export default () => null;`, { 'web/src/App.tsx': 'export {};' }))
        .rejects.toThrow('Unsupported Expo web import: ' + name);
    }
    await expect(capture("import '../../core/model'; export default () => null;", { 'core/model.ts': "import '@expo/ui';" }))
      .rejects.toThrow('core/ cannot import @expo/ui');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
