import { posix } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { build, type Loader } from 'esbuild';
import { appFaces, facesManifestPath, isEditableSourcePath, sourceLayout, type Files } from '../src/shared/contracts.ts';
import { createFacePlanner } from './add-face.ts';
import { coreImportError, isCorePlatformImport } from './composition/slices/preview.ts';
import { appFacesFiles, corePorts } from './starter.ts';
import { agentWriteBatchError, maxAgentBatchFiles } from './write-batch.ts';

export const moveFeatureCapability = {
  description: 'Extract a feature from the current app into a new React app with shared core/ and optional phone face. The source stays unchanged and this chat stays bound to it. Use workspace.read with includeRevision:true for id and revision. Map each exact editable from path to a new path, optionally supplying adapted content. Keep at least one selected file unchanged. Include shared logic in core/, web/src/App.jsx and optionally mobile/src/App.tsx. Each entry must use the same core module. Returns the new id and faces. Re-read on stale revision. No globs or metadata.',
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

const { planFaceAddition } = createFacePlanner({ appFaces, facesManifestPath, sourceLayout });
const webEntry = 'web/src/App.jsx';
const phoneEntry = 'mobile/src/App.tsx';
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
    if (typeof path !== 'string' || !isEditableSourcePath(path) || !/^(?:core|web\/src|mobile\/src)\//.test(path)
      || path.toLowerCase() === 'web/src/main.jsx' || (path.toLowerCase() === 'core/ports.ts' && path !== 'core/ports.ts')
      || paths.has(path.toLowerCase())) {
      return invalid('Send distinct files under core/, web/src/ or mobile/src/. Jenzi supplies web/src/main.jsx.');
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

// Match the managed React preview's extension order so the graph we validate is the graph it builds.
const extensions = ['.jsx', '.js', '.tsx', '.ts', '.css', '.json'];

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
  if (!target || !(target.startsWith('core/') || !core && target.startsWith(mobile ? 'mobile/src/' : 'web/src/'))) {
    return invalid(`Cannot resolve ${path} in ${importer}. Select the dependency and adjust its import.`);
  }
  return { path: target, namespace: 'feature' };
}

/** Parse each entry's actual import graph with esbuild. This checks the split, not a native Metro build. */
async function reachable(files: Files, entry: string) {
  const loaded = new Set<string>();
  if (!Object.hasOwn(files, entry)) return invalid(`Include the entry screen ${entry}.`);
  try {
    const result = await build({ entryPoints: [entry], outdir: 'feature', bundle: true, write: false, format: 'esm',
      logLevel: 'silent', metafile: true, plugins: [{ name: 'feature', setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => kind === 'entry-point'
          ? { path: entry, namespace: 'feature' } : featureImport(files, importer, path, entry === phoneEntry));
        builder.onLoad({ filter: /.*/, namespace: 'feature' }, ({ path }) => {
          loaded.add(path);
          return { contents: files[path]!, loader: (path.endsWith('.js') ? 'jsx' : posix.extname(path).slice(1)) as Loader };
        });
      } }] });
    if (!Object.values(result.metafile.outputs).some(output => output.exports.includes('default'))) {
      return invalid(`Default-export the screen in ${entry}.`);
    }
  } catch (error) {
    return invalid(error instanceof Error ? error.message.slice(0, 2000) : 'Check the selected files and imports.');
  }
  return loaded;
}

/** Build a bounded, dependency-closed feature from the selected files and fresh Jenzi scaffolds. */
export async function planFeature(source: Files, mappings: unknown) {
  const files = selectFiles(source, mappings);
  const paths = Object.keys(files);
  const web = await reachable(files, webEntry);
  const mobile = paths.some(path => path.startsWith('mobile/src/')) ? await reachable(files, phoneEntry) : undefined;
  if (!paths.some(path => /^core\/.+\.[jt]sx?$/.test(path) && web.has(path) && (!mobile || mobile.has(path)))) {
    return invalid('Each face must import the same shared rule from core/.');
  }
  const unused = paths.find(path => !web.has(path) && !mobile?.has(path));
  if (unused) return invalid(`${unused} is unrelated to these screens. Omit it or import it from the feature.`);
  const base = { ...appFacesFiles, 'core/ports.ts': corePorts,
    ...Object.fromEntries(Object.entries(files).filter(([path]) => !path.startsWith('mobile/'))) };
  if (!mobile) return base;
  const screens = Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith('mobile/')));
  const { patch } = planFaceAddition('react', base, 'mobile', screens);
  return { ...base, ...patch };
}
