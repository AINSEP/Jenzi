// jini-first: glue — esbuild reports app module references for Jenzi's export policy.
import { posix } from 'node:path';
import { build, transform, type Loader } from 'esbuild';
import type { Files } from '../src/shared/contracts.ts';

export function referencedAsset(files: ReadonlySet<string>, importer: string, specifier: string) {
  if (!specifier || /^[a-z][\w+.-]*:|^\/\//i.test(specifier)) return;
  const path = specifier.startsWith('/') ? specifier.slice(1) : posix.join(posix.dirname(importer), specifier);
  const face = /^(?:apps\/)?(?:web|mobile)\//.exec(importer)?.[0];
  for (const candidate of [path, path.split(/[?#]/)[0]!, ...(face && specifier.startsWith('/') ? [face + path] : [])]) {
    if (files.has(candidate)) return candidate;
  }
}

export async function importedOmission(source: Files, omitted: ReadonlySet<string>) {
  if (!omitted.size) return;
  const entries = Object.keys(source).filter(path => /\.(?:[cm]?[jt]s|[jt]sx|css)$/.test(path) && !omitted.has(path));
  if (!entries.length) return;
  let found: string | undefined;
  await build({ entryPoints: entries, outdir: 'export-review', bundle: true, write: false, logLevel: 'silent',
    plugins: [{ name: 'jenzi-export-references', setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
        if (kind === 'entry-point') return { path, namespace: 'app-source' };
        if (kind === 'url-token' || kind === 'import-rule' || path.startsWith('.') || path.startsWith('/')) {
          found ??= referencedAsset(omitted, importer, path);
        }
        return { path, external: true };
      });
      builder.onLoad({ filter: /.*/, namespace: 'app-source' }, ({ path }) => ({
        contents: source[path]!,
        loader: (/\.[cm]?js$/.test(path) ? 'jsx' : /\.[cm]?ts$/.test(path) ? 'ts' : posix.extname(path).slice(1)) as Loader,
      }));
    } }],
  }).catch(() => undefined); // Export can include drafts. Only a resolved reference to an omitted file blocks it.
  return found;
}


/** Asset strings can survive a move without esbuild reporting them as dependencies. */
export async function reportUnmovedAssets(files: Files, origins: Map<string, string>, paths: readonly string[],
  copied: ReadonlyMap<string, string>, skipped: Set<string>) {
  const known = new Set(paths);
  if (!known.size) return;
  const moved = new Set(copied.values());
  for (const [path, contents] of Object.entries(files)) {
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
    const loader = path.endsWith('.tsx') ? 'tsx' : /\.[cm]?ts$/.test(path) ? 'ts' : 'jsx';
    const { code } = await transform(contents, { loader, charset: 'utf8', legalComments: 'none' });
    for (const [literal] of code.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
      let specifier: string;
      try { specifier = JSON.parse(literal); } catch { continue; }
      const from = referencedAsset(known, origins.get(path) ?? path, specifier) ?? referencedAsset(known, path, specifier);
      if (from && !moved.has(from)) skipped.add(from);
    }
  }
}
