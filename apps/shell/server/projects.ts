import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { createGuardedFileReader, createNodeGuardedReaderFilesystem, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { openFileTreeProject, type FileChange, type FileTreeProject, type ProjectFilesystemPort, type RevisionToken } from '@jini-ai/vibecoding/node';
import type { AppPlatform, AppSummary, Files, WorkspaceSnapshot } from '../src/shared/contracts.ts';
import { createExpoPreview } from './expo-preview.ts';
import { renderPreview } from './preview.ts';
import { appFiles, expoAppFiles } from './starter.ts';

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const maxSourceBytes = 64_000;
export const maxProjectFiles = 48;
export function isSourcePath(path: string) {
  return path.length <= 150 && /^src\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:jsx?|tsx?|css|json)$/.test(path);
}
const filesystem: ProjectFilesystemPort = {
  createReader: (input, options) => createGuardedFileReader({ ...input, filesystem: createNodeGuardedReaderFilesystem({}) }, options),
  withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync,
};

async function readFiles(project: FileTreeProject): Promise<Files> {
  const parts = await project.target.listParts();
  return Object.fromEntries(await Promise.all(parts.map(async ({ id }) => [id, await project.target.readPart({ id })])));
}

/** Compose Jini's project API with local app metadata and its in-memory preview compiler. */
export function createProjects(dataDir: string, expo: ReturnType<typeof createExpoPreview>) {
  function location(id: string) {
    if (!idPattern.test(id)) throw new Error('Invalid app ID.');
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
      if (!entry.isDirectory() || !idPattern.test(entry.name)) continue;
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
      policy: { allows: ({ relativePath }) => Object.hasOwn(appFiles, relativePath)
        || Object.hasOwn(expoAppFiles, relativePath) || isSourcePath(relativePath) },
    }, { limits: { maxFileBytes: maxSourceBytes, maxFiles: maxProjectFiles }, historyLimit: 10 });
    try { return await use(project); } finally { await project.close(); }
  }

  async function preview(id: string, platform: AppPlatform, files: Files, signal: AbortSignal) {
    if (platform === 'react') return { preview: await renderPreview(files) };
    if (!Object.keys(files).length) return { preview: null };
    return { preview: null, expoPreviewUrl: await expo.render(id, files, signal) };
  }

  function read(id: string, { requireBuild = false, signal = new AbortController().signal } = {}): Promise<WorkspaceSnapshot> {
    return withProject(id, async (project) => {
      const revision = await project.getRevision();
      const files = await readFiles(project);
      const { platform } = await summary(id);
      try {
        return { revision, files, platform, ...await preview(id, platform, files, signal), changes: [] };
      } catch (error) {
        if (requireBuild) throw error;
        return { revision, files, platform, preview: null, changes: [], previewError: (error as Error).message };
      }
    });
  }

  function update({ id, expectedRevision, patch, requestedPlatform, signal }: {
    id: string; expectedRevision: RevisionToken; patch: Files; requestedPlatform?: AppPlatform; signal: AbortSignal;
  }): Promise<WorkspaceSnapshot> {
    return withProject(id, async (project) => {
      signal.throwIfAborted();
      const previous = await readFiles(project);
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
      const projectPreview = await preview(id, platform, files, signal);
      const result = await project.applyTurn({ expectedRevision, changes: operations }, { signal });
      if (result.status === 'rejected') throw new Error(result.diagnostics.map(({ message }) => message).join('\n'));
      return { files, platform, ...projectPreview, changes, revision: result.revision };
    });
  }

  return { list, create, read, update, root };
}
