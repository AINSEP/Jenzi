import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createGuardedFileReader, createNodeGuardedReaderFilesystem, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { openFileTreeProject, type FileChange, type FileTreeProject, type ProjectFilesystemPort, type RevisionToken } from '@jini-ai/vibecoding/node';
import type { AppSummary, Files, WorkspaceSnapshot } from '../src/shared/contracts.ts';
import { renderPreview } from './preview.ts';
import { appFiles } from './starter.ts';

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
export function createProjects(dataDir: string) {
  function location(id: string) {
    if (!idPattern.test(id)) throw new Error('Invalid app ID.');
    return join(dataDir, id);
  }

  async function list(): Promise<AppSummary[]> {
    await mkdir(dataDir, { recursive: true });
    const entries = await readdir(dataDir, { withFileTypes: true });
    const apps: AppSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !idPattern.test(entry.name)) continue;
      try {
        apps.push(JSON.parse(await readFile(join(location(entry.name), 'app.json'), 'utf8')) as AppSummary);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
    }
    return apps.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async function create(name: string): Promise<AppSummary> {
    const app = { id: randomUUID(), name, createdAt: new Date().toISOString() };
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
      policy: { allows: ({ relativePath }) => Object.hasOwn(appFiles, relativePath) || isSourcePath(relativePath) },
    }, { limits: { maxFileBytes: maxSourceBytes, maxFiles: maxProjectFiles }, historyLimit: 10 });
    try { return await use(project); } finally { await project.close(); }
  }

  function read(id: string, { requireBuild = false } = {}): Promise<WorkspaceSnapshot> {
    return withProject(id, async (project) => {
      const revision = await project.getRevision();
      const files = await readFiles(project);
      try {
        return { revision, files, preview: await renderPreview(files), changes: [] };
      } catch (error) {
        if (requireBuild) throw error;
        return { revision, files, preview: null, changes: [], previewError: (error as Error).message };
      }
    });
  }

  function update(id: string, expectedRevision: RevisionToken, patch: Files, signal: AbortSignal): Promise<WorkspaceSnapshot> {
    return withProject(id, async (project) => {
      signal.throwIfAborted();
      const previous = await readFiles(project);
      const updates = Object.keys(previous).length ? patch : { ...appFiles, ...patch };
      const files = { ...previous, ...updates };
      if (Object.keys(files).length > maxProjectFiles) throw new Error(`A project can contain up to ${maxProjectFiles} files.`);
      const changes = Object.entries(updates).filter(([path, after]) => previous[path] !== after)
        .map(([path, after]) => ({ path, before: previous[path] ?? null, after }));
      const operations: FileChange[] = changes.map(({ path, before, after }) => before === null
        ? { op: 'create', relativePath: path, content: after }
        : { op: 'replace', id: path, content: after });
      const preview = await renderPreview(files);
      const result = await project.applyTurn({ expectedRevision, changes: operations }, { signal });
      if (result.status === 'rejected') throw new Error(result.diagnostics.map(({ message }) => message).join('\n'));
      return { files, preview, changes, revision: result.revision };
    });
  }

  return { list, create, read, update, root };
}
