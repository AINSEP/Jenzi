import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { pathContains } from '@jini-ai/core/primitives';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import type { DesignBoard, Screen } from '../contract.ts';

export function invalid(message: string): never { throw new ToolInputError({ message }); }
export type ScreenChange = { screenId: string; before: Screen | null; after: Screen | null; interleaved?: true };
type BoardTurn = { turnId: string; at: string; changes: ScreenChange[]; undone?: boolean };
// The persisted tombstone shape consumed by Design; the host provides its factory.
type TrashActor = 'owner' | 'agent';
type TrashRecord = {
  id: string; entityId: string; entityType: 'Design board' | 'Screen'; title: string; trashedAt: string; by: TrashActor;
};
export type DesignTrashFactory = (type: TrashRecord['entityType'], id: string, title: string, by: TrashActor) => TrashRecord;
type StoredBoard = Omit<DesignBoard, 'turns'> & { removed: Screen[]; turns?: BoardTurn[]; updatedAt: string; trashed?: TrashRecord; removedTrash?: Record<string, TrashRecord> };
const boardSummary = ({ id, title, revision, updatedAt, screens }: StoredBoard) => ({ id, title, revision, updatedAt, screenCount: screens.length });
export const publicBoard = ({ removed: _removed, updatedAt: _updatedAt, trashed: _trashed, removedTrash: _removedTrash, turns, ...board }: StoredBoard): DesignBoard => ({
  ...board, assets: board.assets ?? [],
  turns: (turns ?? []).map(({ changes, ...turn }) => ({ ...turn, changed: changes.length })),
});

const storageError = 'Design storage must be inside the app’s Design folder and outside the checkout.';

const pathOptions = { separator: sep, caseSensitive: process.platform !== 'win32' };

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

export type DesignStorePorts = {
  checkout: string;
  isId: (value: string) => boolean;
  trashRecord: DesignTrashFactory;
};

export function createBoardStore(dataDir: string, { checkout, isId, trashRecord }: DesignStorePorts) {
  function designId(value: unknown, label: string) {
    if (typeof value !== 'string' || !isId(value)) invalid('Invalid ' + label + ' ID.');
    return value;
  }
  async function resolveDesignPath(id: string, ...parts: string[]) {
    const appId = designId(id, 'app');
    const [profile, repo] = await Promise.all([missing(realpath(dataDir)), realpath(checkout)]);
    if (!profile) invalid('App not found.');
    if (pathContains({ root: repo, target: profile }, pathOptions)) invalid(storageError);
    const app = await child(profile, appId);
    if (pathContains({ root: repo, target: app }, pathOptions)) invalid(storageError);
    if (!await missing(readFile(await child(app, 'app.json')))) invalid('App not found.');
    let path = await child(app, 'design');
    for (const name of parts) path = await child(path, name);
    if (pathContains({ root: repo, target: path }, pathOptions)) invalid(storageError);
    return path;
  }
  const resolvePath = (id: string, ...parts: string[]) => resolveDesignPath(id, 'boards', ...parts);
  function fileName(boardId: unknown) {
    return designId(boardId, 'board') + '.json';
  }
  async function readPath(filePath: string, keepMissingCode = false): Promise<StoredBoard> {
    const file = keepMissingCode ? await open(filePath, 'r') : await missing(open(filePath, 'r'));
    if (!file) invalid('Design board not found.');
    try {
      const board: StoredBoard = JSON.parse(await file.readFile('utf8'));
      // Boards created before timestamps were stored use their last file update.
      board.updatedAt ??= (await file.stat()).mtime.toISOString();
      return board;
    } finally { await file.close(); }
  }
  async function readAll(id: string, includeTrash = false) {
    const dir = await resolvePath(id);
    const files = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const boards = await Promise.all(files.filter(file => file.endsWith('.json') && isId(file.slice(0, -5)))
      .map(async file => missing(readPath(await child(dir, file), true))));
    return boards.filter((board): board is StoredBoard => !!board && (includeTrash || !board.trashed)).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  }
  async function read(id: string, boardId: unknown) {
    const board = await readPath(await resolvePath(id, fileName(boardId)));
    if (board.trashed) invalid('Design board not found.');
    return board;
  }
  async function withBoardLock<T>(id: string, boardId: unknown, signal: AbortSignal,
    run: (board: StoredBoard, filePath: string) => Promise<T>) {
    const file = fileName(boardId);
    const dir = await resolvePath(id);
    const lockPath = await child(dir, file + '.lock');
    return withFileLock({ lockPath, async run() {
      signal.throwIfAborted();
      const filePath = await resolvePath(id, file);
      return run(await readPath(filePath), filePath);
    } });
  }
  async function commit(board: StoredBoard, filePath: string, signal: AbortSignal, preserveUpdatedAt = false) {
    board.revision++;
    if (!preserveUpdatedAt) board.updatedAt = new Date().toISOString();
    signal.throwIfAborted();
    await writeJsonFileAtomicAsync({ filePath, data: board });
  }
  function screenTrash(board: StoredBoard, screen: Screen): TrashRecord {
    return board.removedTrash?.[screen.id] ?? {
      id: screen.id, entityId: screen.id, entityType: 'Screen', title: screen.title, trashedAt: board.updatedAt, by: 'owner',
    };
  }
  /** Resolves a path inside the app's own source files. Refuses `..`, absolute paths and symbolic links. */
  async function resolveAppFile(id: string, path: unknown) {
    if (typeof path !== 'string' || !path || path.length > 300 || path.startsWith('/') || path.includes('\\') || path.includes('\0')) invalid('Use a path inside this app, such as core/assets/photo.png.');
    const appId = designId(id, 'app');
    const profile = await missing(realpath(dataDir));
    if (!profile) invalid('App not found.');
    let file = await child(await child(profile, appId), 'files');
    for (const part of path.split('/')) file = await child(file, part);
    return file;
  }
  return {
    designId, readAll, resolveAppFile,
    async list(id: string) { return (await readAll(id)).map(boardSummary); },
    async readView(id: string) {
      const file = await resolveDesignPath(id, 'view.json');
      const raw = await missing(readFile(file, 'utf8'));
      const lastBoardId: unknown = raw === undefined ? null : JSON.parse(raw)?.lastBoardId;
      return { lastBoardId: typeof lastBoardId === 'string' && isId(lastBoardId) ? lastBoardId : null };
    },
    async openView(id: string, boardId: unknown, signal: AbortSignal) {
      const board = await read(id, boardId);
      const dir = await resolveDesignPath(id);
      const lockPath = await child(dir, 'view.json.lock');
      await withFileLock({ lockPath, async run() {
        const filePath = await child(dir, 'view.json');
        signal.throwIfAborted();
        await writeJsonFileAtomicAsync({ filePath, data: { lastBoardId: board.id } });
      } });
      return publicBoard(board);
    },
    async create(id: string, title: string, { screens = [], sketch = [] }: Partial<Pick<StoredBoard, 'screens' | 'sketch'>> = {}) {
      const board: StoredBoard = { id: randomUUID(), title, revision: 1, updatedAt: new Date().toISOString(), screens, sketch, removed: [], assets: [] };
      const dir = await resolvePath(id);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeJsonFileAtomicAsync({ filePath: await child(dir, fileName(board.id)), data: board });
      return publicBoard(board);
    },
    resolvePath,
    read,
    async change<T>(id: string, boardId: unknown, signal: AbortSignal, change: (board: StoredBoard) => T | Promise<T>,
      { expected, preserveUpdatedAt }: { expected?: (board: StoredBoard) => boolean; preserveUpdatedAt?: boolean } = {}) {
      return withBoardLock(id, boardId, signal, async (board, filePath) => {
        if (board.trashed) invalid('Design board not found.');
        if (expected && !expected(board)) return;
        const result = await change(board);
        await commit(board, filePath, signal, preserveUpdatedAt);
        return result;
      });
    },
    trashBoard(id: string, boardId: unknown, by: TrashActor, signal: AbortSignal) {
      return withBoardLock(id, boardId, signal, async (board, filePath) => {
        if (board.trashed) invalid('Design board is already in Trash.');
        board.trashed = trashRecord('Design board', board.id, board.title, by);
        await commit(board, filePath, signal);
        return {};
      });
    },
    async listTrash(id: string): Promise<{ row: TrashRecord; boardId: string; subtitle?: string }[]> {
      return (await readAll(id, true)).flatMap(board => board.trashed ? [{ row: board.trashed, boardId: board.id }]
        : board.removed.filter(screen => !board.screens.some(live => live.id === screen.id))
          .map(screen => ({ row: screenTrash(board, screen), boardId: board.id, subtitle: board.title })));
    },
    settleTrash(id: string, boardId: string, row: TrashRecord, purge: boolean, signal: AbortSignal) {
      return withBoardLock(id, boardId, signal, async (board, filePath) => {
        if (row.entityType === 'Design board') {
          if (board.trashed?.id !== row.id) return false;
          if (purge) {
            const assetDir = await resolvePath(id, board.id + '.assets');
            signal.throwIfAborted();
            await rm(assetDir, { recursive: true, force: true });
            await rm(filePath);
          } else {
            delete board.trashed;
            await commit(board, filePath, signal);
          }
          return true;
        }
        if (board.trashed || board.screens.some(screen => screen.id === row.entityId)) return false;
        const screen = board.removed.find(screen => screen.id === row.entityId);
        if (!screen || screenTrash(board, screen).id !== row.id) return false;
        if (!purge && board.screens.length >= 50) invalid('This board is full. Move another screen to a different board or to Trash first.');
        board.removed = board.removed.filter(item => item.id !== screen.id);
        if (board.removedTrash) delete board.removedTrash[screen.id];
        if (purge) {
          board.turns = board.turns?.map(turn => ({ ...turn, changes: turn.changes.filter(change => change.screenId !== screen.id) }))
            .filter(turn => turn.changes.length);
        } else board.screens.push({ ...screen, revision: screen.revision + 1 });
        await commit(board, filePath, signal);
        return true;
      });
    },
  };
}
