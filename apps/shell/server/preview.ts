import { build, type BuildFailure } from 'esbuild';
import { ToolInputError } from '@jini-ai/core';
import { realpath } from 'node:fs/promises';
import { isAbsolute, join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { previewErrorScript } from '../src/shared/preview-errors.mjs';
import { previewStorageScript } from '../src/shared/preview-storage.ts';
import type { Files } from '../src/shared/contracts.ts';
import { dependencyNames, packageNameForImport } from './dependencies.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const bundledImports = new Set(['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', '@jini-ai/ui']);

const extensions = ['.jsx', '.js', '.tsx', '.ts', '.css', '.json'];

function inside(directory: string, path: string) {
  const rel = relative(directory, path);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}
const unsupported = (path: string) => ({ errors: [{ text: `Unsupported import: ${path}` }] });

/** Bundle virtual source and the app's approved direct dependencies. */
export async function renderPreview(files: Files, deps?: string): Promise<string | null> {
  if (!Object.keys(files).length) return null;
  const names = deps ? await dependencyNames(deps) : new Set<string>();
  const modules = deps && names.size ? await realpath(join(deps, 'node_modules')).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  }) : undefined;
  const bundle = await build({
    absWorkingDir: root,
    entryPoints: ['src/main.jsx'],
    outdir: 'preview',
    bundle: true,
    jsx: 'automatic',
    write: false,
    minify: true,
    logLevel: 'silent',
    plugins: [{ name: 'workspace-files', setup(builder) {
      const resolvingDependency = Symbol();
      builder.onResolve({ filter: /.*/ }, async ({ path, importer, namespace, kind, resolveDir, pluginData }) => {
        if (pluginData === resolvingDependency) return;
        const fromDisk = namespace === 'file' && Boolean(importer);
        const fromPackage = fromDisk && modules && inside(modules, importer);
        // Pinned shell packages use ordinary resolution. App-installed packages may
        // share that runtime but cannot resolve other files outside deps.
        if (fromDisk && !fromPackage) return;
        if (bundledImports.has(path)) return { path: fileURLToPath(import.meta.resolve(path)) };
        const name = !fromDisk && packageNameForImport(path);
        if (modules && (fromPackage || name && names.has(name))) {
          const resolved = await builder.resolve(path, { kind, namespace: 'file',
            importer: fromPackage ? importer : '', resolveDir: fromPackage ? resolveDir : deps,
            pluginData: resolvingDependency });
          if (resolved.errors.length || resolved.external) return unsupported(path);
          if (resolved.namespace === 'empty') return { path: resolved.path, namespace: 'empty' };
          if (resolved.namespace !== 'file') return unsupported(path);
          const target = await realpath(resolved.path);
          if (!inside(modules, target)) return unsupported(path);
          return { path: target, namespace: 'file', sideEffects: resolved.sideEffects, suffix: resolved.suffix, warnings: resolved.warnings };
        }
        const resolved = path.startsWith('.') ? posix.join(posix.dirname(importer), path) : importer ? '' : path;
        if (resolved.startsWith('src/')) {
          const candidates = [resolved, ...extensions.map((ext) => resolved + ext),
            ...extensions.map((ext) => `${resolved}/index${ext}`)];
          const match = candidates.find((candidate) => Object.hasOwn(files, candidate));
          if (match) return { path: match, namespace: 'workspace' };
        }
        return unsupported(path);
      });
      builder.onLoad({ filter: /.*/, namespace: 'workspace' }, ({ path }) => ({
        contents: files[path], loader: (path.endsWith('.js') ? 'jsx' : posix.extname(path).slice(1)) as 'jsx' | 'tsx' | 'ts' | 'css' | 'json',
      }));
    } }],
  }).catch((error: BuildFailure) => {
    const diagnostics = error.errors?.filter(({ location, pluginName }) =>
      location?.namespace === 'workspace' || location?.file.startsWith('workspace:') || pluginName === 'workspace-files');
    if (diagnostics?.length) {
      throw new ToolInputError({ message: diagnostics.map(({ location, text }) =>
        location ? `${location.file}:${location.line}: ${text}` : text).join('\n').slice(0, 2000) });
    }
    throw error;
  });
  const script = bundle.outputFiles.find(({ path }) => path.endsWith('.js'))?.text ?? '';
  const style = bundle.outputFiles.find(({ path }) => path.endsWith('.css'))?.text ?? '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>React preview</title><style>${style.replace(/<\/style/gi, '<\\/style')}</style><script>${previewErrorScript}</script>${previewStorageScript}</head><body><div id="root"></div><script type="application/x-jenzi-preview" data-jenzi-entry="classic">${script.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}
