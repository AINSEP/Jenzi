import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { withFileLock, writeFileAtomicAsync } from '@jini-ai/platform/fs';
import { changedFiles, type Files, type WorkspaceSnapshot, type WorkspaceSource, type WorkspaceTurn } from '../src/shared/contracts.ts';
import { reverseChanges, type ReversibleChange } from '../src/shared/reverse-changes.ts';

type Change = ReversibleChange & { interleaved?: true };
type NativeToolEvent =
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; isError?: boolean };
type ActiveTurn = {
  turnId: string; at: string; last: Files; generation: number;
  own: Map<string, ReversibleChange>; foreign: Set<string>;
  nativeWrites: Map<string, string>; untrackedNativeEdit?: true;
};

const sourceDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const untrackedMessage = "Can't undo: edited outside Jenzi's tracking";

function fileAtReceipt(cwd: string, path: string, limit: number): string | undefined {
  const target = join(cwd, path);
  try {
    // Do not read symlink aliases or unbounded files. Capture synchronously in the
    // receipt callback, before other events or the turn-end scan can run.
    if (realpathSync(target) !== target) return;
    const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = fstatSync(fd);
      if (!before.isFile() || before.size > limit) return;
      const bytes = Buffer.alloc(before.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const count = readSync(fd, bytes, length, bytes.length - length, null);
        if (!count) break;
        length += count;
      }
      const after = fstatSync(fd);
      if (length !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) return;
      return sourceDecoder.decode(bytes.subarray(0, length));
    } finally { closeSync(fd); }
  } catch { return undefined; }
}

function reportedEdit({ name, input }: Extract<NativeToolEvent, { type: 'tool_use' }>) {
  if (!['apply_patch', 'Write', 'Edit', 'MultiEdit'].includes(name)) return;
  const fields = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  return {
    paths: name === 'apply_patch' ? (Array.isArray(fields.paths) ? fields.paths : []) : [fields.file_path],
    expected: name === 'Write' && typeof fields.content === 'string' ? fields.content : undefined,
  };
}

export function createTurnChanges(location: (id: string) => string) {
  const active = new Map<string, Set<ActiveTurn>>();
  const path = (id: string) => join(location(id), 'turns.jsonl');
  async function list(id: string): Promise<WorkspaceTurn[]> {
    const contents = await readFile(path(id), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    return contents.split('\n').filter(Boolean).map(line => JSON.parse(line));
  }
  const locked = <T>(id: string, run: () => Promise<T>) => withFileLock({ lockPath: path(id) + '.lock', run });
  const persist = (id: string, turns: WorkspaceTurn[]) =>
    writeFileAtomicAsync({ filePath: path(id), content: turns.slice(0, 10).map(turn => JSON.stringify(turn) + '\n').join('') });

  function begin(id: string, source: WorkspaceSource, cwd: string, sourceLimit: (path: string) => number | undefined) {
    const turn: ActiveTurn = { turnId: randomUUID(), at: new Date().toISOString(), last: source.files,
      generation: source.revision.generation, own: new Map(), foreign: new Set(), nativeWrites: new Map() };
    let group = active.get(id);
    if (!group) active.set(id, group = new Set());
    group.add(turn);
    const pending = new Map<string, NonNullable<ReturnType<typeof reportedEdit>>>();
    return { turnId: turn.turnId, observeNativeTool(event: NativeToolEvent) {
      if (event.type === 'tool_use') {
        const edit = reportedEdit(event);
        if (edit) pending.set(event.id, edit);
        return;
      }
      const edit = pending.get(event.toolUseId);
      pending.delete(event.toolUseId);
      if (!edit || event.isError !== false) return;
      if (!edit.paths.length) turn.untrackedNativeEdit = true;
      for (const rawPath of edit.paths) {
        const path = typeof rawPath === 'string' && rawPath ? relative(cwd, resolve(cwd, rawPath)) : '';
        const key = path.split(sep).join('/');
        const limit = path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep) ? sourceLimit(key) : undefined;
        const content = limit ? fileAtReceipt(cwd, path, limit) : undefined;
        // Claude Write gives us stronger evidence than a path. Keep checking its
        // declared bytes so an owner save before the result cannot become AI-owned.
        if (content === undefined || (edit.expected !== undefined && edit.expected !== content)) {
          turn.nativeWrites.delete(key);
          turn.untrackedNativeEdit = true;
        } else {
          turn.nativeWrites.set(key, content);
        }
      }
    } };
  }

  function observe(turn: ActiveTurn, change: ReversibleChange, own: boolean) {
    if (!own) {
      turn.foreign.add(change.path);
      return;
    }
    const first = turn.own.get(change.path);
    turn.own.set(change.path, { ...change, before: first ? first.before : change.before });
  }

  function reconcileDisk(turn: ActiveTurn, files: Files, canAttribute: boolean) {
    // Verify the latest receipt against the disk at this transaction boundary.
    // A receipt must never be reused to claim bytes from a later owner save.
    if (!canAttribute && turn.nativeWrites.size) turn.untrackedNativeEdit = true;
    for (const change of changedFiles(turn.last, files)) {
      const reported = turn.nativeWrites.get(change.path);
      observe(turn, change, canAttribute && reported !== undefined && reported === change.after);
    }
    for (const [path, after] of turn.nativeWrites) {
      const before = Object.hasOwn(turn.last, path) ? turn.last[path] : null;
      const current = Object.hasOwn(files, path) ? files[path] : null;
      if (canAttribute && current !== after) {
        // Keep the known AI intent, never the foreign bytes, and block every
        // inverse if the reported write and the observed disk state disagree.
        observe(turn, { path, before, after }, true);
        turn.foreign.add(path);
      }
    }
    turn.nativeWrites.clear();
  }

  function committed(id: string, before: Files, result: WorkspaceSource, actor?: string) {
    const group = active.get(id);
    if (!group) return;
    for (const turn of group) {
      // Reconcile native edits up to the transaction boundary, then attribute the
      // saved batch only to its author. Other turns and the owner are foreign.
      reconcileDisk(turn, before, group.size === 1);
      for (const change of result.changes) observe(turn, change, turn.turnId === actor);
      turn.last = result.files;
      turn.generation = result.revision.generation;
    }
  }

  async function finish(id: string, turnId: string, read: () => Promise<WorkspaceSource>) {
    const group = active.get(id);
    const turn = [...(group ?? [])].find(item => item.turnId === turnId);
    if (!group || !turn) return;
    let source: WorkspaceSource;
    let changes: Change[];
    try {
      source = await read();
      for (const running of group) {
        if (source.revision.generation < running.generation) continue;
        reconcileDisk(running, source.files, group.size === 1);
        running.last = source.files;
        running.generation = source.revision.generation;
      }
      changes = [...turn.own.values()].sort((a, b) => a.path.localeCompare(b.path)).flatMap(change =>
        turn.foreign.has(change.path) ? [{ ...change, interleaved: true as const }] :
          change.before === change.after ? [] : [change]);
    } catch (error) {
      if (turn.untrackedNativeEdit || turn.nativeWrites.size) {
        await locked(id, async () => persist(id, [{ turnId, at: turn.at, changes: [], untrackedNativeEdit: true }, ...await list(id)]));
      }
      throw error;
    } finally {
      group.delete(turn);
      if (!group.size) active.delete(id);
    }
    const untracked = turn.untrackedNativeEdit ? { untrackedNativeEdit: true as const } : {};
    if (changes.length || turn.untrackedNativeEdit) {
      await locked(id, async () => persist(id, [{ turnId, at: turn.at, changes, ...untracked }, ...await list(id)]));
    }
    return { ...source, changes, ...untracked };
  }

  async function undo(id: string, turnId: string, signal: AbortSignal, read: () => Promise<WorkspaceSource>,
    apply: (source: WorkspaceSource, patch: Files) => Promise<WorkspaceSnapshot>) {
    return locked(id, async () => {
      signal.throwIfAborted();
      const turns = await list(id);
      const record = turns.find(turn => turn.turnId === turnId && !turn.undone);
      if (!record) throw new ToolInputError({ message: 'This AI turn is not available to undo.' });
      if (record.untrackedNativeEdit) throw new ToolInputError({ message: untrackedMessage });
      const source = await read();
      const inverse = reverseChanges(record.changes, source.files);
      const conflicts = [...new Set([...inverse.conflicts, ...record.changes.filter(change => change.interleaved).map(change => change.path)])].sort();
      if (conflicts.length) return { conflicts, needsDelete: [] };
      const workspace = Object.keys(inverse.patch).length ? await apply(source, inverse.patch) : undefined;
      record.undone = true;
      await persist(id, turns);
      return { conflicts, needsDelete: inverse.needsDelete, workspace };
    });
  }
  return { list, begin, committed, finish, undo };
}
