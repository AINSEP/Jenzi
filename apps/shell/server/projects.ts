import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { addAbortListener } from 'node:events';
import { watch, type FSWatcher } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { redactSecrets, ToolInputError } from '@jini-ai/core';
import { createGuardedFileReader, createNodeGuardedReaderFilesystem, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { openFileTreeProject, ProjectError, type FileChange, type FileTreeProject, type ProjectFilesystemPort, type RevisionToken } from '@jini-ai/vibecoding/node';
import { appIdPattern, isEditableSourcePath, type AppPlatform, type AppSummary, type Files, type PreviewBuildStatus, type PreviewView, type WorkspaceSnapshot, type WorkspaceSource } from '../src/shared/contracts.ts';
import { ExpoSetupRequired } from './expo-cache.ts';
import type { createExpoPreview } from './expo-preview.ts';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { renderPreview } from './preview.ts';
import { dependencyPins, installPackage, type packagePin } from './dependencies.ts';
import { createTurnChanges } from './turn-changes.ts';
import { appFiles, expoAppFiles } from './starter.ts';
import { isLinkedScaffold, isLinkedSourcePath, linkedStarterFiles } from './linked.ts';

export const maxSourceBytes = 64_000;
export const maxProjectFiles = 48;
const maxLockBytes = 384_000;
export const isSourcePath = isEditableSourcePath;
const filesystem: ProjectFilesystemPort = {
  createReader: (input, options) => createGuardedFileReader({ ...input, filesystem: createNodeGuardedReaderFilesystem({}) }, options),
  withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync,
};
const sourcePolicy = ({ relativePath, platform }: { relativePath: string; platform?: AppPlatform }) => {
  const editable = isSourcePath(relativePath);
  const linked = isLinkedScaffold(relativePath) || (editable && isLinkedSourcePath(relativePath));
  const single = Object.hasOwn(appFiles, relativePath) || Object.hasOwn(expoAppFiles, relativePath)
    || (editable && relativePath.startsWith('src/'));
  return platform === undefined ? linked || single : platform === 'linked' ? linked : single;
};
const ignoredSourceDirs = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage',
  '.next', '.nuxt', '.angular', '.vite', '.cache', '.turbo']);

function sourceReader(rootPath: string) {
  return filesystem.createReader({ rootPath, denyRules: { segments: ignoredSourceDirs, filenamePatterns: [/^\./] },
    limits: { maxFileBytes: maxLockBytes, binarySniffBytes: 1024, maxListedFiles: maxProjectFiles + 1,
      maxWalkDepth: 32, maxWalkEntries: maxProjectFiles * 33 },
  }, { excludedListingDirs: ignoredSourceDirs });
}

function sourcePaths(reader: ReturnType<typeof sourceReader>, platform: AppPlatform) {
  const listing = reader.list({});
  const paths = listing.files.filter(relativePath => sourcePolicy({ relativePath, platform }));
  if (listing.truncated || paths.length > maxProjectFiles) {
    throw new ToolInputError({ message: 'The workspace exceeds its source tree limits.' });
  }
  return paths;
}

async function readFiles(project: FileTreeProject): Promise<Files> {
  const parts = await project.target.listParts();
  return Object.fromEntries(await Promise.all(parts.map(async ({ id }) => [id, await project.target.readPart({ id })])));
}

type PendingBuild = { view: Promise<PreviewView>; forced: boolean; abort: AbortController; waiters: number };
type BuildEntry = { revisionId?: string; lastGood: PreviewView['artifact']; result?: PreviewView; pending?: PendingBuild };
type BuiltPreview = { preview: string | null; reservation?: Awaited<ReturnType<ReturnType<typeof createExpoPreview>['render']>> & {
  webUrl?: string; api?: string;
} };
const previewBuilds = channel('jenzi.preview.build');
const sourceDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Cancel one caller's wait without cancelling work another view still needs. */
async function waitForWork<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let stop: ReturnType<typeof addAbortListener> | undefined;
  const canceled = new Promise<never>((_, reject) => { stop = addAbortListener(signal, () => reject(signal.reason)); });
  try { return await Promise.race([work, canceled]); }
  finally { stop?.[Symbol.dispose](); }
}

/** Compose Jini's project API with local app metadata and the preview compilers. */
export function createProjects(dataDir: string, expo: ReturnType<typeof createExpoPreview>, onChanged: (id: string) => void, reporter: ErrorReporter) {
  const builds = new Map<string, BuildEntry>();
  const lastBuilds = new Map<string, PreviewBuildStatus>();
  const writes = new Map<string, Promise<unknown>>();
  const committing = new Map<string, Pick<WorkspaceSource, 'files' | 'platform'>>();
  const watched = new Map<string, { users: number; stop: () => void }>();
  const captures = new Set<Promise<void>>();
  const lifecycle = new AbortController();

  function location(id: string) {
    if (!appIdPattern.test(id)) throw new Error('Invalid app ID.');
    return join(dataDir, id);
  }

  const turns = createTurnChanges(location);

  async function summary(id: string): Promise<AppSummary> {
    const app = JSON.parse(await readFile(join(location(id), 'app.json'), 'utf8')) as AppSummary;
    const expoManifest = await lstat(join(location(id), 'files', 'app.json')).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    return { ...app, platform: app.platform === 'linked' ? 'linked' : expoManifest?.isFile() ? 'expo' : app.platform ?? 'react' };
  }

  async function list(): Promise<AppSummary[]> {
    await mkdir(dataDir, { recursive: true });
    const entries = await readdir(dataDir, { withFileTypes: true });
    const apps: AppSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !appIdPattern.test(entry.name)) continue;
      try {
        apps.push(await summary(entry.name));
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
    }
    return apps.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async function create(name: string, platform: AppPlatform): Promise<AppSummary> {
    const app = { id: randomUUID(), name, platform, createdAt: new Date().toISOString() };
    const directory = location(app.id);
    await mkdir(directory, { recursive: true });
    if (platform === 'linked') {
      const starter = await linkedStarterFiles();
      await Promise.all(Object.entries(starter).map(async ([path, content]) => {
        const target = join(directory, 'files', path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content, { flag: 'wx' });
      }));
    }
    await writeFile(join(directory, 'app.json'), JSON.stringify(app), { flag: 'wx' });
    return app;
  }

  async function rename(id: string, name: string, signal: AbortSignal) {
    const filePath = join(location(id), 'app.json');
    await withFileLock({ lockPath: filePath + '.lock', run: async () => {
      signal.throwIfAborted();
      const saved = JSON.parse(await readFile(filePath, 'utf8')) as AppSummary;
      await writeJsonFileAtomicAsync({ filePath, data: { ...saved, name } });
    } });
    return summary(id);
  }

  async function root(id: string) {
    const directory = location(id);
    await readFile(join(directory, 'app.json'), 'utf8');
    const filesDir = join(directory, 'files');
    await mkdir(filesDir, { recursive: true });
    return filesDir;
  }

  async function withProject<T>(id: string, use: (project: FileTreeProject) => Promise<T>): Promise<T> {
    const { platform } = await summary(id);
    const project = await openFileTreeProject({ filesystem, root: await root(id), stateDir: join(location(id), 'history'),
      policy: { allows: ({ relativePath }) => sourcePolicy({ relativePath, platform }) },
    }, { limits: { maxFileBytes: platform === 'linked' ? maxLockBytes : maxSourceBytes, maxFiles: maxProjectFiles }, historyLimit: 10 });
    try { return await use(project); } finally { await project.close(); }
  }

  async function scanSource(id: string, signal: AbortSignal) {
    const filesDir = join(location(id), 'files');
    const { platform } = await summary(id);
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
    for (const relativePath of paths) {
      signal.throwIfAborted();
      const parts = relativePath.split('/');
      for (let depth = 1; depth <= parts.length; depth++) {
        const prefix = parts.slice(0, depth).join('/');
        const folded = prefix.toLowerCase();
        if (spellings.has(folded) && spellings.get(folded) !== prefix) throw new Error('Conflicting workspace path: ' + relativePath);
        spellings.set(folded, prefix);
      }
      const bytes = await reader.readBytes({ relativePath, maxBytes: relativePath === 'package-lock.json' ? maxLockBytes : maxSourceBytes });
      try { files[relativePath] = sourceDecoder.decode(bytes); }
      catch { throw new Error('Workspace source is not valid UTF-8: ' + relativePath); }
    }
    return { files, platform: platform === 'linked' ? platform : Object.hasOwn(files, 'app.json') ? 'expo' as const : platform };
  }

  /** Read source without creating a journal. Once it exists, use Jini's revision lock. */
  async function readWorkspace(id: string, signal: AbortSignal, revisioned = false) {
    signal.throwIfAborted();
    const before = revisioned ? undefined : committing.get(id);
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

  async function preview(id: string, platform: AppPlatform, files: Files, signal: AbortSignal): Promise<BuiltPreview> {
    if (Object.keys(files).length) previewBuilds.publish({ appId: id, platform });
    if (platform === 'linked') return { preview: null, reservation: await expo.linked.render(id, files, signal) };
    if (platform === 'react') return { preview: await renderPreview(files, join(location(id), 'deps')) };
    if (!Object.keys(files).length) return { preview: null };
    return { preview: null, reservation: await expo.render(id, files, signal) };
  }

  async function readSource(id: string, signal = lifecycle.signal): Promise<WorkspaceSource> {
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      try {
        const snapshot = await withProject(id, async (project) => {
          const revision = await project.getRevision();
          const source = await readWorkspace(id, signal, true);
          const after = await project.capture();
          if (after.generation === revision.generation && after.revisionId === revision.revisionId) {
            return { ...source, revision, changes: [] };
          }
        });
        if (snapshot) return snapshot;
      } catch (error) {
        if (!(error instanceof ProjectError && error.code === 'CONFLICT')) throw error;
      }
    }
    throw new Error('The app changed while reading files. Try again.');
  }

  async function readShippingSource(id: string, signal: AbortSignal) {
    const deps = join(location(id), 'deps');
    return withFileLock({ lockPath: deps + '.lock', run: async () => {
      const { files, platform, revision } = await readSource(id, signal);
      if (platform !== 'react' || !files['src/main.jsx']) throw new ToolInputError({ message: 'Save a React web app before shipping.' });
      const manifest = JSON.parse(appFiles['package.json']!);
      const pins = await dependencyPins(deps);
      // Built-ins resolve from the shell first in Preview. Export those same exact versions.
      manifest.dependencies = { ...pins, ...manifest.dependencies };
      return { files: { ...appFiles, ...Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith('src/'))),
        'package.json': JSON.stringify(manifest, null, 2) + '\n' }, revision: revision.revisionId };
    } }, { sleep: ({ durationMs }) => setTimeout(durationMs, undefined, { signal }) });
  }

  /** Coalesce native notifications. Poll the Jini revision only if the OS watcher is unavailable. */
  function watchSource(id: string) {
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
          const task = withProject(id, (project) => project.getRevision()).then((next) => {
            const changed = next.generation !== generation || captureFailed;
            generation = next.generation;
            captureFailed = false;
            if (changed && !signal.aborted) onChanged(id);
          }).catch((error: unknown) => {
            if (!captureFailed) {
              report(error);
              if (!signal.aborted) onChanged(id);
            }
            captureFailed = true;
          }).finally(() => {
            captures.delete(task);
            capturing = false;
            schedule();
          });
          captures.add(task);
        }, polling ? 750 : 120).unref();
      }
      function fallBack(error: unknown) {
        if (signal.aborted || polling) return;
        report(error);
        watcher?.close();
        polling = true;
        schedule();
      }
      void root(id).then((path) => {
        if (signal.aborted) return;
        try {
          watcher = watch(path, { recursive: true, persistent: false, signal }, (event, name) => {
            const relativePath = name?.split(sep).join('/');
            if (relativePath && !sourcePolicy({ relativePath }) && !(event === 'rename' &&
              /^(?:src|apps|packages)(?:\/[\w-]+)*$/.test(relativePath))) return;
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
      watched.delete(id);
    };
  }

  function buildEntry(id: string) {
    const entry = builds.get(id) ?? { lastGood: null };
    builds.delete(id);
    builds.set(id, entry);
    // One result and one last good artifact per recent app. Active builds finish before eviction.
    for (const [oldId, older] of builds) {
      if (builds.size <= 8) break;
      if (oldId !== id && !older.pending) builds.delete(oldId);
    }
    return entry;
  }

  async function rememberBuild(id: string, revision: RevisionToken, output: BuiltPreview) {
    const entry = buildEntry(id);
    const key = randomUUID();
    const before = entry.lastGood;
    lastBuilds.set(id, { revision: revision.revisionId, ok: true });
    if (output.reservation && !await output.reservation.activate(revision)) {
      if (!output.reservation.webUrl) {
        const newer = await expo.lastGood(id);
        entry.lastGood = newer ? { key: newer.key, expoUrl: newer.url, revision: newer.revision.revisionId } : null;
        entry.revisionId = newer?.revision.revisionId;
      }
    } else {
      const pair = output.reservation;
      entry.lastGood = pair?.webUrl ? {
        key, expoUrl: pair.url, webUrl: pair.webUrl, revision: revision.revisionId,
        nativeCommand: 'EXPO_PUBLIC_BOARD_API=' + pair.api + ' npm run ios',
      } : pair ? { key, expoUrl: pair.url, revision: revision.revisionId }
        : output.preview ? { key, html: output.preview, revision: revision.revisionId } : null;
      entry.revisionId = revision.revisionId;
    }
    entry.result = { artifact: entry.lastGood };
    if (before || entry.lastGood) onChanged(id);
    return entry.result;
  }

  function rememberBuildFailure(id: string, revision: string | null, error: unknown) {
    if (error instanceof ExpoSetupRequired) return;
    const message = error instanceof Error ? error.message : 'The build failed.';
    lastBuilds.set(id, { revision, ok: false, error: redactSecrets({ input: message }).slice(0, 2000) });
  }

  async function generatePreview(id: string, entry: BuildEntry, force: boolean, signal: AbortSignal): Promise<PreviewView> {
    let output: BuiltPreview | undefined;
    try {
      const { files, platform, revision } = await readSource(id, signal);
      if (!entry.lastGood && platform === 'expo') {
        const good = await expo.lastGood(id);
        if (good) entry.lastGood = { key: good.key, expoUrl: good.url, revision: good.revision.revisionId };
      }
      if (platform === 'expo' && !await expo.installed()) throw new ExpoSetupRequired();
      if (!force && entry.revisionId === revision.revisionId && entry.result) return entry.result;
      try {
        output = await preview(id, platform, files, signal);
        signal.throwIfAborted();
        return await rememberBuild(id, revision, output);
      } catch (error) {
        signal.throwIfAborted();
        entry.revisionId = revision.revisionId;
        rememberBuildFailure(id, revision.revisionId, error);
        throw error;
      }
    } catch (error) {
      await output?.reservation?.release();
      signal.throwIfAborted();
      if (error instanceof ExpoSetupRequired) return { artifact: entry.lastGood, error: error.message, needsExpoSdk: true };
      return (entry.result = { artifact: entry.lastGood, error: (error as Error).message });
    }
  }

  /** Both windows share a build. Cancel it only after its last waiter leaves. */
  async function readPreview(id: string, { force = false, signal = lifecycle.signal } = {}): Promise<PreviewView> {
    signal.throwIfAborted();
    location(id);
    const entry = buildEntry(id);
    const active = entry.pending;
    if (active && (active.abort.signal.aborted || (force && !active.forced))) {
      await waitForWork(active.view.catch(() => {}), signal);
      return readPreview(id, { force, signal });
    }
    const writing = writes.get(id);
    if (writing && !active) {
      await waitForWork(writing.catch(() => {}), signal);
      return readPreview(id, { force, signal });
    }
    const pending = active ?? (() => {
      const abort = new AbortController();
      const workSignal = AbortSignal.any([abort.signal, lifecycle.signal]);
      const view = generatePreview(id, entry, force, workSignal).finally(() => { entry.pending = undefined; });
      return (entry.pending = { view, forced: force, abort, waiters: 0 });
    })();
    pending.waiters++;
    try { return await waitForWork(pending.view, signal); }
    finally { if (--pending.waiters === 0 && entry.pending === pending) pending.abort.abort(); }
  }

  async function update({ id, expectedRevision, patch = {}, deletePaths = [], requestedPlatform, signal, editorSave, turnId, restoring }: {
    id: string; expectedRevision: RevisionToken; patch?: Files; deletePaths?: string[]; requestedPlatform?: AppPlatform;
    signal: AbortSignal; editorSave?: boolean; turnId?: string; restoring?: boolean;
  }): Promise<WorkspaceSnapshot> {
    if (writes.has(id)) throw new ToolInputError({ message: 'Wait for the current save to finish before writing again.' });
    const building = builds.get(id)?.pending?.view;
    const writing = (async () => {
      // Reserve the write before waiting so no new build starts on this app's old revision.
      if (building) await waitForWork(building.catch(() => {}), signal);
      return withProject(id, async (project) => {
        signal.throwIfAborted();
        const currentRevision = await project.getRevision();
        if (expectedRevision.generation !== currentRevision.generation || expectedRevision.revisionId !== currentRevision.revisionId) {
          throw new ToolInputError({ message: 'The project changed. Reload the workspace or start a new turn before saving.' });
        }
        const previous = await readFiles(project);
        if (editorSave && Object.keys(patch).some((path) => !Object.hasOwn(previous, path))) {
          throw new ToolInputError({ message: 'Open an existing source file to save it.' });
        }
        const hasFiles = Boolean(Object.keys(previous).length);
        const current = await summary(id);
        if (requestedPlatform && requestedPlatform !== current.platform && (hasFiles || current.platform !== 'react' || requestedPlatform === 'linked')) {
          throw new ToolInputError({ message: `This project already targets ${current.platform}. Omit platform or keep its current value.` });
        }
        const platform = requestedPlatform ?? current.platform;
        const editable = (path: string) => isSourcePath(path) && (platform === 'linked' ? isLinkedSourcePath(path) : path.startsWith('src/'));
        if (Object.keys(patch).some(path => restoring ? !sourcePolicy({ relativePath: path, platform }) : !editable(path))
          || deletePaths.some(path => !editable(path))) {
          throw new ToolInputError({ message: 'The file is outside the editable source paths for this project.' });
        }
        if (deletePaths.some(path => !Object.hasOwn(previous, path))) {
          throw new ToolInputError({ message: 'A file to delete is no longer in the project.' });
        }
        const updates = hasFiles || restoring ? patch : { ...(platform === 'expo' ? expoAppFiles : appFiles), ...patch };
        const files = { ...previous, ...updates };
        for (const path of deletePaths) delete files[path];
        if (Object.keys(files).length > maxProjectFiles) throw new ToolInputError({ message: `A project can contain up to ${maxProjectFiles} files.` });
        if (platform === 'expo' && (!Object.hasOwn(files, 'src/App.tsx') || !Object.hasOwn(files, 'src/hooks.ts'))) {
          throw new ToolInputError({ message: 'An Expo app needs src/App.tsx and src/hooks.ts.' });
        }
        const changes = Object.entries(updates).filter(([path, after]) => previous[path] !== after)
          .map(([path, after]) => ({ path, before: previous[path] ?? null, after }));
        const removals = deletePaths.map(path => ({ path, before: previous[path], after: null }));
        const operations: FileChange[] = [
          ...changes.map(({ path, before, after }): FileChange => before === null
            ? { op: 'create', relativePath: path, content: after }
            : { op: 'replace', id: path, content: after }),
          ...deletePaths.map((path): FileChange => ({ op: 'delete', id: path })),
        ];
        // Agent batches remain build-gated. The editor saves first so a broken draft remains editable.
        const projectPreview: BuiltPreview = editorSave ? { preview: null } : await preview(id, platform, files, signal).catch(error => {
          signal.throwIfAborted();
          rememberBuildFailure(id, null, error);
          throw error;
        });
        try {
          committing.set(id, { files: previous, platform: current.platform });
          const result = await project.applyTurn({ expectedRevision, changes: operations }, { signal }).finally(() => committing.delete(id));
          if (result.status === 'rejected') throw new Error(result.diagnostics.map(({ message }) => message).join('\n'));
          const source = { files, platform, changes: [...changes, ...removals], revision: result.revision };
          turns.committed(id, previous, source, turnId);
          if (!editorSave) await rememberBuild(id, result.revision, projectPreview);
          const { preview: html, reservation } = projectPreview;
          return { ...source, preview: html, expoPreviewUrl: reservation?.url, webPreviewUrl: reservation?.webUrl };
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

  async function addPackage(id: string, pin: ReturnType<typeof packagePin>, registry: string, signal: AbortSignal) {
    if (writes.has(id)) throw new ToolInputError({ message: 'Wait for the current workspace write to finish.' });
    const building = builds.get(id)?.pending?.view;
    const writing = Promise.resolve().then(async () => {
      if (building) await waitForWork(building.catch(() => {}), signal);
      if ((await summary(id)).platform !== 'react') {
        throw new ToolInputError({ message: 'Preview packages are not yet supported for Expo or linked apps.' });
      }
      await installPackage(location(id), pin, registry, signal);
      buildEntry(id).result = undefined;
    });
    writes.set(id, writing);
    try { await writing; }
    finally { writes.delete(id); }
    onChanged(id);
    return pin;
  }

  async function finishTurn(id: string, turnId: string, signal: AbortSignal) {
    const result = await turns.finish(id, turnId, async () => {
      const writing = writes.get(id);
      if (writing) await waitForWork(writing.catch(() => {}), signal);
      return readSource(id, signal);
    });
    if (result?.changes.length || result?.untrackedNativeEdit) onChanged(id);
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
    if (writes.has(id) || builds.get(id)?.pending) throw new ToolInputError({ message: 'Wait for the current app work to finish.' });
    const working = Promise.resolve().then(async () => {
      // A purged item is already inactive. Keep its Trash record if preview cleanup fails.
      if (permanent) await expo.removeApp(id, true);
      const result = await action();
      watched.get(id)?.stop();
      watched.delete(id);
      builds.delete(id);
      lastBuilds.delete(id);
      try {
        // After the move, no new phone session can prepare source for this project.
        if (!permanent) await expo.removeApp(id, false);
      } finally { onChanged(id); }
      return result;
    });
    writes.set(id, working);
    try { return await working; }
    finally { writes.delete(id); }
  }

  return { list, summary, create, withAppRemoval, rename, readWorkspace, readSource, readShippingSource, readPreview, update, root, addPackage,
    beginTurn: (id: string, snapshot: WorkspaceSource, cwd: string) => turns.begin(id, snapshot, cwd, () =>
      sourcePaths(sourceReader(cwd), snapshot.platform), path =>
      sourcePolicy({ relativePath: path, platform: snapshot.platform })
        ? path === 'package-lock.json' ? maxLockBytes : maxSourceBytes
        : undefined),
    finishTurn, undoTurn, async listTurns(id: string) { await summary(id); return turns.list(id); },
    lastBuild: (id: string) => lastBuilds.get(id) ?? null, async close() {
    lifecycle.abort();
    for (const entry of watched.values()) entry.stop();
    watched.clear();
    await Promise.allSettled([...captures, ...writes.values(), ...[...builds.values()].flatMap((entry) => entry.pending ? [entry.pending.view] : [])]);
    await expo.close();
  }, watchSource };
}
