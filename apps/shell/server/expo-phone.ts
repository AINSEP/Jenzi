import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AppSummary, Files } from '../src/shared/contracts.ts';
import { runPhonePreview, type PhoneBuild } from './expo-phone-lan.ts';
import type { PortPlan } from './port-plan.ts';
import { expoAppFiles, expoDependencies } from './starter.ts';

type LinkedPhone = { files: Files; modules: string; metroConfig: string; board: NonNullable<PhoneBuild['board']> };

/** Emit Metro's own watch-folder URLs instead of host-relative dependency paths. */
function phoneAssets(prefix: string, roots: string[]) {
  return `
const { isAbsolute, relative, sep } = require('node:path');
const { realpathSync } = require('node:fs');
const roots = ${JSON.stringify(roots)}.map((root) => realpathSync(root));
module.exports = (asset) => {
  const directory = realpathSync(asset.fileSystemLocation);
  for (let i = 0; i < roots.length; i++) {
    const path = relative(roots[i], directory).split(sep).join('/');
    if (isAbsolute(path) || path === '..' || path.startsWith('../')) continue;
    // Metro prepends projectRoot to the watch folders declared in metro.config.
    const metroRoot = i === 0 ? '[metro-project]' : '[metro-watchFolders]/' + i;
    return { ...asset, httpServerLocation: ${JSON.stringify(prefix + 'assets/?unstable_path=./')}
      + metroRoot + (path && '/' + path) };
  }
  throw new Error('Unsupported phone preview asset location.');
};
`;
}

export function createPhonePreview({ dataDir, expoModules, metroConfig, portPlan }: {
  dataDir: string; expoModules: string; metroConfig: string; portPlan: PortPlan;
}) {
  let session: { signal: AbortSignal; done: Promise<void> } | undefined;

  async function open({ app, files, linked, signal, send }: {
    app: AppSummary; files: Files; linked?: LinkedPhone; signal: AbortSignal; send: (url: string) => void;
  }) {
    if (session) {
      if (!session.signal.aborted) throw new Error('Close the other phone preview in Jenzi before opening a new one.');
      await session.done.catch(() => {});
    }
    signal.throwIfAborted();
    if (session) throw new Error('Another phone preview is starting. Try again.');
    const dir = join(dataDir, 'expo', 'phone');
    let root: string | undefined;
    const done = runPhonePreview({ signal, name: app.name, sdk: expoDependencies.expo, portPlan, send, async stage({ prefix, signal }) {
      await mkdir(dir, { recursive: true });
      root = await realpath(await mkdtemp(join(dir, 'session-')));
      const cwd = linked ? join(root, 'apps/mobile') : root;
      const appPath = linked ? 'apps/mobile/app.json' : 'app.json';
      const configPath = linked ? 'apps/mobile/metro.config.cjs' : 'metro.config.cjs';
      const modules = linked?.modules ?? expoModules;
      const config = JSON.parse((linked?.files ?? expoAppFiles)[appPath]);
      config.expo.name = app.name;
      const projectFiles = linked ? linked.files : {
        ...Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith('src/'))), ...expoAppFiles,
      };
      if (!(linked ? projectFiles['apps/mobile/src/App.tsx'] : projectFiles['src/App.tsx'])) {
        throw new Error('Build an Expo app in this workspace before opening the phone preview.');
      }
      const staged = { ...projectFiles, [appPath]: JSON.stringify(config),
        [configPath]: (linked?.metroConfig ?? metroConfig) + '\n'
          + (linked ? '' : "const phoneModules = require('node:fs').realpathSync(resolve(__dirname, 'node_modules'));\n"
            + 'config.watchFolders = [phoneModules]; config.resolver.nodeModulesPaths = [phoneModules];\n')
          // SDK 58's dev transform injects its public env module into imports from app source.
          + "allowed.add('expo/virtual/env'); allowed.add('react/jsx-dev-runtime');\n"
          + "config.transformer.assetPlugins = [...(config.transformer.assetPlugins ?? []), require.resolve('./phone-assets.cjs')];\n",
        [linked ? 'apps/mobile/phone-assets.cjs' : 'phone-assets.cjs']:
          phoneAssets(prefix, linked ? [cwd, join(root, 'packages'), modules] : [cwd, modules]),
      };
      await symlink(modules, join(root, 'node_modules'), 'dir');
      await Promise.all(Object.entries(staged).map(async ([path, content]) => {
        const dest = join(root!, path);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, content);
      }));
      signal.throwIfAborted();
      return { cwd, cli: join(modules, 'expo/bin/cli'), board: linked?.board };
    } }).finally(async () => {
      try { if (root) await rm(root, { recursive: true, force: true }); }
      finally { session = undefined; }
    });
    session = { signal, done };
    return done;
  }

  return { open };
}
