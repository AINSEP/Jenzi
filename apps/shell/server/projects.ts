import { admitWorkspaceAssets } from './workspace-asset-paths.ts';
import { sourceChecksum } from '@jini-ai/db/migrate';
import { createHash } from 'node:crypto';
import { addAbortListener } from 'node:events';
import { watch, type FSWatcher } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, join, posix, sep } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { escapeHtml } from '@jini-ai/core/text';
import { createGuardedFileReader, createNodeGuardedReaderFilesystem, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { openFileTreeProject, ProjectError, type FileChange, type FileTreeProject, type ProjectFilesystemPort, type RevisionToken } from '@jini-ai/vibecoding/node';
import { appFaces, facesManifestPath, hasReactWeb, summaryFaces, inSourceRoots, isAssetLocation, isBinaryAssetPath, isProtectedWorkspaceAssetSegment, isEditableSourcePath, isExpoProjectPath, isProjectModule, reactSources, sourceLayout, sourceLayouts, type ActiveLinkedExport, type AppPlatform, type AppSummary, type BuiltPreview, type Files, type PreviewArtifact, type PreviewBuildStatus, type PreviewView, type SkippedFile, type WorkspaceSnapshot, type WorkspaceSource } from '../src/shared/contracts.ts';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { changePackages, dependencyPins, linkedOutputPackages, manifestPatch, packageRefusal, type PackageChange } from './dependencies.ts';
import { createFacePlanner } from './add-face.ts';
import { createTurnChanges } from './turn-changes.ts';
import { appFacesFiles, appFiles, expoAppFiles, expoFacesFiles, prepareWebArchive, vueAppFiles, webStarter } from './starter.ts';

const { facesScaffold, planFaceAddition } = createFacePlanner({ appFaces, facesManifestPath, isExpoProjectPath, sourceLayout });

export const maxSourceBytes = 64_000;
export const maxProjectFiles = 400;
const maxDepth = 32;

async function skippedFiles(project: FileTreeProject, protectedAssets: ReadonlyMap<string, SkippedFile>) {
  const skipped = [...protectedAssets.values(), ...(await project.listSkippedFiles()).map(({ relativePath, message }) =>
    ({ path: relativePath, reason: message }))];
  return skipped.length ? { skipped } : {};
}

/** A build only calls a left-out file's import unsupported. Say what to rename, and leave any other failure as it is. */
async function explainSkippedImport(importedOmission: WorkspaceScaffoldPort['importedOmission'], { error, files, assets = {}, skipped = [] }:
  { error: unknown; files: Files; assets?: Record<string, unknown>; skipped?: SkippedFile[] }) {
  const message = error instanceof Error ? error.message : '';
  const named = skipped.filter(({ path }) => message.includes(posix.basename(path)));
  const path = await importedOmission(files, new Set(named.map(file => file.path)),
    new Set([...Object.keys(files), ...Object.keys(assets)]));
  return path ? new ToolInputError({ message: `Rename ${path} and update its imports before building.` }) : error;
}

// The generated linked starter lock is 402,179 bytes with the development checks.
// Only its root package-lock.json gets this read budget. Source files still use maxSourceBytes.
const maxLockBytes = 416_000;
// More small files must fit the original worst-case snapshot (47 sources and one generated lock).
const maxTreeBytes = 3_424_000;
const sourceByteLimit = (path: string) => path === 'package-lock.json' ? maxLockBytes : maxSourceBytes;
export const isSourcePath = isEditableSourcePath;
const filesystem: ProjectFilesystemPort = {
  createReader(input, options) {
    const reader = createGuardedFileReader({ ...input, filesystem: createNodeGuardedReaderFilesystem({}) }, options);
    // Jini's project reader requests one global maximum. Clamp each part on revision reads too.
    return { ...reader, readBytes: ({ relativePath, maxBytes }) => reader.readBytes({
      relativePath, maxBytes: isBinaryAssetPath(relativePath) ? maxBytes : Math.min(maxBytes, sourceByteLimit(relativePath)),
    }) };
  },
  withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync,
};
const ignoredSourceDirs = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage',
  '.next', '.nuxt', '.angular', '.vite', '.cache', '.turbo']);

function sourceReader(rootPath: string) {
  return filesystem.createReader({ rootPath, denyRules: { segments: ignoredSourceDirs, filenamePatterns: [/^\./] },
    limits: { maxFileBytes: maxLockBytes, binarySniffBytes: 1024, maxListedFiles: 2_001, // Jini’s default 2,000-file inventory plus its overflow sentinel.
      maxWalkDepth: maxDepth, maxWalkEntries: 2_000 * (maxDepth + 1) },
  }, { excludedListingDirs: ignoredSourceDirs });
}

function checkTreeBytes(bytes: number) {
  if (bytes > maxTreeBytes) throw new ToolInputError({ message: `A project can contain up to ${maxTreeBytes} bytes of source and tooling files.` });
}

/** Bound the final tree, including generated files, before giving any bytes to a preview compiler. */
function checkProposedTree(files: Files, platform: AppPlatform) {
  const paths = Object.keys(files);
  if (paths.filter(path => !isAssetLocation(path)).length > maxProjectFiles) throw new ToolInputError({ message: `A project can contain up to ${maxProjectFiles} files.` });
  let total = 0;
  for (const path of paths) {
    if (isBinaryAssetPath(path)) continue;
    const limit = platform === 'linked' ? sourceByteLimit(path) : maxSourceBytes;
    const bytes = Buffer.byteLength(files[path]!);
    if (bytes > limit) throw new ToolInputError({ message: `${path} can contain up to ${limit} bytes.` });
    total += bytes;
    checkTreeBytes(total);
  }
}

/** Host-owned tooling files are readable, but only provisioning or an owner opt-in may create them. */
export type WorkspaceScaffoldPort = {
  checkEntry: string;
  isAppTestPath: (path: string) => boolean;
  /** The first left-out file that the included files import. */
  importedOmission: (files: Files, omitted: ReadonlySet<string>, included: ReadonlySet<string>) => Promise<string | undefined>;
  /** Shared SDK packages a phone app uses but its package.json files leave out, at the SDK's versions. */
  usedSharedPackages: (source: { platform: string; files: Files }, requirements: WorkspacePreviewPort['sharedRequirements'],
    isTest: (path: string) => boolean) => Promise<Record<string, string>>;
  prepareStarter: (files: Files) => Files;
  withCodeChecks: (files: Files) => Files;
  codeCheckPatch: (files: Files) => Files;
};

export type WorkspacePreviewHost = {
  signal: AbortSignal;
  validateApp: (id: string) => void;
  hasMobile: (id: string) => Promise<boolean>;
  pendingWrite: (id: string) => Promise<unknown> | undefined;
  readSource: (id: string, signal: AbortSignal) => Promise<WorkspaceSource & { assetBytes?: Record<string, Uint8Array> }>;
  onChanged: (id: string, source?: { generation?: number }) => void;
  waitForWork: <T>(work: Promise<T>, signal: AbortSignal) => Promise<T>;
  explainFailure: (failure: { error: unknown; files: Files; assets?: Record<string, unknown>; skipped?: SkippedFile[] }) => Promise<unknown>;
};
export type WorkspacePreviewPort = {
  syncPhone?: (id: string, packagesChanged?: boolean) => void;
  sharedPackages: (names: readonly string[]) => Promise<Record<string, string>>;
  sharedRequirements: (names: readonly string[]) => Promise<Record<string, string>>;
  publicAssets: (id: string, files: Files, assetBytes?: Record<string, Uint8Array>) => Promise<{ script: string; style: string } | null>;
  staticWeb: (id: string, files: Files, assetBytes?: Record<string, Uint8Array>) => Promise<string | null>;
  reconcile: (isLinkedApp: (id: string) => Promise<boolean>, isLiveReact: (id: string) => Promise<boolean>) => Promise<void>;
  linkedMarker: (artifact: PreviewArtifact) => ActiveLinkedExport | undefined;
  clearReactRestore: (id: string) => void;
  sourceChanged: (id: string) => void;
  build: (id: string, platform: AppPlatform, files: Files, signal: AbortSignal, assetBytes?: Record<string, Uint8Array>, assetRevision?: string) => Promise<BuiltPreview>;
  rememberBuild: (id: string, revision: RevisionToken, output: BuiltPreview) => Promise<PreviewView>;
  rememberBuildFailure: (id: string, revision: string | null, error: unknown, face?: 'web' | 'mobile') => void;
  rememberPhone: (id: string, revision: string, files: Files, assetBytes?: Record<string, Uint8Array>) => void;
  lastPhone: (id: string) => { revision: string; files: Files; assetBytes?: Record<string, Uint8Array> } | undefined;
  forgetPhone: (id: string) => void;
  /** The build is waiting for the Expo download, not broken. */
  isSetupRequired: (error: unknown) => error is Error;
  readPreview: (id: string, options?: { force?: boolean; signal?: AbortSignal }) => Promise<PreviewView>;
  lastBuild: (id: string, face?: 'web' | 'mobile') => PreviewBuildStatus | null;
  pendingBuild: (id: string) => Promise<PreviewView> | undefined;
  pendingBuilds: () => Promise<PreviewView>[];
  invalidate: (id: string) => void;
  evict: (id: string) => void;
  removeApp: (id: string, permanent: boolean) => Promise<void>;
  close: () => Promise<void>;
  isLinkedScaffold: (path: string) => boolean;
  /** Without the app's files, a path in either Both layout counts. */
  isLinkedSourcePath: (path: string, appFiles?: Files) => boolean;
};
function savedAssets({ parts, binaries }: Awaited<ReturnType<FileTreeProject['readRevision']>>) {
  const assets = Object.fromEntries(Object.entries(parts).filter(([path]) => isAssetLocation(path))
    .map(([path, text]) => {
      if (!isBinaryAssetPath(path)) throw new ToolInputError({ message: `Cannot carry ${path}: excluded by the workspace asset path policy.` });
      return [path, { sha256: sourceChecksum({ text }), size: Buffer.byteLength(text) }];
    }));
  for (const { path, sha256, size } of binaries) {
    if (!isAssetLocation(path)) throw new Error('Workspace source is not valid UTF-8: ' + path);
    if (!isBinaryAssetPath(path)) throw new ToolInputError({ message: `Cannot carry ${path}: excluded by the workspace asset path policy.` });
    assets[path] = { sha256, size };
  }
  return assets;
}

const sourceDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Cancel one caller's wait without cancelling work another view still needs. */
async function waitForWork<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let stop: ReturnType<typeof addAbortListener> | undefined;
  const canceled = new Promise<never>((_, reject) => { stop = addAbortListener(signal, () => reject(signal.reason)); });
  try { return await Promise.race([work, canceled]); }
  finally { stop?.[Symbol.dispose](); }
}

/** Compose Jini's project API with the host-bound app directory and preview compilers. */
export function createProjects({ location, summary, root, setPlatform, scaffold: tooling }: {
  scaffold: WorkspaceScaffoldPort;
  setPlatform: (id: string, platform: AppPlatform, signal: AbortSignal) => Promise<AppSummary>;
  location: (id: string) => string; summary: (id: string) => Promise<AppSummary>; root: (id: string) => Promise<string>;
}, bindPreview: (host: WorkspacePreviewHost) => WorkspacePreviewPort, onChanged: (id: string, source?: { generation?: number }) => void, reporter: ErrorReporter) {
  const { checkEntry, importedOmission, isAppTestPath, usedSharedPackages, prepareStarter, withCodeChecks, codeCheckPatch } = tooling;
  // Only an unchanged addition can be removed. Clients never supply a patch or a scaffold deletion list.
  const additions = new Map<string, { revision: RevisionToken; rollback: ReturnType<typeof planFaceAddition>['rollback'] }>();
  function additionAt(id: string, revision: RevisionToken) {
    const saved = additions.get(id);
    return saved && saved.revision.generation === revision.generation && saved.revision.revisionId === revision.revisionId ? saved : undefined;
  }
  const writes = new Map<string, Promise<unknown>>();
  const committing = new Map<string, Pick<WorkspaceSource, 'files' | 'platform'>>();
  const watched = new Map<string, { users: number; stop: () => void }>();
  const sourceWork = new Map<string, Set<Promise<unknown>>>();
  const removing = new Set<string>();
  const lifecycle = new AbortController();

  const turns = createTurnChanges(location, maxTreeBytes, reporter);
  const preview = bindPreview({
    hasMobile: async id => summaryFaces(await summary(id)).mobile,
    signal: lifecycle.signal, validateApp: location, pendingWrite: id => writes.get(id), readSource: (id, signal) => readOutputSource(id, signal), onChanged, waitForWork,
    explainFailure: failure => explainSkippedImport(importedOmission, failure),
  });
  const { isLinkedScaffold, isLinkedSourcePath } = preview;

  const sourcePolicy = ({ relativePath, platform }: { relativePath: string; platform?: AppPlatform }) => {
    if (relativePath === checkEntry || relativePath === facesManifestPath || isAppTestPath(relativePath)) return true;
    const editable = isSourcePath(relativePath);
    if (editable && isProjectModule(relativePath)) return true;
    const linked = isLinkedScaffold(relativePath) || (editable && isLinkedSourcePath(relativePath));
    const src = editable && relativePath.startsWith('src/');
    const vue = Object.hasOwn(vueAppFiles, relativePath) || src;
    // Web and Mobile apps list both layouts. Saves check the one the app's files use (sourceLayout).
    const single = [appFiles, expoAppFiles, appFacesFiles, expoFacesFiles].some(scaffold => Object.hasOwn(scaffold, relativePath))
      || src || editable && (inSourceRoots('react', 'faces', relativePath) || inSourceRoots('expo', 'faces', relativePath)
        || isExpoProjectPath(relativePath, 'faces') || isExpoProjectPath(relativePath, 'src'));
    return platform === undefined ? linked || single || vue : platform === 'linked' ? linked : platform === 'vue' ? vue : single;
  };

  function sourcePaths(reader: ReturnType<typeof sourceReader>, platform: AppPlatform) {
    const listing = reader.list({});
    const paths = listing.files.filter(relativePath => sourcePolicy({ relativePath, platform }));
    if (listing.truncated || paths.filter(path => !isAssetLocation(path)).length > maxProjectFiles) {
      throw new ToolInputError({ message: 'The workspace exceeds its source tree limits.' });
    }
    return paths;
  }

  function trackSourceWork<T>(id: string, run: () => Promise<T>): Promise<T> {
    if (removing.has(id)) return Promise.reject(new ToolInputError({ message: 'This app is being removed.' }));
    const active = sourceWork.get(id) ?? new Set<Promise<unknown>>();
    const task = Promise.resolve().then(run).finally(() => {
      active.delete(task);
      if (!active.size) sourceWork.delete(id);
    });
    active.add(task);
    sourceWork.set(id, active);
    return task;
  }

  function withProject<T>(id: string, use: (project: FileTreeProject, skipped: Map<string, SkippedFile>) => Promise<T>, stagingRoot?: string): Promise<T> {
    return trackSourceWork(id, async () => {
      // An extracted app has no public metadata until its first React revision has built and committed.
      const platform = stagingRoot ? 'react' : (await summary(id)).platform;
      const skipped = new Map<string, SkippedFile>();
      const projectFilesystem: ProjectFilesystemPort = { ...filesystem, createReader(input, options) {
        const reader = filesystem.createReader(input, options);
        return { ...reader, list(required) {
          const listing = reader.list(required);
          return { ...listing, files: admitWorkspaceAssets(listing.files, {
            isAsset: isAssetLocation, isPortableAsset: isBinaryAssetPath, isSource: relativePath => sourcePolicy({ relativePath, platform }),
            // Jini refuses the whole project for a path that is too deep, so leave that one file out here.
            reason: path => path.split('/').some(isProtectedWorkspaceAssetSegment) ? 'The filename is protected.'
              : path.split('/').length > maxDepth ? 'The file is inside too many folders.' : undefined, skipped,
          }) };
        } };
      } };
      const project = await openFileTreeProject({ filesystem: projectFilesystem, root: stagingRoot ?? await root(id), stateDir: join(location(id), 'history'),
        policy: { allows: ({ relativePath }) => isAssetLocation(relativePath)
          ? !skipped.has(relativePath)
          : sourcePolicy({ relativePath, platform }) },
      }, { limits: { maxFileBytes: Number.MAX_SAFE_INTEGER, maxBinaryBytes: Number.MAX_SAFE_INTEGER,
        maxTreeBytes: Number.MAX_SAFE_INTEGER, maxDepth }, historyLimit: 10 });
      try { return await use(project, skipped); } finally { await project.close(); }
    });
  }

  /** Build and commit a new feature's bounded file set in the unpublished app directory. */
  async function initializeFeature(id: string, stagingRoot: string, source: Files, signal: AbortSignal, assets: Record<string, Uint8Array> = {}) {
    const files = prepareStarter(source);
    checkProposedTree(files, 'react');
    return withProject(id, async project => {
      signal.throwIfAborted();
      const expectedRevision = await project.getRevision();
      if (Object.keys(assets).length) {
        const saved = await project.readRevision({ revisionId: expectedRevision.revisionId });
        const occupied = new Set([...Object.keys(files), ...Object.keys(saved.parts), ...saved.binaries.map(({ path }) => path)]
          .map(path => path.normalize('NFC').toLowerCase()));
        for (const path of Object.keys(assets)) {
          const key = path.normalize('NFC').toLowerCase();
          if (occupied.has(key)) throw new ToolInputError({ message: `Asset path collides in the new app: ${path}` });
          occupied.add(key);
        }
      }
      await preview.build(id, 'react', files, signal, assets);
      signal.throwIfAborted();
      const changes: FileChange[] = Object.entries(files).map(([relativePath, content]) => ({ op: 'create', relativePath, content }));
      for (const [path, bytes] of Object.entries(assets)) changes.push({ kind: 'create', path, bytes });
      const result = await project.applyTurn({ expectedRevision, changes }, { signal });
      if (result.status === 'rejected') throw new ToolInputError({ message: result.diagnostics.map(item => item.message).join('\n') });
    }, stagingRoot);
  }

  async function scanSource(id: string, signal: AbortSignal) {
    const filesDir = join(location(id), 'files');
    const app = await summary(id);
    summaryFaces(app);
    const { platform } = app;
    const directory = await lstat(filesDir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    signal.throwIfAborted();
    if (!directory) return { files: {} as Files, platform };
    if (!directory.isDirectory()) throw new ToolInputError({ message: 'Invalid workspace source directory.' });
    const reader = sourceReader(filesDir);
    const paths = sourcePaths(reader, platform);
    const spellings = new Map<string, string>();
    const files: Files = {};
    let total = 0;
    for (const relativePath of paths) {
      signal.throwIfAborted();
      const parts = relativePath.split('/');
      for (let depth = 1; depth <= parts.length; depth++) {
        const prefix = parts.slice(0, depth).join('/');
        const folded = prefix.toLowerCase();
        if (spellings.has(folded) && spellings.get(folded) !== prefix) throw new Error('Conflicting workspace path: ' + relativePath);
        spellings.set(folded, prefix);
      }
      const bytes = await reader.readBytes({ relativePath, maxBytes: sourceByteLimit(relativePath) });
      total += bytes.byteLength;
      checkTreeBytes(total);
      try { files[relativePath] = sourceDecoder.decode(bytes); }
      catch { throw new Error('Workspace source is not valid UTF-8: ' + relativePath); }
    }
    // summary owns legacy Expo detection. A mobile scaffold never changes a manifest app's platform.
    appFaces(platform, files);
    return { files, platform };
  }

  /** Read source without creating a journal. Once it exists, use Jini's revision lock. */
  async function readWorkspace(id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const before = committing.get(id);
    if (before) return before;
    const history = join(location(id), 'history');
    const hasJournal = () => lstat(history).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return false;
    });
    if (!await hasJournal()) {
      const source = await scanSource(id, signal);
      if (!await hasJournal()) return source;
    }
    return withFileLock({ lockPath: join(history, 'project.lock'), run: () => scanSource(id, signal) },
      { staleMs: Infinity, sleep: ({ durationMs }) => setTimeout(durationMs, undefined, { signal }) });
  }

  async function readAssetBytes(project: FileTreeProject, revisionId: string, paths: string[], signal: AbortSignal) {
    const bytes: Record<string, Uint8Array> = {};
    for (const relativePath of paths) {
      signal.throwIfAborted();
      bytes[relativePath] = await project.readBytes({ revisionId, relativePath });
    }
    return bytes;
  }

  async function readSavedSource(id: string, signal: AbortSignal, includeBytes: boolean, publishing = false) {
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      try {
        const snapshot = await withProject(id, async (project, skipped) => {
          const revision = await project.getRevision();
          const saved = await project.readRevision({ revisionId: revision.revisionId });
          const { parts } = saved;
          const { platform } = await summary(id);
          const files = Object.fromEntries(Object.entries(parts).filter(([path]) => sourcePolicy({ relativePath: path, platform })));
          const sourceParts = Object.entries(files).filter(([path]) => !isBinaryAssetPath(path));
          if (sourceParts.length > maxProjectFiles || sourceParts.some(([path, text]) => Buffer.byteLength(text) > sourceByteLimit(path))
              || sourceParts.reduce((total, [, text]) => total + Buffer.byteLength(text), 0) > maxTreeBytes) {
            throw new ProjectError({ code: 'LIMIT', message: 'The workspace exceeds its source byte limits.' });
          }
          const assets = savedAssets(saved);
          appFaces(platform, files);
          const assetBytes = includeBytes ? await readAssetBytes(project, revision.revisionId, Object.keys(assets), signal) : {};
          return { files, assets, assetBytes, platform, revision, changes: [], ...await skippedFiles(project, skipped), ...(additionAt(id, revision) && { canRemoveAddedFace: true }) };
        });
        if (snapshot) return snapshot;
      } catch (error) {
        if (error instanceof ProjectError && error.code === 'INVALID_PATH') throw new ToolInputError({ message: error.message });
        if (error instanceof ProjectError && error.code === 'SNAPSHOT_EXPIRED' && publishing) {
          throw new ToolInputError({ message: 'The saved source or dependency pins changed. Plan again.' });
        }
        if (!(error instanceof ProjectError && (error.code === 'CONFLICT' || error.code === 'SNAPSHOT_EXPIRED'))) throw error;
      }
    }
    throw new Error('The app changed while reading files. Try again.');
  }

  async function readSource(id: string, signal = lifecycle.signal): Promise<WorkspaceSource> {
    const { assetBytes: _assetBytes, ...source } = await readSavedSource(id, signal, false);
    return source;
  }

  const readOutputSource = (id: string, signal: AbortSignal) => readSavedSource(id, signal, true);

  // Full source downloads and private backups include the phone face. Reuse the guarded snapshot
  // and the app's layout policy instead of walking the profile or exporting generated directories.
  function mobileBackup({ files, platform }: WorkspaceSource, pins: Record<string, string>): Files {
    if (platform === 'linked') {
      return Object.fromEntries(Object.entries(files).filter(([path]) =>
        path !== facesManifestPath && (path === checkEntry || isAppTestPath(path) || isLinkedScaffold(path) || isLinkedSourcePath(path, files))));
    }
    const layout = sourceLayout(Object.keys(files));
    const routes = (layout === 'faces' ? 'mobile/' : '') + 'app/';
    if (!files[sourceLayouts[layout].expo.app] && !Object.keys(files).some(path => path.startsWith(routes))) {
      throw new ToolInputError({ message: 'Save the mobile app before pushing source.' });
    }
    const scaffold = layout === 'faces' ? facesScaffold(platform, files) : expoAppFiles;
    const web = appFaces(platform, files).web;
    const result = Object.fromEntries(Object.entries(files).filter(([path]) => path !== facesManifestPath &&
      (path === checkEntry || isAppTestPath(path) || isProjectModule(path) || Object.hasOwn(scaffold, path) || inSourceRoots('expo', layout, path) || isExpoProjectPath(path, layout) || web && inSourceRoots('react', layout, path))));
    // Older projects kept direct pins only in deps/. Fill those gaps without
    // reserializing reviewed manifests that already contain their dependencies.
    if (Object.keys(pins).length) {
      for (const path of ['package.json', 'mobile/package.json']) {
        if (scaffold[path] !== undefined) result[path] ??= scaffold[path];
      }
      Object.assign(result, manifestPatch(result, pins, true, true));
    }
    return result;
  }

  async function readShippingSource(id: string, signal: AbortSignal, publish: boolean | 'assets' | 'github-source' | 'source-zip' = false,
    download?: { title: string; stem: string }) {
    const deps = join(location(id), 'deps');
    return withFileLock({ lockPath: deps + '.lock', run: async () => {
      const snapshot = await readSavedSource(id, signal, true, publish === 'github-source' || publish === true || publish === 'assets');
      const { files, platform, revision, assets, assetBytes } = snapshot;
      const binary = { assetMetadata: assets, assetBytes, skipped: snapshot.skipped };
      const layout = sourceLayout(Object.keys(files));
      const faces = appFaces(platform, files);
      // Linked source uses one root install for both faces and core/. Its saved starter stays locked.
      if ((publish === 'source-zip' || publish === 'github-source') && platform === 'linked') {
        const archive = publish === 'source-zip' ? { ...files } : mobileBackup(snapshot, {});
        delete archive[facesManifestPath];
        const shared = preview.sharedRequirements ? await usedSharedPackages({ platform, files: archive }, preview.sharedRequirements, isAppTestPath) : {};
        const output = await linkedOutputPackages(archive, await dependencyPins(deps), shared, deps, signal);
        return { files: output.files, revision: revision.revisionId, ...binary,
          ...(output.skipped && { skipped: [...binary.skipped ?? [], output.skipped] }) };
      }
      if (publish !== 'github-source' && !(publish === 'source-zip' && faces.mobile) && (!hasReactWeb({ platform, faces }) || !files[reactSources(Object.keys(files)).entry])) {
        throw new ToolInputError({ message: 'Save a React web app before shipping.' });
      }
      if (publish === 'github-source' || publish === 'source-zip' && faces.mobile) {
        const pins = await dependencyPins(deps);
        if (faces.mobile) {
          if (Object.keys(pins).length) for (const name of Object.keys(await preview.sharedPackages([]))) delete pins[name];
          const used = await usedSharedPackages({ platform, files: mobileBackup(snapshot, {}) }, preview.sharedRequirements, isAppTestPath);
          return { files: mobileBackup(snapshot, { ...pins, ...used }), revision: revision.revisionId, ...binary };
        }
        if (!files['package.json']) throw new ToolInputError({ message: 'Save the app before pushing source.' });
        // Private backups preserve the guarded snapshot. Only add approved dependencies missing from the manifest.
        const backup = { ...files };
        delete backup[facesManifestPath];
        if (Object.keys(pins).length) {
          const manifest = JSON.parse(files['package.json']);
          manifest.dependencies = { ...pins, ...manifest.dependencies };
          backup['package.json'] = JSON.stringify(manifest, null, 2) + '\n';
        }
        return { files: backup, revision: revision.revisionId, ...binary };
      }
      const base = layout === 'faces' ? webStarter(files) : appFiles;
      const scaffold = files[checkEntry] ? withCodeChecks(base) : { ...base };
      delete scaffold[facesManifestPath];
      const manifest = JSON.parse(scaffold['package.json']!);
      const pins = await dependencyPins(deps);
      // Built-ins resolve from the shell first in Preview. Export those same exact versions.
      manifest.dependencies = { ...pins, ...manifest.dependencies };
      const web: Files = { ...scaffold, ...Object.fromEntries(Object.entries(files).filter(([name]) =>
        inSourceRoots('react', layout, name) || name === (layout === 'faces' ? 'web/index.html' : 'index.html') ||
        download && !faces.mobile && (isProjectModule(name) || isAppTestPath(name) || name === checkEntry ||
          name === 'tsconfig.json' || name === 'oxlint.json'))),
        'package.json': JSON.stringify(manifest, null, 2) + '\n' };
      if (download) {
        // A Both app's web-only package is synthesized. Preserve an existing
        // single-face owner manifest unless it is exactly our generated copy.
        const saved = files['package.json'];
        const generated = faces.mobile || web[checkEntry] === scaffold[checkEntry] && (saved === undefined ||
          saved === scaffold['package.json'] || saved === manifestPatch(scaffold, pins, false, true)['package.json']);
        if (!generated) web['package.json'] = manifestPatch(files, pins, false, true)['package.json'] ?? saved;
        prepareWebArchive(web, { escapedTitle: escapeHtml({ text: download.title }), stem: download.stem },
          { generated, pinnedUi: Object.hasOwn(pins, '@jini-ai/ui') });
      }
      return { files: web, revision: revision.revisionId, ...binary, ...(publish === 'assets'
        ? { assets: await preview.publicAssets(id, web, assetBytes) } : publish === true && { html: await preview.staticWeb(id, web, assetBytes) }) };
    } }, { sleep: ({ durationMs }) => setTimeout(durationMs, undefined, { signal }) });
  }

  /** Coalesce native notifications. Poll the Jini revision only if the OS watcher is unavailable. */
  function watchSource(id: string) {
    if (removing.has(id)) return () => {};
    let entry = watched.get(id);
    if (!entry) {
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, lifecycle.signal]);
      let timer: NodeJS.Timeout | undefined;
      let watcher: FSWatcher | undefined;
      let polling = false;
      let dirty = true;
      let capturing = false;
      let generation: number | undefined;
      let captureFailed = false;
      const report = (error: unknown) => {
        if (!signal.aborted) reporter.record({ error, step: 'Capture edits from disk', operation: 'jenzi.workspace' });
      };
      function schedule() {
        if (signal.aborted || timer || capturing || (!dirty && !polling)) return;
        timer = globalThis.setTimeout(() => {
          timer = undefined;
          dirty = false;
          capturing = true;
          // Opening the Jini project captures external source changes without rewriting them.
          void withProject(id, (project) => project.getRevision()).then((next) => {
            const changed = next.generation !== generation || captureFailed;
            if (changed && !signal.aborted) preview.syncPhone?.(id);
            if (!signal.aborted && generation !== undefined && next.generation !== generation) preview.sourceChanged(id);
            generation = next.generation;
            captureFailed = false;
            if (changed && !signal.aborted) onChanged(id, { generation: next.generation });
          }).catch((error: unknown) => {
            if (!captureFailed) {
              report(error);
              if (!signal.aborted) onChanged(id, {});
            }
            captureFailed = true;
          }).finally(() => {
            capturing = false;
            schedule();
          });
        }, polling ? 750 : 120).unref();
      }
      function fallBack(error: unknown) {
        if (signal.aborted || polling) return;
        report(error);
        watcher?.close();
        polling = true;
        schedule();
      }
      void trackSourceWork(id, () => root(id)).then((path) => {
        if (signal.aborted) return;
        try {
          watcher = watch(path, { recursive: true, persistent: false, signal }, (event, name) => {
            const relativePath = name?.split(sep).join('/');
            if (relativePath && !isBinaryAssetPath(relativePath) && !sourcePolicy({ relativePath }) && !(event === 'rename' &&
              (isAssetLocation(relativePath + '/') || /^(?:src|web|mobile|core|apps|packages)(?:\/[\w-]+)*$/.test(relativePath)))) return;
            dirty = true;
            schedule();
          });
          watcher.on('error', fallBack);
          schedule();
        } catch (error) { fallBack(error); }
      }).catch(report);
      entry = { users: 0, stop: () => { controller.abort(); clearTimeout(timer); } };
      watched.set(id, entry);
    }
    entry.users++;
    const current = entry;
    return () => {
      if (--current.users !== 0) return;
      current.stop();
      if (watched.get(id) === current) watched.delete(id);
    };
  }

  async function changeFace(id: string, face: 'web' | 'mobile' | 'undo', signal: AbortSignal, revision?: RevisionToken, turnId?: string, screens?: Files) {
    const expectedRevision = revision ?? (await readSource(id, signal)).revision;
    const output = await update({ id, expectedRevision, face, signal, turnId, screens });
    onChanged(id);
    return output;
  }

  async function update({ id, expectedRevision, patch = {}, assetPatch = {}, deletePaths = [], requestedPlatform, signal, editorSave, turnId, restoring, face, screens, addChecks }: {
    face?: 'web' | 'mobile' | 'undo'; screens?: Files; addChecks?: true;
    id: string; expectedRevision: RevisionToken; patch?: Files; assetPatch?: Record<string, Uint8Array>; deletePaths?: string[]; requestedPlatform?: AppPlatform;
    signal: AbortSignal; editorSave?: boolean; turnId?: string; restoring?: boolean;
  }): Promise<WorkspaceSnapshot> {
    if (writes.has(id)) throw new ToolInputError({ message: 'Wait for the current save to finish before writing again.' });
    const building = preview.pendingBuild(id);
    const writing = (async () => {
      // Reserve the write before waiting so no new build starts on this app's old revision.
      if (building) await waitForWork(building.catch(() => {}), signal);
      return withProject(id, async (project, skipped) => {
        signal.throwIfAborted();
        const currentRevision = await project.capture();
        if (expectedRevision.generation !== currentRevision.generation || expectedRevision.revisionId !== currentRevision.revisionId) {
          throw new ToolInputError({ message: 'The project changed. Reload the workspace or start a new turn before saving.' });
        }
        const saved = await project.readRevision({ revisionId: currentRevision.revisionId });
        const { parts } = saved;
        const previous = Object.fromEntries(Object.entries(parts).filter(([path]) => sourcePolicy({ relativePath: path })));
        const previousAssets = savedAssets(saved);
        if (editorSave && Object.keys(patch).some((path) => !Object.hasOwn(previous, path))) {
          throw new ToolInputError({ message: 'Open an existing source file to save it.' });
        }
        const hasFiles = Boolean(Object.keys(previous).length);
        const current = await summary(id);
        if (requestedPlatform && requestedPlatform !== current.platform && (hasFiles || current.platform !== 'react' || requestedPlatform !== 'expo')) {
          throw new ToolInputError({ message: `This project already targets ${current.platform}. Omit platform or keep its current value.` });
        }
        const platform = requestedPlatform ?? current.platform;
        const layout = sourceLayout(Object.keys(previous));
        const present = appFaces(platform, previous);
        const addition = face && face !== 'undo' ? planFaceAddition(platform, previous, face, screens) : undefined;
        if (face === 'undo') {
          const saved = additionAt(id, currentRevision);
          if (!saved) throw new ToolInputError({ message: 'The added face has changed and cannot be removed safely.' });
          ({ patch, deletePaths } = saved.rollback);
        } else if (addition) patch = addition.patch;
        const editable = (path: string) => isSourcePath(path) && (isProjectModule(path) || (platform === 'linked' ? isLinkedSourcePath(path, previous)
          : platform === 'vue' ? path.startsWith('src/')
            : present.web && (inSourceRoots('react', layout, path) || layout === 'faces' && path === 'web/index.html')
              || present.mobile && (inSourceRoots('expo', layout, path) || isExpoProjectPath(path, layout))));
        if (!face && (Object.hasOwn(patch, facesManifestPath) || deletePaths.includes(facesManifestPath))) {
          throw new ToolInputError({ message: 'Jenzi manages jenzi.json. Change faces in Preview.' });
        }
        if (Object.keys(patch).some(path => face || restoring ? !sourcePolicy({ relativePath: path, platform }) : !editable(path))
          || Object.keys(assetPatch).some(path => !isBinaryAssetPath(path))
          || deletePaths.some(path => !Object.hasOwn(previousAssets, path) && (face ? !sourcePolicy({ relativePath: path, platform }) : !editable(path)))) {
          throw new ToolInputError({ message: 'The file is outside the editable source paths for this project.' });
        }
        if (deletePaths.some(path => !Object.hasOwn(previous, path) && !Object.hasOwn(previousAssets, path))) {
          throw new ToolInputError({ message: 'A file to delete is no longer in the project.' });
        }
        // Only the reviewed owner action can synthesize non-editable tooling changes.
        if (addChecks) patch = codeCheckPatch(previous);
        // Native editors can skip scaffold files. Only fill gaps during ordinary saves.
        const assetOnly = !hasFiles && !Object.keys(patch).length && Object.keys(assetPatch).length > 0;
        const scaffold = addChecks || face || restoring || assetOnly || platform === 'linked' ? {}
          : platform === 'vue' ? vueAppFiles : layout === 'faces' ? facesScaffold(platform, previous, patch)
            : hasFiles ? {} : platform === 'expo' ? expoAppFiles : appFiles;
        // Keep empty planning workspaces empty until the first actual starter save.
        const firstSave = !hasFiles && !face && !restoring && !assetOnly;
        const missing = Object.fromEntries(Object.entries(firstSave && Object.keys(scaffold).length ? prepareStarter(scaffold) : scaffold)
          .filter(([path]) => !Object.hasOwn(previous, path)));
        const updates: Files = { ...missing, ...patch };
        // A package may be approved before the first save, or before a second
        // face exists. Do not create a source tree just to install a package.
        if ((firstSave || addition) && platform !== 'linked') {
          const mobile = present.mobile || face === 'mobile';
          const pins = await dependencyPins(join(location(id), 'deps'));
          if (Object.keys(pins).length) {
            if (mobile) for (const name of Object.keys(await preview.sharedPackages([]))) delete pins[name];
            Object.assign(updates, manifestPatch(updates, pins, mobile, true));
          }
        }
        const files = { ...previous, ...updates };
        for (const path of deletePaths) delete files[path];
        checkProposedTree(files, platform);
        // The manifest checks face entries. Expo resolves the selected app, including Router and custom hooks.
        const next = appFaces(platform, files);
        const changes = Object.entries(updates).filter(([path, after]) => previous[path] !== after)
          .map(([path, after]) => ({ path, before: previous[path] ?? null, after }));
        const removals = deletePaths.filter(path => Object.hasOwn(previous, path)).map(path => ({ path, before: previous[path], after: null }));
        const operations: FileChange[] = [
          ...changes.map(({ path, before, after }): FileChange => before === null
            ? { op: 'create', relativePath: path, content: after }
            : { op: 'replace', id: path, content: after }),
          ...Object.entries(assetPatch).map(([path, bytes]): FileChange => ({
            kind: Object.hasOwn(previousAssets, path) || Object.hasOwn(parts, path) ? 'replace' : 'create', path, bytes,
          })),
          ...deletePaths.map((path): FileChange => ({ op: 'delete', id: path })),
        ];
        // Agent batches remain build-gated. The editor saves first so a broken draft remains editable.
        // A build that waits for the Expo download is not broken: save, and Preview says Expo is missing until then.
        const textAssetChanges = Object.fromEntries(changes.filter(({ path }) => isBinaryAssetPath(path))
          .map(({ path, after }) => [path, Buffer.from(after)]));
        const candidateAssets = { ...textAssetChanges, ...assetPatch };
        const assetsChanged = Object.keys(candidateAssets).length > 0 || deletePaths.some(path => Object.hasOwn(previousAssets, path));
        const buildAssets = async () => ({
          ...await readAssetBytes(project, currentRevision.revisionId,
            Object.keys(previousAssets).filter(path => !deletePaths.includes(path) && !Object.hasOwn(candidateAssets, path)), signal),
          ...candidateAssets,
        });
        const omissions = await skippedFiles(project, skipped);
        let awaitingSetup = false;
        const projectPreview: BuiltPreview = editorSave || addChecks ? { preview: null } : await buildAssets().then(bytes => preview.build(id, platform, files, signal, bytes,
          assetsChanged ? undefined : currentRevision.revisionId)).catch(async cause => {
          signal.throwIfAborted();
          if (preview.isSetupRequired(cause)) {
            awaitingSetup = true;
            return { preview: null };
          }
          const error = await explainSkippedImport(importedOmission, { error: cause, files, assets: { ...previousAssets, ...candidateAssets }, ...omissions });
          preview.rememberBuildFailure(id, null, error);
          if (restoring) throw new ToolInputError({ message: error instanceof Error ? error.message : 'The Undo build failed.' });
          throw error;
        });
        try {
          committing.set(id, { files: previous, platform: current.platform });
          // An empty React workspace can explicitly choose Expo on first save. Its manifest disables legacy detection,
          // and a second save cannot switch a workspace that has files. So switch first: a save never commits without it.
          const switching = platform !== current.platform;
          const result = await (async () => {
            if (switching) await setPlatform(id, platform, lifecycle.signal);
            const applied = await project.applyTurn({ expectedRevision, changes: operations }, { signal });
            if (applied.status === 'rejected') throw new Error(applied.diagnostics.map(({ message }) => message).join('\n'));
            return applied;
          })().catch(async error => {
            // Put the old platform back only while the files are still the old ones.
            if (switching) await (async () => {
              if ((await project.getRevision()).revisionId === currentRevision.revisionId) await setPlatform(id, current.platform, lifecycle.signal);
            })().catch(failure => reporter.record({ error: failure, step: 'Restore the platform after a failed save', operation: 'jenzi.workspace' }));
            throw error;
          }).finally(() => committing.delete(id));
          if (addition) additions.set(id, { revision: result.revision, rollback: addition.rollback });
          else additions.delete(id);
          // Derived from what was just committed. Reading the revision back could fail a save that already happened.
          const assets = Object.fromEntries([
            ...Object.entries(previousAssets).filter(([path]) => !deletePaths.includes(path)),
            // Jini records the SHA-256 and length of the raw bytes, which for UTF-8 text is sourceChecksum of that text.
            ...Object.entries(candidateAssets).map(([path, bytes]) =>
              [path, { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.byteLength }] as const),
          ]);
          for (const [path, bytes] of Object.entries(assetPatch)) {
            delete files[path];
            if (!sourcePolicy({ relativePath: path, platform })) continue;
            try { files[path] = sourceDecoder.decode(bytes); } catch { /* Binary assets have no text entry. */ }
          }
          const source = { files, assets, platform, ...omissions, ...(addition && { canRemoveAddedFace: true }), changes: [...changes, ...removals], revision: result.revision };
          turns.committed(id, { files: previous, generation: expectedRevision.generation }, source, turnId);
          if (!next.mobile) preview.forgetPhone(id);
          else preview.syncPhone?.(id);
          if (!next.web && present.web) preview.evict(id);
          else if (next.web && !editorSave && !addChecks && !awaitingSetup) {
            await preview.rememberBuild(id, result.revision, projectPreview).catch(async error => {
              // The source is already saved. A failed write here would make the caller write it again.
              preview.rememberBuildFailure(id, result.revision.revisionId, error);
              // The next open rebuilds, also over a preview restored at startup.
              preview.sourceChanged(id);
              await projectPreview.reservation?.release().catch((failure: unknown) =>
                reporter.record({ error: failure, step: 'Release Expo preview pin', operation: 'jenzi.preview' }));
            });
          }
          else preview.sourceChanged(id);
          return { ...source, preview: projectPreview.preview };
        } catch (error) {
          await projectPreview.reservation?.release();
          throw error;
        }
      });
    })();
    writes.set(id, writing);
    try { return await writing; }
    finally { writes.delete(id); }
  }

  /** Recheck the selected packages against the current app under a single workspace write. */
  async function editPackages(id: string, change: PackageChange, registry: string, signal: AbortSignal,
    expectedRevision: RevisionToken) {
    if (writes.has(id)) throw new ToolInputError({ message: 'Wait for the current workspace write to finish.' });
    const building = preview.pendingBuild(id);
    let pinned: Awaited<ReturnType<typeof changePackages>> | undefined;
    let saved: WorkspaceSource | undefined;
    let changed = false;
    const writing = Promise.resolve().then(async () => {
      if (building) await waitForWork(building.catch(() => {}), signal);
      const { files, assets, platform, revision } = await readSource(id, signal);
      const stale = () => new ToolInputError({ message: 'The app changed. Read the current revision and try the package change again.' });
      if (revision.generation !== expectedRevision.generation || revision.revisionId !== expectedRevision.revisionId) throw stale();
      const faces = appFaces(platform, files);
      for (const { name } of change.requests) {
        const refusal = packageRefusal(name, { platform, faces });
        if (refusal) throw new ToolInputError({ message: refusal });
      }
      const shared = faces.mobile ? await preview.sharedPackages(change.requests.map(request => request.name)) : undefined;
      pinned = await withProject(id, project => changePackages(location(id), change, registry, signal, shared, async edits => {
        signal.throwIfAborted();
        const patch: Files = platform === 'linked' ? {} : manifestPatch(files, edits, faces.mobile);
        const changes = Object.entries(patch).map(([path, after]) => ({ path, before: files[path]!, after }));
        if (!changes.length) {
          const current = await project.capture();
          if (current.generation !== revision.generation || current.revisionId !== revision.revisionId) throw stale();
          return;
        }
        const next = { ...files, ...patch };
        checkProposedTree(next, platform);
        committing.set(id, { files, platform });
        try {
          const result = await project.applyTurn({ expectedRevision, changes: changes.map(({ path, after }) =>
            ({ op: 'replace', id: path, content: after })) }, { signal });
          if (result.status === 'rejected') throw stale();
          saved = { platform, files: next, assets, revision: result.revision, changes };
        } catch (error) {
          if (error instanceof ProjectError && error.code === 'CONFLICT') throw stale();
          throw error;
        } finally { committing.delete(id); }
      }));
      // Undoing a source turn must not separately undo the dependency metadata.
      if (saved) turns.committed(id, { files, generation: revision.generation }, saved);
      changed = pinned.some(pin => !pin.shared);
      if (changed) {
        preview.invalidate(id);
        preview.syncPhone?.(id, true);
      }
    });
    writes.set(id, writing);
    try { await writing; }
    finally { writes.delete(id); }
    if (changed) onChanged(id);
    return { pins: pinned!, saved };
  }

  async function finishTurn(id: string, turnId: string, signal: AbortSignal) {
    const result = await turns.finish(id, turnId, async () => {
      const writing = writes.get(id);
      if (writing) await waitForWork(writing.catch(() => {}), signal);
      return readSource(id, signal);
    });
    if (result?.changes.length || result?.untrackedNativeEdit || result?.binaryEdit) {
      preview.syncPhone?.(id);
      onChanged(id);
    }
    return result;
  }

  async function undoTurn(id: string, turnId: string, signal: AbortSignal, actor?: string,
    approve?: (paths: string[]) => boolean) {
    const result = await turns.undo(id, turnId, signal, () => readSource(id, signal), (current, patch) =>
      update({ id, expectedRevision: current.revision, patch, signal, turnId: actor, restoring: true }), approve);
    if (!result.conflicts.length && !result.confirmationRequired) onChanged(id);
    return result;
  }

  async function withAppRemoval<T>({ id, permanent }: { id: string; permanent: boolean }, action: () => Promise<T>) {
    if (writes.has(id) || preview.pendingBuild(id)) throw new ToolInputError({ message: 'Wait for the current app work to finish.' });
    removing.add(id);
    const working = Promise.resolve().then(async () => {
      // Jini's capture can create journal parents. Stop the watcher and drain app-local
      // source work before renaming so it cannot recreate the live path after the move.
      watched.get(id)?.stop();
      watched.delete(id);
      await Promise.allSettled(sourceWork.get(id) ?? []);
      // A purged item is already inactive. Keep its Trash record if preview cleanup fails.
      if (permanent) await preview.removeApp(id, true);
      const result = await action();
      additions.delete(id);
      preview.evict(id);
      try {
        // After the move, no new phone session can prepare source for this project.
        if (!permanent) await preview.removeApp(id, false);
      } finally { onChanged(id); }
      return result;
    });
    writes.set(id, working);
    try { return await working; }
    finally { writes.delete(id); removing.delete(id); }
  }

  async function isLiveReact(id: string) {
    if (removing.has(id)) return false;
    try {
      const appDir = location(id);
      const [directory, canonicalDir, profile, metadata] = await Promise.all([
        lstat(appDir), realpath(appDir), realpath(dirname(appDir)), lstat(join(appDir, 'app.json')),
      ]);
      if (!directory.isDirectory() || canonicalDir !== join(profile, id) || !metadata.isFile()) return false;
      const app = await summary(id);
      return app.id === id && hasReactWeb(app) && !removing.has(id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') reporter.record({ error, step: 'Check a saved React preview', operation: 'jenzi.preview' });
      return false;
    }
  }

  return { withAppRemoval, trackSourceWork, changeFace, initializeFeature, readWorkspace, readSource, readOutputSource, readShippingSource, readPreview: preview.readPreview, update, editPackages,
    reconcilePreview: () => preview.reconcile(async id => {
      const app = await summary(id).catch(() => undefined);
      return app?.id === id && app.platform === 'linked';
    }, isLiveReact), isLiveReact, clearReactRestore: preview.clearReactRestore,
    linkedMarker: (artifact: PreviewArtifact) => preview.linkedMarker(artifact),
    beginTurn: (id: string, snapshot: WorkspaceSource, cwd: string, previewRepair?: true) => turns.begin(id, snapshot, cwd, () =>
      sourcePaths(sourceReader(cwd), snapshot.platform), path =>
      sourcePolicy({ relativePath: path, platform: snapshot.platform })
        ? sourceByteLimit(path)
        : undefined, previewRepair),
    finishTurn, undoTurn, deletionFacts: turns.deletionFacts, async listTurns(id: string) { await summary(id); return turns.list(id); },
    rememberPhone: preview.rememberPhone, lastPhone: preview.lastPhone, rememberBuildFailure: preview.rememberBuildFailure,
    lastBuild: preview.lastBuild, async close() {
    lifecycle.abort();
    for (const entry of watched.values()) entry.stop();
    watched.clear();
    await Promise.allSettled([...sourceWork.values()].flatMap(tasks => [...tasks]).concat(
      [...writes.values()], preview.pendingBuilds()));
    await preview.close();
  }, watchSource };
}
