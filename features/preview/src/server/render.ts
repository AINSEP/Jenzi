import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { build, type BuildFailure, type BuildOptions } from 'esbuild';
import { ToolInputError } from '@jini-ai/core';
import { pathContains } from '@jini-ai/core/primitives';
import { readFile, realpath } from 'node:fs/promises';
import { join, posix, relative, sep } from 'node:path';
import { coreImportError, isCorePlatformImport } from './core-boundary.ts';
import { viteImportExtensions } from '../contract.ts';
type WebRenderHost = {
  root: string;
  resolveRuntime: (specifier: string) => string;
  dependencyNames: (directory: string) => Promise<Set<string>>;
  packageNameForImport: (specifier: string) => string | undefined;
  errorScript: string;
  storageScript: string;
};
/** Where a web app's code lives: src/, or (spec web-mobile-both, slice 2b) Both's web/src plus a shared core/. */
export type WebLayout = 'src' | 'faces';
type WebEntry = { platform: 'react'; deps?: string; layout: WebLayout; standalone?: boolean } | { platform: 'vue'; runtimeAsset: URL; deps?: string };
const webRoots: Record<WebLayout, readonly string[]> = { src: ['src/'], faces: ['web/src/', 'core/'] };

// Vite does not try the last three; Preview always has.
const previewExtensions = [...viteImportExtensions, '.css', '.cjs', '.cts'];
const bundledImports = new Set(['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', '@jini-ai/ui']);

function inside(directory: string, path: string) {
  return pathContains({ root: directory, target: path }, { separator: sep, caseSensitive: process.platform !== 'win32' })
    && relative(directory, path) !== '';
}
const unsupportedPrefix = 'Unsupported import: ';
const unsupported = (path: string) => ({ errors: [{ text: unsupportedPrefix + path }] });

// Preserve validation handling for callers while distinguishing compiler failures from rejected requests.
export class WorkspaceBuildError extends ToolInputError {
  readonly unresolvedImport?: { path: string; importer: string };

  constructor(diagnostics: BuildFailure['errors']) {
    const message = diagnostics.map(({ location, text }) =>
      location ? `${location.file}:${location.line}: ${text}` : text).join('\n');
    super({ message: message.length > 2000 ? message.slice(0, 2000) + '\n[Cut here. The rest is not shown.]' : message });
    const missing = diagnostics.find(row => row.text.startsWith(unsupportedPrefix));
    if (missing?.location) {
      this.unresolvedImport = {
        path: missing.text.slice(unsupportedPrefix.length),
        importer: missing.location.file.replace(/^workspace:/, ''),
      };
    }
  }
}

export function renderReactPreview(host: WebRenderHost, files: Record<string, string>, deps?: string, layout: WebLayout = 'src', standalone = false, assetBytes?: Record<string, Uint8Array>) {
  return renderWebPreview(host, files, { platform: 'react', deps, layout, standalone }, assetBytes);
}

/** Use one Vue runtime throughout the bundle, preferring the app's approved pin. */
export function renderVuePreview(host: WebRenderHost, files: Record<string, string>, runtimeAsset: URL, deps?: string, assetBytes?: Record<string, Uint8Array>) {
  return renderWebPreview(host, files, { platform: 'vue', runtimeAsset, deps }, assetBytes);
}

function modulePath(node: DefaultTreeAdapterTypes.Element) {
  const type = node.attrs.find(attr => attr.name === 'type');
  if (type?.value.toLowerCase() !== 'module') return;
  const source = node.attrs.find(attr => attr.name === 'src');
  const path = source?.value.replace(/^\.?\//, '').split(/[?#]/)[0];
  if (path?.startsWith('src/') && path === posix.normalize(path)) return path;
}

// Select the project's module entry while keeping all reads inside its virtual source tree.
function htmlEntry(html = '') {
  const document = parse(html, { onParseError(error) {
    // Starter fragments can consist solely of a module script.
    if (error.code !== 'missing-doctype') throw new ToolInputError({ message: 'Could not parse index.html.' });
  } });
  const pending: DefaultTreeAdapterTypes.ChildNode[] = [...document.childNodes].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (!('tagName' in node)) continue;
    if (node.tagName === 'script') {
      const path = modulePath(node);
      if (path) return path;
    }
    pending.push(...[...node.childNodes].reverse());
  }
}

// A faces app starts where its web/index.html says, as its exported Vite build does.
function facesEntry(files: Record<string, string>) {
  const named = htmlEntry(files['web/index.html']);
  return [named && `web/${named}`, 'web/src/main.jsx'].find((path) => path && Object.hasOwn(files, path)) || 'web/src/main.tsx';
}

function webEntryOptions(entry: WebEntry, files: Record<string, string>): BuildOptions {
  return {
    entryPoints: [entry.platform === 'vue' ? htmlEntry(files['index.html']) ?? 'src/main.js' : entry.layout === 'faces' ? facesEntry(files) : 'src/main.jsx'],
    jsx: entry.platform === 'react' ? 'automatic' : undefined,
    // Compile away the starter's optional host callback only for public builds.
    define: entry.platform === 'react' && entry.standalone ? { 'globalThis.__jenziPreviewRenderFault': 'undefined' } : undefined,
  };
}

// Compile once through the same virtual filesystem and pinned import policy for all web outputs.
async function compileWebBundle({ root, resolveRuntime, dependencyNames, packageNameForImport }: WebRenderHost,
  files: Record<string, string>, entry: WebEntry, assetBytes: Record<string, Uint8Array> = {}) {
  if (!Object.keys(files).length) return null;
  const { deps } = entry;
  const names = deps ? await dependencyNames(deps) : new Set<string>();
  const modules = deps && names.size ? await realpath(join(deps, 'node_modules')).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  }) : undefined;
  const bundle = await build({
    absWorkingDir: root,
    ...webEntryOptions(entry, files),
    outdir: 'preview',
    bundle: true,
    write: false,
    minify: true,
    logLevel: 'silent',
    plugins: [{ name: 'workspace-files', setup(builder) {
      const resolvingDependency = Symbol();
      if (entry.platform === 'vue' && !names.has('vue')) {
        // Read via the host so this works for assets inside Electron's ASAR too.
        builder.onResolve({ filter: /^vue$/ }, () => ({ path: 'vue', namespace: 'host-vue' }));
        builder.onLoad({ filter: /^vue$/, namespace: 'host-vue' }, async () => ({
          contents: await readFile(entry.runtimeAsset), loader: 'js',
        }));
      }
      builder.onResolve({ filter: /.*/ }, async ({ path, importer, namespace, kind, resolveDir, pluginData }) => {
        if (pluginData === resolvingDependency) return;
        // core/ is shared with a phone face, so it never imports a browser or phone runtime, as in a Both app.
        if (namespace === 'workspace' && importer.startsWith('core/') && isCorePlatformImport(path)) {
          return { errors: [{ text: coreImportError(path) }] };
        }
        const fromDisk = namespace === 'file' && Boolean(importer);
        const fromPackage = fromDisk && modules && inside(modules, importer);
        // Pinned shell packages use ordinary resolution. App-installed packages may
        // share that runtime but cannot resolve other files outside deps.
        if (fromDisk && !fromPackage) return;
        if (entry.platform === 'react' && bundledImports.has(path)) return { path: resolveRuntime(path) };
        const name = !fromDisk && kind !== 'entry-point' && packageNameForImport(path);
        if (modules && (fromPackage || name && names.has(name))) {
          const nested = fromPackage && !(entry.platform === 'vue' && path === 'vue');
          const resolved = await builder.resolve(path, { kind, namespace: 'file',
            importer: nested ? importer : '', resolveDir: nested ? resolveDir : deps,
            pluginData: resolvingDependency });
          if (resolved.errors.length || resolved.external) return unsupported(path);
          if (resolved.namespace === 'empty') return { path: resolved.path, namespace: 'empty' };
          if (resolved.namespace !== 'file') return unsupported(path);
          const target = await realpath(resolved.path);
          if (!inside(modules, target)) return unsupported(path);
          return { path: target, namespace: 'file', sideEffects: resolved.sideEffects, suffix: resolved.suffix, warnings: resolved.warnings };
        }
        const resolved = path.startsWith('.') ? posix.join(posix.dirname(importer), path) : importer ? '' : path;
        if (Object.hasOwn(assetBytes, resolved)) return { path: resolved, namespace: 'workspace-asset' };
        if ((entry.platform === 'react' ? webRoots[entry.layout] : webRoots.src).some((root) => resolved.startsWith(root))) {
          const candidates = [resolved, ...previewExtensions.map((ext) => resolved + ext),
            ...previewExtensions.map((ext) => `${resolved}/index${ext}`)];
          const match = candidates.find((candidate) => Object.hasOwn(files, candidate));
          if (match) return { path: match, namespace: 'workspace' };
        }
        return unsupported(path);
      });
      builder.onLoad({ filter: /.*/, namespace: 'workspace-asset' }, ({ path }) => ({ contents: assetBytes[path], loader: 'dataurl' }));
      builder.onLoad({ filter: /.*/, namespace: 'workspace' }, ({ path }) => ({
        contents: files[path], loader: (/\.[cm]?js$/i.test(path) ? 'jsx' : /\.[cm]?ts$/i.test(path) ? 'ts' : /\.svg$/i.test(path) ? 'dataurl'
          : posix.extname(path).slice(1).toLowerCase()) as 'jsx' | 'tsx' | 'ts' | 'css' | 'json' | 'dataurl',
      }));
    } }],
  }).catch((error: BuildFailure) => {
    const diagnostics = error.errors?.filter(({ location, pluginName }) =>
      location?.namespace === 'workspace' || location?.file.startsWith('workspace:') || pluginName === 'workspace-files');
    if (diagnostics?.length) throw new WorkspaceBuildError(diagnostics);
    throw error;
  });
  const script = bundle.outputFiles.find(({ path }) => path.endsWith('.js'))?.text ?? '';
  const style = bundle.outputFiles.find(({ path }) => path.endsWith('.css'))?.text ?? '';
  return { script, style };
}

/** Public assets use the production entry, without Preview's storage, diagnostics or script wrapper. */
export function compileReactAssets(host: WebRenderHost, files: Record<string, string>, deps: string, layout: WebLayout, assetBytes?: Record<string, Uint8Array>) {
  return compileWebBundle(host, files, { platform: 'react', deps, layout, standalone: true }, assetBytes);
}

/** Bundle virtual source and the platform's allowed runtime imports. */
async function renderWebPreview(host: WebRenderHost,
  files: Record<string, string>, entry: WebEntry, assetBytes?: Record<string, Uint8Array>): Promise<string | null> {
  const result = await compileWebBundle(host, files, entry, assetBytes);
  if (!result) return null;
  const { script, style } = result;
  const { errorScript, storageScript } = host;
  if (entry.platform === 'react' && entry.standalone) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Web app</title><style>${style.replace(/<\/style/gi, '<\\/style')}</style></head><body><div id="root"></div><script>${script.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
  }
  const title = entry.platform === 'vue' ? 'Vue preview' : 'React preview';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${style.replace(/<\/style/gi, '<\\/style')}</style><script>${errorScript}</script>${storageScript}</head><body><div id="root"></div><script type="application/x-jenzi-preview" data-jenzi-entry="classic">${script.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}
