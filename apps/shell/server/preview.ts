import { build, type BuildFailure } from 'esbuild';
import { ToolInputError } from '@jini-ai/core';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { previewErrorScript } from '../src/shared/preview-errors.mjs';
import { previewStorageScript } from '../src/shared/preview-storage.ts';
import type { Files } from '../src/shared/contracts.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const reactImports = new Set(['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client']);

const extensions = ['.jsx', '.js', '.tsx', '.ts', '.css', '.json'];

/** Bundle virtual project files. Only the pinned React dependencies resolve to disk. */
export async function renderPreview(files: Files): Promise<string | null> {
  if (!Object.keys(files).length) return null;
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
      builder.onResolve({ filter: /.*/ }, ({ path, importer, namespace }) => {
        if (namespace === 'file' && importer) return undefined;
        if (reactImports.has(path)) return { path: fileURLToPath(import.meta.resolve(path)) };
        const resolved = path.startsWith('.') ? posix.join(posix.dirname(importer), path) : importer ? '' : path;
        if (resolved.startsWith('src/')) {
          const candidates = [resolved, ...extensions.map((ext) => resolved + ext),
            ...extensions.map((ext) => `${resolved}/index${ext}`)];
          const match = candidates.find((candidate) => Object.hasOwn(files, candidate));
          if (match) return { path: match, namespace: 'workspace' };
        }
        return { errors: [{ text: `Unsupported import: ${path}` }] };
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
