// jini-first: glue — which shared Expo SDK packages a saved Jenzi phone app uses, for its preview and for what it ships
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { linkedLayout } from './composition/linked-layout.ts';
import { packageNameForImport } from './dependencies.ts';

type Files = Readonly<Record<string, string>>;

function json(text: string | undefined): any {
  try { return JSON.parse(text ?? 'null'); } catch { return null; }
}

// Imports are read as data, as in add-face.ts. A file that does not parse yet names nothing.
async function imports(path: string, contents: string): Promise<string[]> {
  const loader = /\.tsx$/i.test(path) ? 'tsx' : /ts$/i.test(path) ? 'ts' : 'jsx';
  try {
    const { metafile } = await build({ stdin: { contents, sourcefile: path, loader },
      tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
      bundle: true, format: 'esm', external: ['*'], write: false, metafile: true, logLevel: 'silent' });
    return Object.values(metafile.inputs).flatMap(input => input.imports.map(edge => edge.path));
  } catch { return []; }
}

function developmentClient(files: Files, phone: string) {
  const profiles = json(files[phone + 'eas.json'])?.build;
  return Object.values<{ developmentClient?: boolean } | null>(profiles ?? {}).some(profile => profile?.developmentClient === true);
}

function configImports(files: Files, paths: readonly string[]) {
  return paths.flatMap(path => {
    const plugins: unknown = json(files[path])?.expo?.plugins;
    if (!Array.isArray(plugins)) return [];
    return plugins.flatMap(plugin => {
      const name: unknown = Array.isArray(plugin) ? plugin[0] : plugin;
      return typeof name === 'string' ? [name] : [];
    });
  });
}

function entryImports(manifests: readonly { main?: unknown }[]) {
  return manifests.flatMap(manifest => typeof manifest?.main === 'string' ? [manifest.main] : []);
}

type PhoneSource = { platform: string; files: Files };
const phoneFolder = ({ platform, files }: PhoneSource) => platform === 'linked' ? linkedLayout(files).mobile + '/' : undefined;
const phoneManifests = (files: Files, phone?: string) => ['package.json', (phone ?? 'mobile/') + 'package.json'].map(path => json(files[path]));
const packageNames = (specifiers: readonly string[]) => new Set(specifiers.flatMap(path => packageNameForImport(path) ?? []));

/** Packages named by the sources in `folders`, the phone's entry and its config plugins. */
async function usedPackages(source: PhoneSource, folders: readonly string[] | undefined, isTest: (path: string) => boolean) {
  const { files } = source;
  const phone = phoneFolder(source);
  const manifests = phoneManifests(files, phone);
  const sourceImports = await Promise.all(Object.entries(files)
    .filter(([path]) => (!folders || folders.some(folder => path.startsWith(folder))) && /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path) && !isTest(path))
    .map(([path, contents]) => imports(path, contents)));
  return [
    ...sourceImports.flat(),
    ...entryImports(phone ? manifests.slice(1) : manifests),
    ...configImports(files, phone ? [phone + 'app.json'] : ['app.json', 'mobile/app.json']),
  ];
}

/** The phone preview lends SDK packages. Declare the phone's imports, entry and config plugins for shipping. */
export async function usedSharedPackages(source: PhoneSource,
  requirements: (names: readonly string[]) => Promise<Record<string, string>>, isTest: (path: string) => boolean,
  additional: readonly string[] = []) {
  const phone = phoneFolder(source);
  const used = [...await usedPackages(source, phone ? [phone] : undefined, isTest), ...additional];
  if (phone && developmentClient(source.files, phone)) used.push('expo-dev-client');
  const declared = new Set(phoneManifests(source.files, phone).flatMap(manifest => Object.keys({ ...manifest?.dependencies, ...manifest?.devDependencies })));
  return Object.fromEntries(Object.entries(await requirements([...packageNames(used)])).filter(([name]) => !declared.has(name)));
}

/** Babel, Metro and app config files name packages in plain strings. A word that is no package costs nothing. */
function configStrings(files: Files) {
  return Object.entries(files).filter(([path]) => /(?:^|\/)(?:[\w.-]+\.config\.[cm]?[jt]s|\.babelrc(?:\.\w+)?)$/.test(path))
    .flatMap(([, text]) => [...text.matchAll(/["'`]([@\w][\w@./-]*)["'`]/g)].map(match => match[1]!));
}

/**
 * Packages of Expo's catalog that a phone preview of this app needs: what its files name, and what the app's own
 * packages, found in `modules`, ask for in turn. Metro still has the last word when it builds the app.
 */
export async function previewPackages(source: PhoneSource, modules: readonly string[], catalog: Readonly<Record<string, string>>,
  isTest: (path: string) => boolean) {
  const folders = source.platform === 'linked' ? [phoneFolder(source)!, linkedLayout(source.files).core + '/'] : undefined;
  const names = packageNames([...await usedPackages(source, folders, isTest), ...configStrings(source.files)]);
  // A Set also visits what is added while iterating, so a package's own packages are included.
  for (const name of names) {
    if (Object.hasOwn(catalog, name)) continue;
    for (const folder of modules) {
      const manifest = json(await readFile(join(folder, name, 'package.json'), 'utf8').catch(() => undefined));
      if (!manifest) continue;
      for (const next of Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })) names.add(next);
      break;
    }
  }
  return [...names].filter(name => Object.hasOwn(catalog, name));
}
