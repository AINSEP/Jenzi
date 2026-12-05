import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { createGuardedFileReader, createNodeGuardedReaderFilesystem, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { openFileTreeProject, type FileChange, type FileTreeProject, type ProjectFilesystemPort, type RevisionToken } from '@jini-ai/vibecoding/node';
import { appIdPattern, type AppPlatform, type AppSummary, type Files, type PreviewView, type WorkspaceSnapshot, type WorkspaceSource } from '../src/shared/contracts.ts';
import { createExpoPreview } from './expo-preview.ts';
import { renderPreview } from './preview.ts';
import { appFiles, expoAppFiles } from './starter.ts';

export const maxSourceBytes = 64_000;
export const maxProjectFiles = 48;
export function isSourcePath(path: string) {
  return path.length <= 150 && /^src\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:jsx?|tsx?|css|json)$/.test(path);
}
const filesystem: ProjectFilesystemPort = {
  createReader: (input, options) => createGuardedFileReader({ ...input, filesystem: createNodeGuardedReaderFilesystem({}) }, options),
  withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync,
};
const sourcePolicy = ({ relativePath }: { relativePath: string }) => Object.hasOwn(appFiles, relativePath)
  || Object.hasOwn(expoAppFiles, relativePath) || isSourcePath(relativePath);
const ignoredSourceDirs = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage',
  '.next', '.nuxt', '.angular', '.vite', '.cache', '.turbo']);

async function readFiles(project: FileTreeProject): Promise<Files> {
  const parts = await project.target.listParts();
  return Object.fromEntries(await Promise.all(parts.map(async ({ id }) => [id, await project.target.readPart({ id })])));
}

/** Compose Jini's project API with local app metadata and its in-memory preview compiler. */
export function createProjects(dataDir: string, expo: ReturnType<typeof createExpoPreview>) {
  const builds = new Map<string, { revisionId?: string; lastGood: PreviewView['artifact']; result?: PreviewView;
    pending?: { view: Promise<PreviewView>; forced: boolean } }>();
  const writes = new Map<string, Promise<WorkspaceSnapshot>>();
  const committing = new Map<string, Pick<WorkspaceSource, 'files' | 'platform'>>();
  const lifecycle = new AbortController();

  function location(id: string) {
    if (!appIdPattern.test(id)) throw new Error('Invalid app ID.');
    return join(dataDir, id);
  }

  async function summary(id: string): Promise<AppSummary> {
    const app = JSON.parse(await readFile(join(location(id), 'app.json'), 'utf8')) as AppSummary;
    const expoManifest = await lstat(join(location(id), 'files', 'app.json')).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    return { ...app, platform: expoManifest?.isFile() ? 'expo' : app.platform ?? 'react' };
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
    await writeFile(join(directory, 'app.json'), JSON.stringify(app), { flag: 'wx' });
    return app;
  }

  async function root(id: string) {
    const directory = location(id);
    await readFile(join(directory, 'app.json'), 'utf8');
    const filesDir = join(directory, 'files');
    await mkdir(filesDir, { recursive: true });
    return filesDir;
  }

  async function withProject<T>(id: string, use: (project: FileTreeProject) => Promise<T>): Promise<T> {
    const project = await openFileTreeProject({ filesystem, root: await root(id), stateDir: join(location(id), 'history'),
      policy: { allows: sourcePolicy },
    }, { limits: { maxFileBytes: maxSourceBytes, maxFiles: maxProjectFiles }, historyLimit: 10 });
    try { return await use(project); } finally { await project.close(); }
  }

  /** Read only the source tree, without opening Jini's write-capable revision journal. */
  async function readWorkspace(id: string, signal: AbortSignal) {
    const filesDir = join(location(id), 'files');
    const { platform } = await summary(id);
    const directory = await lstat(filesDir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    signal.throwIfAborted();
    const before = committing.get(id);
    if (before) return before;
    // Read synchronously so an in-process commit cannot begin between listing and reading.
    if (!directory) return { files: {} as Files, platform };
    if (!directory.isDirectory()) throw new ToolInputError({ message: 'Invalid workspace source directory.' });
    const reader = filesystem.createReader({ rootPath: filesDir,
      denyRules: { segments: ignoredSourceDirs, filenamePatterns: [/^\./] },
      limits: { maxFileBytes: maxSourceBytes, binarySniffBytes: 1024, maxListedFiles: maxProjectFiles + 1,
        maxWalkDepth: 32, maxWalkEntries: maxProjectFiles * 33 },
    }, { excludedListingDirs: ignoredSourceDirs });
    const listing = reader.list({});
    const paths = listing.files.filter((relativePath) => sourcePolicy({ relativePath }));
    if (listing.truncated || paths.length > maxProjectFiles) {
      throw new ToolInputError({ message: 'The workspace exceeds its source tree limits.' });
    }
    const files = Object.fromEntries(paths.map((relativePath) => [relativePath, reader.read({ relativePath }).content]));
    return { files, platform: Object.hasOwn(files, 'app.json') ? 'expo' as const : platform };
  }

  async function preview(id: string, platform: AppPlatform, files: Files, signal: AbortSignal) {
    if (platform === 'react') return { preview: await renderPreview(files) };
    if (!Object.keys(files).length) return { preview: null };
    return { preview: null, expoPreviewUrl: await expo.render(id, files, signal) };
  }

  function readSource(id: string): Promise<WorkspaceSource> {
    return withProject(id, async (project) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const revision = await project.getRevision();
        const files = await readFiles(project);
        const { platform } = await summary(id);
        if ((await project.getRevision()).revisionId === revision.revisionId) {
          return { revision, files, platform, changes: [] };
        }
      }
      throw new Error('The app changed while reading files. Try again.');
    });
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

  function rememberBuild(id: string, revisionId: string, output: { preview: string | null; expoPreviewUrl?: string }) {
    const entry = buildEntry(id);
    const key = randomUUID();
    entry.lastGood = output.expoPreviewUrl ? { key, expoUrl: output.expoPreviewUrl }
      : output.preview ? { key, html: output.preview } : null;
    entry.revisionId = revisionId;
    return (entry.result = { artifact: entry.lastGood });
  }

  /** Both windows share one in-flight build per app. A failed revision never replaces the artifact. */
  async function readPreview(id: string, { force = false } = {}): Promise<PreviewView> {
    const entry = buildEntry(id);
    if (entry.pending) {
      if (!force || entry.pending.forced) return entry.pending.view;
      await entry.pending.view;
      return readPreview(id, { force });
    }
    const writing = writes.get(id);
    if (writing) {
      await writing.catch(() => {});
      return readPreview(id, { force });
    }
    const view = (async () => {
      const { files, platform, revision } = await readSource(id);
      if (entry.lastGood && 'expoUrl' in entry.lastGood && !await expo.hasExport(entry.lastGood.expoUrl)) {
        entry.lastGood = null;
        entry.result = undefined;
      }
      if (!force && entry.revisionId === revision.revisionId && entry.result) return entry.result;
      try {
        return rememberBuild(id, revision.revisionId, await preview(id, platform, files, lifecycle.signal));
      } catch (error) {
        entry.revisionId = revision.revisionId;
        return (entry.result = { artifact: entry.lastGood, error: (error as Error).message });
      }
    })();
    entry.pending = { view, forced: force };
    try { return await view; }
    finally { entry.pending = undefined; }
  }

  async function update({ id, expectedRevision, patch, requestedPlatform, signal, editorSave }: {
    id: string; expectedRevision: RevisionToken; patch: Files; requestedPlatform?: AppPlatform; signal: AbortSignal; editorSave?: boolean;
  }): Promise<WorkspaceSnapshot> {
    if (writes.has(id)) throw new ToolInputError({ message: 'Wait for the current save to finish before writing again.' });
    const building = builds.get(id)?.pending?.view;
    const writing = (async () => {
      // Reserve the write before waiting so no new build starts on this app's old revision.
      await building?.catch(() => {});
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
        if (requestedPlatform && requestedPlatform !== current.platform && (hasFiles || current.platform === 'expo')) {
          throw new ToolInputError({ message: `This project already targets ${current.platform}. Omit platform or keep its current value.` });
        }
        const platform = requestedPlatform ?? current.platform;
        const updates = hasFiles ? patch : { ...(platform === 'expo' ? expoAppFiles : appFiles), ...patch };
        const files = { ...previous, ...updates };
        if (Object.keys(files).length > maxProjectFiles) throw new ToolInputError({ message: `A project can contain up to ${maxProjectFiles} files.` });
        if (platform === 'expo' && (!Object.hasOwn(files, 'src/App.tsx') || !Object.hasOwn(files, 'src/hooks.ts'))) {
          throw new ToolInputError({ message: 'An Expo app needs src/App.tsx and src/hooks.ts.' });
        }
        const changes = Object.entries(updates).filter(([path, after]) => previous[path] !== after)
          .map(([path, after]) => ({ path, before: previous[path] ?? null, after }));
        const operations: FileChange[] = changes.map(({ path, before, after }) => before === null
          ? { op: 'create', relativePath: path, content: after }
          : { op: 'replace', id: path, content: after });
        // Agent batches remain build-gated. The editor saves first so a broken draft remains editable.
        const projectPreview = editorSave ? { preview: null } : await preview(id, platform, files, signal);
        committing.set(id, { files: previous, platform: current.platform });
        const result = await project.applyTurn({ expectedRevision, changes: operations }, { signal }).finally(() => committing.delete(id));
        if (result.status === 'rejected') throw new Error(result.diagnostics.map(({ message }) => message).join('\n'));
        if (!editorSave) rememberBuild(id, result.revision.revisionId, projectPreview);
        return { files, platform, ...projectPreview, changes, revision: result.revision };
      });
    })();
    writes.set(id, writing);
    try { return await writing; }
    finally { writes.delete(id); }
  }

  return { list, summary, create, readWorkspace, readSource, readPreview, update, root, close: () => {
    lifecycle.abort();
    return expo.close();
  } };
}
