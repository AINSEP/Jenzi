// jini-first: glue — esbuild reports app module references for Jenzi's export policy.
import { posix } from 'node:path';
import { build, transform, type Loader } from 'esbuild';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { viteImportExtensions } from '../composition/preview-contract.ts';
import type { Files } from '../src/shared/contracts.ts';

// TypeScript source may name the JavaScript file it compiles to.
const typescriptSources: Record<string, readonly string[]> =
  { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };

export function referencedAsset(files: ReadonlySet<string>, importer: string, specifier: string,
  extensions: readonly string[] = []) {
  if (!specifier || /^[a-z][\w+.-]*:|^\/\//i.test(specifier)) return;
  const absolute = specifier.startsWith('/');
  const path = absolute ? specifier.slice(1) : posix.join(posix.dirname(importer), specifier);
  const face = /^(?:apps\/)?(?:web|mobile)\//.exec(importer)?.[0];
  const locations = face && absolute ? [face + path, path] : [path];
  for (const location of locations) {
    const clean = location.split(/[?#]/)[0]!;
    if (files.has(location)) return location;
    if (files.has(clean)) return clean;
    if (!clean) continue;
    if (/\.(?:[cm]?ts|tsx)$/.test(importer)) {
      const written = posix.extname(clean);
      for (const extension of typescriptSources[written] ?? []) {
        const candidate = clean.slice(0, -written.length) + extension;
        if (files.has(candidate)) return candidate;
      }
    }
    for (const stem of [clean, posix.join(clean, 'index')]) {
      for (const extension of extensions) {
        const candidate = stem + extension;
        if (files.has(candidate)) return candidate;
      }
    }
  }
}

/** Vite archive entry documents can depend on files without a JavaScript import. */
function* htmlResources(node: DefaultTreeAdapterTypes.Node): Generator<{ specifier: string; module: boolean }> {
  if ('tagName' in node) {
    const attribute = (name: string) => node.attrs.find(attr => attr.name === name)?.value;
    const stylesheet = node.tagName === 'link' && attribute('rel')?.toLowerCase().split(/\s+/).includes('stylesheet');
    const specifier = node.tagName === 'script' ? attribute('src') : stylesheet ? attribute('href') : undefined;
    if (specifier?.trim()) yield { specifier: specifier.trim(), module: node.tagName === 'script' && attribute('type') === 'module' };
  }
  if ('childNodes' in node) for (const child of node.childNodes) yield* htmlResources(child);
}

// Expo SDK 58's Metro config uses @expo/config/paths getBareExtensions in this order,
// then adds CommonJS and the default Metro CSS support. The phone Web renderer has different priorities.
const expoSourceExtensions = ['.ts', '.tsx', '.mjs', '.js', '.jsx', '.json', '.cjs', '.scss', '.sass', '.css'];
const expoDeviceExtensions = ['ios', 'android'].map(platform => expoSourceExtensions.flatMap(extension =>
  ['.' + platform + extension, '.native' + extension, extension]));

type Reference = { specifier: string; module: boolean };

export async function importedOmission(source: Files, omitted: ReadonlySet<string>, included: ReadonlySet<string>) {
  if (!omitted.size) return;
  const known = new Set([...included, ...omitted]);
  const webEntries = new Set<string>();
  for (const document of ['index.html', 'web/index.html', 'apps/web/index.html']) {
    if (!included.has(document) || !source[document]) continue;
    for (const { specifier, module } of htmlResources(parse(source[document]))) {
      const target = referencedAsset(known, document, specifier, module ? viteImportExtensions : []);
      if (target && omitted.has(target)) return target;
      if (target) webEntries.add(target);
    }
  }

  const entries = Object.keys(source).filter(path => /\.(?:[cm]?[jt]s|[jt]sx|css)$/i.test(path) && included.has(path));
  if (!entries.length) return;
  const imports = new Map<string, Reference[]>();
  await build({ entryPoints: entries, outdir: 'export-review', bundle: true, write: false, logLevel: 'silent',
    plugins: [{ name: 'jenzi-export-references', setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
        if (kind === 'entry-point') return { path, namespace: 'app-source' };
        const stylesheet = kind === 'url-token' || kind === 'import-rule';
        if (stylesheet || path.startsWith('.') || path.startsWith('/')) {
          const references = imports.get(importer) ?? [];
          references.push({ specifier: path, module: !stylesheet });
          imports.set(importer, references);
        }
        return { path, external: true };
      });
      builder.onLoad({ filter: /.*/, namespace: 'app-source' }, ({ path }) => ({
        contents: source[path]!,
        loader: (/\.[cm]?js$/i.test(path) ? 'jsx' : /\.[cm]?ts$/i.test(path) ? 'ts' : posix.extname(path).slice(1).toLowerCase()) as Loader,
      }));
    } }],
  }).catch(() => undefined); // Export can include drafts. Only a resolved reference to an omitted file blocks it.

  function findOmission(roots: Iterable<string>, extensions: readonly string[], visited: Set<string>) {
    const pending = new Set(roots);
    for (const importer of pending) {
      visited.add(importer);
      for (const { specifier, module } of imports.get(importer) ?? []) {
        const target = referencedAsset(known, importer, specifier, module ? extensions : []);
        if (!target) continue;
        if (omitted.has(target)) return target;
        if (imports.has(target)) pending.add(target);
      }
    }
  }

  const standaloneExpo = Object.hasOwn(source, 'app.json') && !Object.hasOwn(source, 'index.html');
  const nativeEntries = standaloneExpo ? entries : entries.filter(path => /^(?:apps\/)?mobile\//.test(path));
  const nativeFiles = new Set<string>();
  for (const extensions of expoDeviceExtensions) {
    const target = findOmission(nativeEntries, extensions, nativeFiles);
    if (target) return target;
  }
  for (const path of entries) if (!nativeFiles.has(path)) webEntries.add(path);
  return findOmission(webEntries, viteImportExtensions, new Set());
}

/** Asset strings can survive a move without esbuild reporting them as dependencies. */
export async function reportUnmovedAssets(files: Files, origins: Map<string, string>, paths: readonly string[],
  copied: ReadonlyMap<string, string>, skipped: Set<string>) {
  const known = new Set(paths);
  if (!known.size) return;
  const moved = new Set(copied.values());
  for (const [path, contents] of Object.entries(files)) {
    if (!/\.[cm]?[jt]sx?$/i.test(path)) continue;
    const loader = /\.tsx$/i.test(path) ? 'tsx' : /\.[cm]?ts$/i.test(path) ? 'ts' : 'jsx';
    const { code } = await transform(contents, { loader, charset: 'utf8', legalComments: 'none' });
    for (const [literal] of code.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
      let specifier: string;
      try { specifier = JSON.parse(literal); } catch { continue; }
      const from = referencedAsset(known, origins.get(path) ?? path, specifier) ?? referencedAsset(known, path, specifier);
      if (from && !moved.has(from)) skipped.add(from);
    }
  }
}
