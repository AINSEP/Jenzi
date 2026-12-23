// jini-first: glue — which shared Expo SDK packages a saved Jenzi phone app uses but its package.json files leave out
import { build } from 'esbuild';
import { linkedLayout } from './composition/linked-layout.ts';
import { packageNameForImport } from './dependencies.ts';

type Files = Readonly<Record<string, string>>;

function json(text: string | undefined): any {
  try { return JSON.parse(text ?? 'null'); } catch { return null; }
}

// Imports are read as data, as in add-face.ts. A file that does not parse yet names nothing.
async function imports(path: string, contents: string): Promise<string[]> {
  const loader = path.endsWith('.tsx') ? 'tsx' : path.endsWith('ts') ? 'ts' : 'jsx';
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

/** The phone preview lends SDK packages. Declare the phone's imports, entry and config plugins for shipping. */
export async function usedSharedPackages({ platform, files }: { platform: string; files: Files },
  requirements: (names: readonly string[]) => Promise<Record<string, string>>, isTest: (path: string) => boolean,
  additional: readonly string[] = []) {
  const phone = platform === 'linked' ? linkedLayout(files).mobile + '/' : undefined;
  const manifests = ['package.json', (phone ?? 'mobile/') + 'package.json'].map(path => json(files[path]));
  const sourceImports = await Promise.all(Object.entries(files)
    .filter(([path]) => (!phone || path.startsWith(phone)) && /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path) && !isTest(path))
    .map(([path, contents]) => imports(path, contents)));
  const used = [
    ...sourceImports.flat(), ...additional,
    ...entryImports(phone ? manifests.slice(1) : manifests),
    ...configImports(files, phone ? [phone + 'app.json'] : ['app.json', 'mobile/app.json']),
  ];
  if (phone && developmentClient(files, phone)) used.push('expo-dev-client');
  const declared = new Set(manifests.flatMap(manifest => Object.keys({ ...manifest?.dependencies, ...manifest?.devDependencies })));
  const names = new Set(used.flatMap(path => packageNameForImport(path) ?? []));
  return Object.fromEntries(Object.entries(await requirements([...names])).filter(([name]) => !declared.has(name)));
}
