import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { pathContains } from '@jini-ai/core/primitives';
import { withFileLock, writeFileAtomicAsync } from '@jini-ai/platform/fs';
import { planTurnUndo } from '@jini-ai/vibecoding/core';
import { changedFiles, type Files, type WorkspaceSnapshot, type WorkspaceSource, type WorkspaceTurn, type WorkspaceUndo } from '../src/shared/contracts.ts';

type Change = WorkspaceTurn['changes'][number];
type Receipt = Pick<Change, 'after' | 'unverified'>;
type Pending = { kind: 'shell' } | { kind: 'edit'; name: string; fields: Record<string, unknown>; paths: unknown[] };
type NativeToolEvent =
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; isError?: boolean };
type ActiveTurn = {
  turnId: string; at: string; last: Files; generation: number;
  previewRepair?: true;
  initial: Files; observed: Files; recorded: Map<string, Change>; foreign: Set<string>;
  nativeWrites: Map<string, Receipt>; pendingShells: number; untrackedNativeEdit?: true;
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

function nativeOperation({ name, input }: Extract<NativeToolEvent, { type: 'tool_use' }>): Pending | undefined {
  if (name === 'Bash') return { kind: 'shell' };
  if (!['apply_patch', 'Write', 'Edit', 'MultiEdit'].includes(name)) return;
  const fields = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  return { kind: 'edit', name, fields,
    paths: name === 'apply_patch' ? (Array.isArray(fields.paths) ? fields.paths : []) : [fields.file_path],
  };
}

/** Replay Claude's declared edits exactly. Path-only Codex/agy receipts carry no such evidence. */
function declaredEdit(edit: Extract<Pending, { kind: 'edit' }>, before: string | undefined) {
  if (edit.name === 'Write') return typeof edit.fields.content === 'string' ? edit.fields.content : undefined;
  const edits = edit.name === 'MultiEdit' ? edit.fields.edits : edit.name === 'Edit' ? [edit.fields] : undefined;
  if (!Array.isArray(edits) || !edits.length || before === undefined) return;
  let text = before;
  for (const part of edits) {
    if (!part || typeof part !== 'object') return;
    const { old_string: old, new_string: next, replace_all: all } = part;
    if (typeof old !== 'string' || !old || typeof next !== 'string') return;
    const start = text.indexOf(old);
    if (start < 0) return;
    if (all === true) text = text.replaceAll(old, () => next);
    else {
      if (text.indexOf(old, start + 1) >= 0) return;
      text = text.slice(0, start) + next + text.slice(start + old.length);
    }
  }
  return text;
}

function noteReceipt(turn: ActiveTurn, path: string, after: string | null, unverified: boolean) {
  turn.nativeWrites.set(path, { after, ...(unverified || turn.nativeWrites.get(path)?.unverified ? { unverified: true } : {}) });
  if (after === null) delete turn.observed[path];
  else turn.observed[path] = after;
}

function noteUnverifiedChanges(turn: ActiveTurn, files: Files) {
  const changes = changedFiles(turn.observed, files);
  for (const { path, after } of changes) noteReceipt(turn, path, after, true);
  return changes.length;
}

export function createTurnChanges(location: (id: string) => string, maxTreeBytes: number) {
  const active = new Map<string, Set<ActiveTurn>>();
  const path = (id: string) => join(location(id), 'turns.jsonl');
  async function list(id: string): Promise<WorkspaceTurn[]> {
    const contents = await readFile(path(id), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    return contents.split('\n').filter(Boolean).map(line => {
      const turn = JSON.parse(line) as WorkspaceTurn;
      // Old journals did not persist provenance, so we cannot distinguish a typed
      // write from a path-only receipt in them.
      return turn.version === 2 ? turn : { ...turn, changes: turn.changes.map(change => ({ ...change, unverified: true as const })) };
    });
  }
  const locked = <T>(id: string, run: () => Promise<T>) => withFileLock({ lockPath: path(id) + '.lock', run });
  const persist = (id: string, turns: WorkspaceTurn[]) =>
    writeFileAtomicAsync({ filePath: path(id), content: turns.slice(0, 10).map(turn => JSON.stringify({ ...turn, version: 2 }) + '\n').join('') });

  function begin(id: string, source: WorkspaceSource, cwd: string, listSource: () => string[],
    sourceLimit: (path: string) => number | undefined, previewRepair?: true) {
    const turn: ActiveTurn = { turnId: randomUUID(), at: new Date().toISOString(), last: source.files,
      previewRepair,
      initial: source.files, observed: { ...source.files }, generation: source.revision.generation,
      recorded: new Map(), foreign: new Set(), nativeWrites: new Map(), pendingShells: 0 };
    let group = active.get(id);
    if (!group) active.set(id, group = new Set());
    group.add(turn);
    const pending = new Map<string, Pending>();
    function snapshotReceipt() {
      // A completion-only adapter may emit tool_use after the command ran.
      // Compare with the last source/receipt checkpoint, never claim authorship.
      const files: Files = {};
      let remaining = maxTreeBytes;
      try {
        for (const key of listSource()) {
          const limit = sourceLimit(key);
          const content = limit ? fileAtReceipt(cwd, key, Math.min(limit, remaining)) : undefined;
          if (content === undefined) throw new Error('Incomplete shell source snapshot');
          remaining -= Buffer.byteLength(content);
          files[key] = content;
        }
      } catch {
        turn.untrackedNativeEdit = true;
        return;
      }
      return noteUnverifiedChanges(turn, files);
    }
    return { turnId: turn.turnId, observeNativeTool(event: NativeToolEvent) {
      if (event.type === 'tool_use') {
        const operation = nativeOperation(event);
        if (operation && !pending.has(event.id)) {
          pending.set(event.id, operation);
          if (operation.kind === 'shell') turn.pendingShells++;
        }
        return;
      }
      const edit = pending.get(event.toolUseId);
      pending.delete(event.toolUseId);
      if (!edit) return;
      // A command that exits nonzero can still have changed source.
      if (edit.kind === 'shell') {
        turn.pendingShells--;
        snapshotReceipt();
        return;
      }
      if (event.isError !== false) return;
      if (!edit.paths.length) {
        // Capture a pathless patch now so reconciliation can distinguish these unverified
        // bytes from a later save. Malformed paths or no observed change remain untracked.
        const malformed = edit.fields.paths !== undefined && !Array.isArray(edit.fields.paths);
        if (malformed || !snapshotReceipt()) turn.untrackedNativeEdit = true;
        return;
      }
      const root = resolve(cwd);
      for (const rawPath of edit.paths) {
        const target = typeof rawPath === 'string' && rawPath ? resolve(root, rawPath) : root;
        const path = relative(root, target);
        const key = path.split(sep).join('/');
        const inside = path !== '' && pathContains({ root, target }, { separator: sep, caseSensitive: process.platform !== 'win32' });
        const limit = inside ? sourceLimit(key) : undefined;
        const content = limit ? fileAtReceipt(cwd, path, limit) : undefined;
        const expected = declaredEdit(edit, turn.observed[key]);
        if (content === undefined || (expected !== undefined && expected !== content)) {
          turn.nativeWrites.delete(key);
          turn.untrackedNativeEdit = true;
        } else {
          noteReceipt(turn, key, content, expected === undefined);
        }
      }
    } };
  }

  function observe(turn: ActiveTurn, change: Change, attributed: boolean) {
    if (!attributed) {
      turn.foreign.add(change.path);
      return;
    }
    const first = turn.recorded.get(change.path);
    const unverified = change.unverified || first?.unverified;
    turn.recorded.set(change.path, { ...change, ...(unverified ? {
      unverified, before: turn.initial[change.path] ?? null,
    } : { before: first ? first.before : change.before }) });
  }

  function reconcileDisk(turn: ActiveTurn, files: Files, canAttribute: boolean) {
    // Verify the latest receipt against the disk at this transaction boundary.
    // A receipt must never be reused to claim bytes from a later owner save.
    if (!canAttribute && turn.nativeWrites.size) turn.untrackedNativeEdit = true;
    for (const change of changedFiles(turn.last, files)) {
      const reported = turn.nativeWrites.get(change.path);
      observe(turn, { ...change, ...(reported?.unverified ? { unverified: true } : {}) },
        canAttribute && reported !== undefined && reported.after === change.after);
    }
    for (const [path, { after, unverified }] of turn.nativeWrites) {
      const before = Object.hasOwn(turn.last, path) ? turn.last[path] : null;
      const current = Object.hasOwn(files, path) ? files[path] : null;
      if (canAttribute && current !== after) {
        // Keep the known AI intent, never the foreign bytes, and block every
        // inverse if the reported write and the observed disk state disagree.
        observe(turn, { path, before, after, ...(unverified ? { unverified } : {}) }, true);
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
      // An unfinished command can have changed files before this save. Capture
      // those bytes separately so advancing the checkpoint doesn't lose them.
      if (turn.pendingShells) noteUnverifiedChanges(turn, before);
      reconcileDisk(turn, before, group.size === 1);
      for (const change of result.changes) observe(turn, change, turn.turnId === actor);
      turn.last = result.files;
      turn.observed = { ...result.files };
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
        if (running.pendingShells) noteUnverifiedChanges(running, source.files);
        reconcileDisk(running, source.files, group.size === 1);
        running.last = source.files;
        running.observed = { ...source.files };
        running.generation = source.revision.generation;
      }
      changes = [...turn.recorded.values()].sort((a, b) => a.path.localeCompare(b.path)).flatMap(change =>
        turn.foreign.has(change.path) ? [{ ...change, interleaved: true as const }] :
          change.before === change.after ? [] : [change]);
      if (turn.untrackedNativeEdit) {
        // An engine wrote files without a usable receipt (blind shell, path-less patch, oversize
        // snapshot). Rebuild the revision from the real bytes: turn start versus turn end. They are
        // unverified (no receipt vouches for authorship), so Undo asks first, and any path the owner
        // or another turn also saved stays interleaved and conflicts instead of being clobbered.
        const known = new Set(changes.map(change => change.path));
        const actual = changedFiles(turn.initial, source.files).filter(change => !known.has(change.path)).map(change =>
          ({ ...change, unverified: true as const, ...(turn.foreign.has(change.path) ? { interleaved: true as const } : {}) }));
        if (actual.length) {
          changes = [...changes, ...actual].sort((a, b) => a.path.localeCompare(b.path));
          delete turn.untrackedNativeEdit;
        }
      }
    } catch (error) {
      if (turn.untrackedNativeEdit || turn.nativeWrites.size || turn.pendingShells) {
        await locked(id, async () => persist(id, [{ turnId, at: turn.at, changes: [], untrackedNativeEdit: true }, ...await list(id)]));
      }
      throw error;
    } finally {
      group.delete(turn);
      if (!group.size) active.delete(id);
    }
    const untracked = turn.untrackedNativeEdit ? { untrackedNativeEdit: true as const } : {};
    if (changes.length || turn.untrackedNativeEdit) {
      await locked(id, async () => persist(id, [{ turnId, at: turn.at, changes, previewRepair: turn.previewRepair, ...untracked }, ...await list(id)]));
    }
    return { ...source, changes, ...untracked };
  }

  // jini-first: glue — adapt the persisted Jenzi journal, bind owner approval and save through workspace CAS.
  async function undo(id: string, turnId: string, signal: AbortSignal, read: () => Promise<WorkspaceSource>,
    apply: (source: WorkspaceSource, patch: Files) => Promise<WorkspaceSnapshot>,
    approve?: (paths: string[]) => boolean): Promise<WorkspaceUndo> {
    return locked(id, async () => {
      signal.throwIfAborted();
      const turns = await list(id);
      const record = turns.find(turn => turn.turnId === turnId && !turn.undone);
      if (!record) throw new ToolInputError({ message: 'This AI turn is not available to undo.' });
      if (record.untrackedNativeEdit) throw new ToolInputError({ message: untrackedMessage });
      const source = await read();
      const receipt = { turnId, changes: record.changes.map(({ path, ...change }) => ({ id: path, ...change })) };
      const current = new Map(receipt.changes.map(({ id }) =>
        [id, Object.hasOwn(source.files, id) ? source.files[id] : null] as const));
      let plan = planTurnUndo({ receipt, current });
      if (plan.status === 'confirm') {
        const paths = [...plan.paths].sort();
        if (!approve?.(paths)) return { conflicts: [], needsDelete: [], confirmationRequired: paths };
        plan = planTurnUndo({ receipt, current, approvedUnverifiedPaths: paths });
      }
      if (plan.status === 'blocked') return { conflicts: [...new Set(plan.conflicts)].sort(), needsDelete: [] };
      if (plan.status === 'confirm') return { conflicts: [], needsDelete: [], confirmationRequired: [...plan.paths].sort() };
      const patch = Object.fromEntries(plan.writes.map(({ path, after }) => [path, after]));
      const workspace = plan.writes.length ? await apply(source, patch) : undefined;
      record.undone = true;
      await persist(id, turns);
      return { conflicts: [], needsDelete: [...plan.needsDelete], workspace };
    });
  }
  function deletionFacts(id: string, turnId: string | undefined, paths: string[]) {
    const turn = [...(active.get(id) ?? [])].find(item => item.turnId === turnId);
    return {
      // Undo restores the state before the turn. A file created and deleted
      // in the same turn has no earlier contents to restore.
      undoAvailable: !!turn && !turn.untrackedNativeEdit && !turn.pendingShells
        && [...turn.recorded.keys(), ...paths].every(path => !turn.foreign.has(path)),
      createdThisTurn: !!turn && paths.every(path => {
        const change = turn.recorded.get(path);
        return change?.before === null && change.after !== null && !change.unverified && !turn.foreign.has(path);
      }),
    };
  }

  return { list, begin, committed, finish, undo, deletionFacts };
}
