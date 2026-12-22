// jini-first: glue — which shared Expo SDK packages a saved Jenzi phone app uses but its package.json files leave out
import { build } from 'esbuild';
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

/** The phone preview lends an app the shared SDK packages, so nothing wrote them down. A cloud build, a GitHub push and
 * a source ZIP only get package.json: name what the code, the entry and the config plugins use, at the SDK's versions.
 * A name already in a package.json is left as the owner wrote it. Linked apps keep their reviewed manifest and lock. */
export async function usedSharedPackages({ platform, files }: { platform: string; files: Files },
  requirements: (names: readonly string[]) => Promise<Record<string, string>>, isTest: (path: string) => boolean) {
  if (platform === 'linked') return {};
  const manifests = ['package.json', 'mobile/package.json'].map(path => json(files[path]));
  const used = (await Promise.all(Object.entries(files)
    .filter(([path]) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path) && !isTest(path))
    .map(([path, contents]) => imports(path, contents)))).flat();
  for (const manifest of manifests) if (typeof manifest?.main === 'string') used.push(manifest.main);
  for (const path of ['app.json', 'mobile/app.json']) {
    const plugins: unknown = json(files[path])?.expo?.plugins;
    for (const plugin of Array.isArray(plugins) ? plugins : []) {
      const name: unknown = Array.isArray(plugin) ? plugin[0] : plugin;
      if (typeof name === 'string') used.push(name);
    }
  }
  const declared = new Set(manifests.flatMap(manifest => Object.keys({ ...manifest?.dependencies, ...manifest?.devDependencies })));
  const names = new Set(used.flatMap(path => packageNameForImport(path) ?? []));
  return Object.fromEntries(Object.entries(await requirements([...names])).filter(([name]) => !declared.has(name)));
}
