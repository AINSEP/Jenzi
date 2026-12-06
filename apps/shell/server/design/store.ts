import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolInputError } from '@jini-ai/core';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { appIdPattern } from '../../src/shared/contracts.ts';
import type { DesignBoard, Screen } from '../../src/shared/design.ts';

export function invalid(message: string): never { throw new ToolInputError({ message }); }
export function designId(value: unknown, label: string) {
  if (typeof value !== 'string' || !appIdPattern.test(value)) invalid('Invalid ' + label + ' ID.');
  return value;
}
export type ScreenChange = { screenId: string; before: Screen | null; after: Screen | null; interleaved?: true };
type BoardTurn = { turnId: string; at: string; changes: ScreenChange[]; undone?: boolean };
type StoredBoard = Omit<DesignBoard, 'turns'> & { removed: Screen[]; turns?: BoardTurn[] };
const boardSummary = ({ id, title, revision }: StoredBoard) => ({ id, title, revision });
export const publicBoard = ({ removed: _removed, turns, ...board }: StoredBoard): DesignBoard => ({
  ...board, assets: board.assets ?? [],
  turns: (turns ?? []).map(({ changes, ...turn }) => ({ ...turn, changed: changes.length })),
});

const checkout = fileURLToPath(new URL('../../../../', import.meta.url));
const storageError = 'Design storage must be inside the app’s Design folder and outside the checkout.';

function contains(parent: string, path: string) {
  const rel = relative(parent, path);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

async function missing<T>(op: Promise<T>) {
  return op.catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
}

async function child(dir: string, name: string) {
  if (!name || name === '.' || name === '..' || basename(name) !== name) invalid(storageError);
  const path = join(dir, name);
  // lstat does not follow a link, even when its target is missing. Apply this
  // to every component below the real profile root, including file leaves.
  if ((await missing(lstat(path)))?.isSymbolicLink()) invalid(storageError);
  return path;
}

export function createBoardStore(dataDir: string) {
  async function resolvePath(id: string, ...parts: string[]) {
    const appId = designId(id, 'app');
    const [profile, repo] = await Promise.all([missing(realpath(dataDir)), realpath(checkout)]);
    if (!profile) invalid('App not found.');
    if (contains(repo, profile)) invalid(storageError);
    const app = await child(profile, appId);
    if (contains(repo, app)) invalid(storageError);
    if (!await missing(readFile(await child(app, 'app.json')))) invalid('App not found.');
    let path = await child(await child(app, 'design'), 'boards');
    for (const name of parts) path = await child(path, name);
    if (contains(repo, path)) invalid(storageError);
    return path;
  }
  function fileName(boardId: unknown) {
    return designId(boardId, 'board') + '.json';
  }
  async function readPath(filePath: string): Promise<StoredBoard> {
    const json = await readFile(filePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') invalid('Design board not found.');
      throw error;
    });
    return JSON.parse(json);
  }
  async function readAll(id: string) {
    const dir = await resolvePath(id);
    const files = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const boards = await Promise.all(files.filter(file => file.endsWith('.json') && appIdPattern.test(file.slice(0, -5)))
      .map(async file => readPath(await child(dir, file))));
    return boards.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  }
  return {
    readAll,
    async list(id: string) { return (await readAll(id)).map(boardSummary); },
    async create(id: string, title: string, { screens = [], sketch = [] }: Partial<Pick<StoredBoard, 'screens' | 'sketch'>> = {}) {
      const board: StoredBoard = { id: randomUUID(), title, revision: 1, screens, sketch, removed: [], assets: [] };
      const dir = await resolvePath(id);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeJsonFileAtomicAsync({ filePath: await child(dir, fileName(board.id)), data: board });
      return publicBoard(board);
    },
    resolvePath,
    async read(id: string, boardId: unknown) { return readPath(await resolvePath(id, fileName(boardId))); },
    async change<T>(id: string, boardId: unknown, signal: AbortSignal, change: (board: StoredBoard) => T | Promise<T>, expected?: (board: StoredBoard) => boolean) {
      const file = fileName(boardId);
      const dir = await resolvePath(id);
      const lockPath = await child(dir, file + '.lock');
      return withFileLock({ lockPath, async run() {
        signal.throwIfAborted();
        const filePath = await resolvePath(id, file);
        const board = await readPath(filePath);
        if (expected && !expected(board)) return;
        const result = await change(board);
        board.revision++;
        signal.throwIfAborted();
        await writeJsonFileAtomicAsync({ filePath, data: board });
        return result;
      } });
    },
  };
}
