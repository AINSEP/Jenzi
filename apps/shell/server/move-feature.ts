import { reportUnmovedAssets } from './asset-references.ts';
import { posix } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { build, type Loader } from 'esbuild';
import { appFaces, facesManifestPath, isBinaryAssetPath, isEditableSourcePath, isExpoProjectPath, sourceLayout, type Files } from '../src/shared/contracts.ts';
import { createFacePlanner } from './add-face.ts';
import { coreImportError, isCorePlatformImport } from './composition/slices/preview.ts';
import { appFacesFiles, corePorts } from './starter.ts';
import { agentWriteBatchError, maxAgentBatchFiles } from './write-batch.ts';

export const moveFeatureCapability = {
  description:
    'Extract a self-contained feature from the current app into a brand-new React app (with shared core/ and optional phone face).\n' +
    'Use when: spinning off a feature from the open app into its own standalone app while keeping the original app intact.\n' +
    'Don\'t use when: creating a new app from scratch — use apps.create instead; adding a web or mobile face to the existing app — use apps.add_face instead; editing files in the current app — use workspace.write_files instead.\n' +
    'Arguments: id (required current app ID from workspace.read with includeRevision:true); name (required new app name, 1–80 chars); revision (required { generation, revisionId } from workspace.read with includeRevision: true); files (required array of 2–25 { from, path, content? } mappings from exact editable source paths to distinct paths under core/, web/src/, mobile/src/, or Expo Router routes under mobile/app/, keeping at least one selected file unchanged, including web/src/App.tsx (or App.jsx), optional mobile/src/App.tsx, and a shared core/ module imported by each face; no globs, metadata, or web/src/main.tsx or main.jsx). Routes under mobile/app/ are saved but run only once expo-router is installed (workspace.add_package) and main in mobile/package.json is expo-router/entry (workspace.write_files).\n' +
    'Returns: { id, name, faces, sourceUnchanged: true, guidance, skipped? } for the newly created app. Offer a link to it with apps.open.\n' +
    'Side effects: Creates and initializes a new app directory; leaves the original app completely unchanged and keeps this chat bound to the original app.\n' +
    'Fails when: name is blank, id or revision does not match the current snapshot or changes during extraction, a creation already started this turn, or selected files violate count/size/path/unchanged-copy/core-import/default-export/unused-file checks (ToolInputError / BadRequest).\n' +
    'Keywords: extract feature, split app, spin off feature. Example requests: "Pull the timer feature out into its own new app"; "Move this calculator module into a separate app without changing the current one".',
  risk: 'write',
  properties: {
    id: { type: 'string' }, name: { type: 'string' },
    revision: { type: 'object', properties: { generation: { type: 'integer' }, revisionId: { type: 'string' } },
      required: ['generation', 'revisionId'], additionalProperties: false },
    files: { type: 'array', minItems: 2, maxItems: maxAgentBatchFiles,
      items: { type: 'object', properties: { from: { type: 'string' }, path: { type: 'string' }, content: { type: 'string' } },
        required: ['from', 'path'], additionalProperties: false } },
  },
  required: ['id', 'name', 'revision', 'files'],
} as const;

const { planFaceAddition } = createFacePlanner({ appFaces, facesManifestPath, isExpoProjectPath, sourceLayout });
const webEntries = ['web/src/App.tsx', 'web/src/App.jsx'];
const phoneEntry = 'mobile/src/App.tsx';
const isRoute = (path: string) => path.startsWith('mobile/app/') && isExpoProjectPath(path, 'faces');
const invalid = (message: string): never => { throw new ToolInputError({ message }); };

/** Select exact snapshot bytes only. Adapted screens may share a source, but never a destination. */
function selectFiles(source: Files, mappings: unknown): Files {
  if (!Array.isArray(mappings) || mappings.length < 2 || mappings.length > maxAgentBatchFiles) {
    return invalid(`Select 2 to ${maxAgentBatchFiles} files, including shared code and a web screen.`);
  }
  const files: Files = {};
  const paths = new Set<string>();
  let copied = false;
  for (const item of mappings) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return invalid('Send {from, path, content?} for each file.');
    const { from, path, content, ...extra } = item;
    if (Object.keys(extra).length || typeof from !== 'string' || !isEditableSourcePath(from) || !Object.hasOwn(source, from)) {
      return invalid('Select exact editable source files listed by workspace.read. Globs and metadata are not allowed.');
    }
    if (typeof path !== 'string' || !isEditableSourcePath(path) || !(/^(?:core|web\/src|mobile\/src)\//.test(path) || isRoute(path))
      || /^web\/src\/main\.[jt]sx$/i.test(path) || (path.toLowerCase() === 'core/ports.ts' && path !== 'core/ports.ts')
      || paths.has(path.toLowerCase())) {
      return invalid('Send distinct files under core/, web/src/, mobile/src/ or mobile/app/. Jenzi supplies web/src/main.tsx.');
    }
    paths.add(path.toLowerCase());
    const text = content === undefined ? source[from] : content;
    if (typeof text !== 'string' || !text.trim()) return invalid('Each selected file needs source text.');
    copied ||= text === source[from];
    files[path] = text;
  }
  if (!copied) return invalid('Keep at least one selected feature file unchanged, for example a shared rule.');
  const sizeError = agentWriteBatchError(Object.values(files).map(content => ({ content })));
  if (sizeError) return invalid(sizeError);
  return files;
}

type FeatureAssets = { paths: readonly string[]; selected: Map<string, string>; skipped?: Set<string> };

// Match the managed React preview's extension order so the graph we validate is the graph it builds.
const extensions = ['.js', '.ts', '.jsx', '.tsx', '.json', '.css'];

/**
 * Resolve relative imports only inside the selected virtual files, so no project import reaches the host filesystem.
 * Package imports stay external: the new app's package.json, Metro and Vite decide whether a package exists.
 * core/ keeps the shared architecture rule (no platform runtime), the same rule the preview bundlers apply.
 */
function featureImport(files: Files, importer: string, path: string, mobile: boolean) {
  const core = importer.startsWith('core/');
  if (!path.startsWith('.')) {
    if (path.startsWith('/')) return invalid(`Use a relative or package import instead of ${path} in ${importer}.`);
    if (core && isCorePlatformImport(path)) return invalid(coreImportError(path));
    return { path, external: true };
  }
  const relative = posix.join(posix.dirname(importer), path);
  const candidates = [relative, ...extensions.map(ext => relative + ext), ...extensions.map(ext => relative + '/index' + ext)];
  const target = candidates.find(candidate => Object.hasOwn(files, candidate));
  if (!target || !(target.startsWith('core/') || !core && (mobile ? target.startsWith('mobile/src/') || isRoute(target) : target.startsWith('web/src/')))) {
    return invalid(`Cannot resolve ${path} in ${importer}. Select the dependency and adjust its import.`);
  }
  return { path: target, namespace: 'feature' };
}

/** Parse each entry's actual import graph with esbuild. This checks the split, not a native Metro build. */
async function reachable(files: Files, entry: string, assets?: FeatureAssets, origins?: Map<string, string>) {
  // A route is an entry too, but an API route or a layout helper need not export a default screen.
  const loaded = new Set<string>();
  if (!Object.hasOwn(files, entry)) return invalid(`Include the entry screen ${entry}.`);
  try {
    const result = await build({ entryPoints: [entry], outdir: 'feature', bundle: true, write: false, format: 'esm',
      logLevel: 'silent', metafile: true, plugins: [{ name: 'feature', setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
          if (kind === 'entry-point') return { path: entry, namespace: 'feature' };
          if (assets && path.startsWith('.')) {
            const target = posix.join(posix.dirname(importer), path);
            const original = posix.join(posix.dirname(origins?.get(importer) ?? importer), path);
            const from = assets.paths.includes(original) ? original : assets.paths.includes(target) ? target : undefined;
            if (from) {
              if (!isBinaryAssetPath(target)) return invalid(`Move the asset import in ${importer} under an assets folder: ${target}`);
              const previous = assets.selected.get(target);
              if (previous && previous !== from) return invalid(`Asset path collides in the new app: ${target}`);
              assets.selected.set(target, from);
              return { path: target, external: true };
            }
          }
          return featureImport(files, importer, path, entry.startsWith('mobile/'));
        });
        builder.onLoad({ filter: /.*/, namespace: 'feature' }, ({ path }) => {
          loaded.add(path);
          return { contents: files[path]!, loader: (path.endsWith('.js') ? 'jsx' : posix.extname(path).slice(1)) as Loader };
        });
      } }] });
    if (!isRoute(entry) && !Object.values(result.metafile.outputs).some(output => output.exports.includes('default'))) {
      return invalid(`Default-export the screen in ${entry}.`);
    }
  } catch (error) {
    return invalid(error instanceof Error ? error.message.slice(0, 2000) : 'Check the selected files and imports.');
  }
  return loaded;
}

/** Build a bounded, dependency-closed feature from the selected files and fresh Jenzi scaffolds. */
export async function planFeature(source: Files, mappings: unknown, assets?: FeatureAssets) {
  const files = selectFiles(source, mappings);
  const paths = Object.keys(files);
  const origins = assets ? new Map((mappings as { path: string; from: string }[]).map(({ path, from }) => [path, from])) : undefined;
  const web = await reachable(files, webEntries.find(path => Object.hasOwn(files, path)) ?? webEntries[0]!, assets, origins);
  const mobile = paths.some(path => path.startsWith('mobile/')) ? await reachable(files, phoneEntry, assets, origins) : undefined;
  for (const route of paths.filter(path => isRoute(path) && /\.[jt]sx?$/.test(path))) {
    for (const loaded of await reachable(files, route, assets, origins)) mobile!.add(loaded);
  }
  if (!paths.some(path => /^core\/.+\.[jt]sx?$/.test(path) && web.has(path) && (!mobile || mobile.has(path)))) {
    return invalid('Each face must import the same shared rule from core/.');
  }
  const unused = paths.find(path => !web.has(path) && !mobile?.has(path));
  if (unused) return invalid(`${unused} is unrelated to these screens. Omit it or import it from the feature.`);
  if (assets?.skipped && origins) await reportUnmovedAssets(files, origins, assets.paths, assets.selected, assets.skipped);
  const base = { ...appFacesFiles, 'core/ports.ts': corePorts,
    ...Object.fromEntries(Object.entries(files).filter(([path]) => !path.startsWith('mobile/'))) };
  if (!mobile) return base;
  const screens = Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith('mobile/')));
  const { patch } = planFaceAddition('react', base, 'mobile', screens);
  return { ...base, ...patch };
}
