import { dirname, posix } from 'node:path';
import { build, type Loader } from 'esbuild';
import { ToolInputError } from '@jini-ai/core';
import { coreImportError, isCorePlatformImport } from './core-boundary.ts';

// Jenzi's own synthetic module names. Any other bare import is a package: the SDK's node_modules decides (owner 2026-12-16).
const internal = /^jenzi-phone-(?:entry|launcher)$/;
const isPackage = (path: string) => !internal.test(path) && !path.startsWith('.') && !path.startsWith('/');
const extensions = ['.web.tsx', '.web.ts', '.web.jsx', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.json'];

/**
 * Build the app's actual Expo screen for a phone-sized browser. Resolve the app's virtual modules and packages from
 * the installed SDK with React Native Web, never app config, plugins or scripts.
 */
export async function expoWebCapture({ files, modules, entry, core, screen }: {
  files: Record<string, string>; modules: string; entry: string; core: string; screen?: string;
}) {
  const root = posix.dirname(entry) + '/';
  if (screen !== undefined && !/^[a-zA-Z0-9_-]{1,64}$/.test(screen)) throw new ToolInputError({ message: 'Invalid Expo screen ID.' });
  if (!files[entry]) throw new ToolInputError({ message: 'Save the Expo entry screen before capturing it.' });
  const bundle = await build({
    absWorkingDir: dirname(modules), write: false, bundle: true, platform: 'browser', jsx: 'automatic',
    minify: true, logLevel: 'silent', resolveExtensions: extensions, alias: { 'react-native': 'react-native-web' },
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.EXPO_PUBLIC_BOARD_API': 'undefined', __DEV__: 'false' },
    entryPoints: ['jenzi-phone-launcher'],
    plugins: [{ name: 'phone-source', setup(builder) {
      // stdin has no file namespace. Give only the trusted launcher access to the synthetic app entry.
      builder.onResolve({ filter: /^jenzi-phone-launcher$/ }, ({ kind, path }) =>
        kind === 'entry-point' ? { path, namespace: 'launcher' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'launcher' }, () => ({ resolveDir: dirname(modules), contents: `
        import { AppRegistry } from 'react-native-web';
        import App from 'jenzi-phone-entry';
        AppRegistry.registerComponent('main', () => App);
        AppRegistry.runApplication('main', { rootTag: document.getElementById('root') });
      ` }));
      builder.onResolve({ filter: /^jenzi-phone-entry$/, namespace: 'launcher' }, () => ({ path: entry, namespace: 'phone' }));
      builder.onResolve({ filter: /.*/, namespace: 'phone' }, ({ path, importer, kind }) => {
        const shared = importer.startsWith(core);
        if (shared && isCorePlatformImport(path)) return { errors: [{ text: coreImportError(path) }] };
        if (isPackage(path)) return builder.resolve(path, { kind, resolveDir: dirname(modules) });
        const local = posix.join(posix.dirname(importer), path);
        if (path.startsWith('.') && (local.startsWith(core) || !shared && local.startsWith(root))) {
          const candidates = [local, ...extensions.map(ext => local + ext), ...extensions.map(ext => local + '/index' + ext)];
          const found = candidates.find(file => Object.hasOwn(files, file));
          if (found) return { path: found, namespace: 'phone' };
        }
        return { errors: [{ text: 'Unsupported Expo web import: ' + path }] };
      });
      builder.onLoad({ filter: /.*/, namespace: 'phone' }, ({ path }) => ({
        contents: files[path], loader: (/\.js$/i.test(path) ? 'jsx' : posix.extname(path).slice(1).toLowerCase()) as Loader,
      }));
    } }],
  }).catch((error: Error) => { throw new ToolInputError({ message: 'Expo web capture failed. ' + error.message.slice(0, 800) }); });
  const script = bundle.outputFiles[0]!.text.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>html,body,#root{height:100%;margin:0}#root{display:flex;flex-direction:column}</style>
    <div id="root"></div><script>${screen ? 'location.hash=' + JSON.stringify(screen) + ';' : ''}${script}</script>`;
}
