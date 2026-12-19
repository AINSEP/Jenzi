import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { createExpoPreview } from '../src/server/expo-preview.ts';

const load = createRequire(import.meta.url);
type Context = {
  originModulePath: string; nodeModulesPaths: string[]; disableHierarchicalLookup?: boolean;
  resolveRequest: typeof lookup;
};
type Resolver = {
  nodeModulesPaths: string[]; disableHierarchicalLookup?: boolean;
  resolveRequest?: (context: Context, name: string, platform: string) => { filePath: string };
};

// Metro searches the importing package's ancestors before its configured extra paths.
// Keep the two copies on disk so changing only the order of the extra paths cannot pass.
function lookup(context: Context, name: string, _platform: string) {
  const ancestors = context.disableHierarchicalLookup ? [] : createRequire(context.originModulePath).resolve.paths(name) ?? [];
  const candidates = isAbsolute(name) ? [name] : [...ancestors, ...context.nodeModulesPaths].map(dir => join(dir, name));
  for (const candidate of candidates) {
    for (const file of [candidate, candidate + '.js', join(candidate, 'index.js')]) {
      if (file.endsWith('.js') && existsSync(file)) return { type: 'sourceFile', filePath: realpathSync(file) };
    }
  }
  throw new Error('Could not resolve ' + name);
}

async function put(dir: string, path: string, contents = '') {
  const file = join(dir, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents);
}

async function fixturePlugin(sdk: string, name: string, main: string) {
  await put(sdk, name + '/package.json', JSON.stringify({ name, main }));
  await put(sdk, name + '/app.plugin.js', "module.exports = require('./build/withConfig');");
  await put(sdk, name + '/build/withConfig.js', 'module.exports = config => config;');
  await put(sdk, name + '/' + main);
}

it.each(['src', 'faces'] as const)('resolves Expo Go packages to one SDK copy from either importer (%s)', async layout => {
  const dataDir = await realpath(await mkdtemp(join(tmpdir(), 'jenzi-metro-')));
  const sdk = join(dataDir, 'expo', 'sdk-58.1.1', 'node_modules');
  const appModules = join(dataDir, 'deps', 'node_modules');
  const bundled = { 'react-native-worklets': '~1.0.0', 'react-native-reanimated': '~2.0.0', '@fixture/new-native': '~3.0.0',
    'expo-build-properties': '~58.0.12', 'expo-camera': '~58.0.15' };
  const imports = ['react-native-worklets', 'react-native-worklets/runtime', 'react-native-reanimated', 'react', 'react/jsx-runtime',
    '@fixture/new-native', '@fixture/new-native/runtime'];
  const unexpected = () => { throw new Error('Phone staging must not start a server'); };
  const preview = createExpoPreview(dataDir, 'http://127.0.0.1:5410', { bind: unexpected }, {
    expoDependencies: { expo: '58.1.1', react: '19.3.0' }, expoAppFiles: { 'app.json': '{"expo":{}}' },
    expoFacesFiles: { 'mobile/app.json': '{"expo":{}}' },
  }, {
    linkedTemplate: dataDir, linkedWebModules: sdk, isAppId: () => true,
    linkedBoard: { initialBoard: { tasks: [] }, maxTitleLength: 100, reduceBoard: unexpected },
    listenTcp: unexpected, serveStatic: unexpected, enableStaticPreviewStorage: unexpected, previewErrorScript: '',
    async runPhone({ stage, signal, send }) {
      const { cwd } = await stage({ signal });
      const { resolver, server }: { resolver: Resolver; server: { rewriteRequestUrl: (url: string) => string } }
        = load(join(cwd, 'metro.config.cjs'));
      const resolve = (originModulePath: string, name: string) => {
        const context = { ...resolver, originModulePath, resolveRequest: lookup };
        return (resolver.resolveRequest ?? lookup)(context, name, 'android').filePath;
      };
      const fromApp = join(appModules, 'consumer/index.js');
      const wrapper = join(cwd, 'jenzi-phone-entry.js');
      expect(server.rewriteRequestUrl('/index.bundle?platform=android&dev=true&lazy=true'))
        .toBe('/jenzi-phone-entry.bundle?platform=android&dev=true&lazy=true');
      expect(resolve(wrapper, 'jenzi-original-entry')).toBe(join(cwd, 'index.js'));
      expect(() => resolve(fromApp, 'jenzi-original-entry')).toThrow();
      for (const path of ['/index.bundle?platform=ios&dev=false', '/index.bundle?platform=web',
        '/split.bundle?platform=android&dev=true']) expect(server.rewriteRequestUrl(path)).toBe(path);
      const fromSdk = join(sdk, '@expo/ui/index.js');
      for (const name of imports) {
        const expected = join(sdk, name, 'index.js');
        expect(resolve(fromSdk, name), name).toBe(expected);
        expect(resolve(fromApp, name), name).toBe(expected);
      }
      for (const name of ['react-native-worklets-extra', '@fixture/new-native-extra']) {
        expect(resolve(fromApp, name)).toBe(join(appModules, name, 'index.js'));
      }
      expect(resolve(join(cwd, 'src/App.tsx'), 'consumer')).toBe(fromApp);
      expect(resolve(fromApp, 'expo-camera/build/index')).toBe(join(sdk, 'expo-camera/build/index.js'));
      expect(() => resolve(fromApp, 'expo-build-properties/build/withConfig')).toThrow(/config plugin/i);
      if (layout === 'faces') {
        expect(() => resolve(join(cwd, '../core/hooks.ts'), 'react-native-worklets')).toThrow(/core\/ cannot import/);
      }
      send('exp://192.0.2.10:8081');
    },
  });
  try {
    await put(sdk, 'expo/metro-config.js', 'exports.getDefaultConfig = () => ({ resolver: {}, server: { rewriteRequestUrl: url => url } });');
    await put(sdk, '@expo/config/paths.js', `
      const { join, relative } = require('node:path');
      exports.resolveEntryPoint = root => join(root, 'index.js');
      exports.convertEntryPointToRelative = (root, file) => relative(root, file).slice(0, -3);
    `);
    await put(sdk, 'expo/bundledNativeModules.json', JSON.stringify(bundled));
    await put(sdk, '@expo/ui/index.js');
    await put(appModules, 'consumer/index.js');
    for (const dir of [sdk, appModules, join(appModules, 'consumer/node_modules')]) {
      for (const name of Object.keys(bundled)) {
        await put(dir, name + '/package.json', JSON.stringify({ name, main: 'index.js' }));
      }
      for (const name of imports) await put(dir, name + '/index.js');
    }
    await fixturePlugin(sdk, 'expo-build-properties', 'build/withConfig.js');
    await fixturePlugin(sdk, 'expo-camera', 'build/index.js');
    if (layout === 'faces') {
      const generator = fileURLToPath(new URL('../../../development/phone-qa/gen-modules.mts', import.meta.url));
      const probe = join(dataDir, 'modules.generated.ts');
      await promisify(execFile)(process.execPath, [generator, '--sdk', sdk, '--out', probe]);
      const generated = await readFile(probe, 'utf8');
      expect(generated).toContain('require("expo-camera")');
      expect(generated).not.toContain('expo-build-properties');
    }
    for (const name of ['react-native-worklets-extra', '@fixture/new-native-extra']) {
      await put(sdk, name + '/index.js');
      await put(appModules, name + '/index.js');
    }
    const entry = layout === 'faces' ? 'mobile/src/App.tsx' : 'src/App.tsx';
    const sent: string[] = [];
    await preview.phone.open({ id: 'app-1', signal: new AbortController().signal, send: url => sent.push(url),
      prepare: async () => ({ app: { name: 'Pocket Steps' }, layout, files: { [entry]: 'export default () => null;' }, appModules }) });
    expect(sent).toEqual(['exp://192.0.2.10:8081']);
  } finally {
    try { await preview.close(); } finally { await rm(dataDir, { recursive: true, force: true }); }
  }
});
