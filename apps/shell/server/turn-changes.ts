import { randomUUID } from 'node:crypto';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { pathContains } from '@jini-ai/core/primitives';
import { withFileLock, writeFileAtomicAsync } from '@jini-ai/platform/fs';
import { createNativeTurnCapture, planTurnUndo, type NativeEvidence, type TurnTreeRevision } from '@jini-ai/vibecoding/core';
import { binaryUndoMessage, changedFiles, type Assets, type Files, type WorkspaceSnapshot, type WorkspaceSource, type WorkspaceTurn, type WorkspaceUndo } from '../src/shared/contracts.ts';

type Change = WorkspaceTurn['changes'][number];
type Pending = { kind: 'shell' } | { kind: 'edit'; name: string; fields: Record<string, unknown>; paths: unknown[] };
type NativeToolEvent =
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; isError?: boolean };
type ActiveTurn = {
  turnId: string; at: string; previewRepair?: true;
  capture: ReturnType<typeof createNativeTurnCapture>;
  observed: Files;
  assets: Assets;
  binaryEdit?: true;
  pending: Map<string, Pending>;
};

const tree = ({ files, revision }: WorkspaceSource): TurnTreeRevision => ({ files, generation: revision.generation });
const pendingShell = (turn: ActiveTurn) => [...turn.pending.values()].some(operation => operation.kind === 'shell');

function observeAssets(turn: ActiveTurn, assets: Assets) {
  if (Object.keys(turn.assets).length !== Object.keys(assets).length ||
      Object.entries(assets).some(([path, { sha256 }]) => turn.assets[path]?.sha256 !== sha256)) {
    turn.binaryEdit = true;
  }
  turn.assets = assets;
}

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
  } catch (error) {
    // Missing, linked and non-text files are ordinary; a permission or disk failure is not.
    const { code } = error as NodeJS.ErrnoException;
    if (code && !['ENOENT', 'ENOTDIR', 'ELOOP', 'ERR_ENCODING_INVALID_ENCODED_DATA'].includes(code)) throw error;
    return undefined;
  }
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

export function createTurnChanges(location: (id: string) => string, maxTreeBytes: number,
  reporter?: Pick<ErrorReporter, 'record'>) {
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
    const turnId = randomUUID();
    const turn: ActiveTurn = { turnId, at: new Date().toISOString(), previewRepair,
      capture: createNativeTurnCapture({ turnId, initial: tree(source) }), observed: { ...source.files }, assets: source.assets ?? {}, pending: new Map() };
    let group = active.get(id);
    if (!group) active.set(id, group = new Set());
    group.add(turn);
    function snapshotEvidence(): NativeEvidence[] {
      const files: Files = {};
      let remaining = maxTreeBytes;
      try {
        for (const key of listSource()) {
          const limit = sourceLimit(key);
          const content = limit ? fileAtReceipt(cwd, key, Math.min(limit, remaining)) : undefined;
          if (content === undefined) return [{ kind: 'untracked' }];
          remaining -= Buffer.byteLength(content);
          files[key] = content;
        }
      } catch (error) {
        reporter?.record({ error: new Error('The source files could not be read after an edit.', { cause: error }), step: 'Capture edits from disk', operation: 'jenzi.workspace' });
        return [{ kind: 'untracked' }];
      }
      return changedFiles(turn.observed, files).map(({ path, after }) => ({ kind: 'unverified', path, after }));
    }
    function namedEvidence(edit: Extract<Pending, { kind: 'edit' }>): NativeEvidence[] {
      if (!edit.paths.length) {
        const evidence = Array.isArray(edit.fields.paths) || edit.fields.paths === undefined ? snapshotEvidence() : [];
        return evidence.length ? evidence : [{ kind: 'untracked' }];
      }
      const root = resolve(cwd);
      return edit.paths.map(rawPath => {
        const target = typeof rawPath === 'string' && rawPath ? resolve(root, rawPath) : root;
        const path = relative(root, target);
        const key = path.split(sep).join('/');
        const inside = path !== '' && pathContains({ root, target }, { separator: sep, caseSensitive: process.platform !== 'win32' });
        const limit = inside ? sourceLimit(key) : undefined;
        let content: string | undefined;
        try { content = limit ? fileAtReceipt(cwd, path, limit) : undefined; }
        catch (error) {
          reporter?.record({ error: new Error('An edited file could not be read.', { cause: error }), step: 'Capture edits from disk', operation: 'jenzi.workspace' });
        }
        const expected = declaredEdit(edit, turn.observed[key]);
        if (content === undefined) return { kind: 'untracked' };
        return { kind: expected === content ? 'verified' : 'unverified', path: key, after: content };
      });
    }
    return { turnId, observeNativeTool(event: NativeToolEvent) {
      if (!active.get(id)?.has(turn)) return;
      if (event.type === 'tool_use') {
        const operation = nativeOperation(event);
        if (operation && !turn.pending.has(event.id)) turn.pending.set(event.id, operation);
        return;
      }
      const operation = turn.pending.get(event.toolUseId);
      turn.pending.delete(event.toolUseId);
      if (!operation) return;
      const evidence = operation.kind === 'shell' ? snapshotEvidence() : event.isError === false ? namedEvidence(operation) : [];
      turn.capture.observe({ toolUseId: event.toolUseId, evidence });
      for (const entry of evidence) {
        if (entry.kind === 'untracked') continue;
        if (entry.after === null) delete turn.observed[entry.path];
        else turn.observed[entry.path] = entry.after;
      }
    } };
  }

  function committed(id: string, before: TurnTreeRevision, result: WorkspaceSource, actor?: string) {
    const group = active.get(id);
    if (!group) return;
    for (const turn of group) {
      turn.capture.committed({ before, source: tree(result), authorTurnId: actor,
        canAttribute: group.size === 1, pendingShell: pendingShell(turn) });
      turn.observed = { ...result.files };
      if (result.assets) observeAssets(turn, result.assets);
    }
  }

  async function finish(id: string, turnId: string, read: () => Promise<WorkspaceSource>) {
    const group = active.get(id);
    const turn = [...(group ?? [])].find(item => item.turnId === turnId);
    if (!group || !turn) return;
    const persistReceipt = async (receipt: ReturnType<typeof turn.capture.finish>) => {
      const changes: Change[] = receipt.changes.map(({ id: path, ...change }) => ({ path, ...change }))
        .filter(change => change.before !== change.after || change.interleaved);
      const untracked = receipt.untrackedChanges ? { untrackedNativeEdit: true as const } : {};
      const binary = turn.binaryEdit ? { binaryEdit: true as const } : {};
      if (changes.length || receipt.untrackedChanges || turn.binaryEdit) {
        await locked(id, async () => persist(id, [{ turnId, at: turn.at, changes, previewRepair: turn.previewRepair, ...untracked, ...binary }, ...await list(id)]));
      }
      return { changes, ...untracked, ...binary };
    };
    let source: WorkspaceSource;
    let receipt: ReturnType<typeof turn.capture.finish>;
    try {
      source = await read();
      observeAssets(turn, source.assets ?? {});
      const revision = tree(source);
      const canAttribute = group.size === 1;
      for (const running of group) {
        if (running !== turn) running.capture.checkpoint({
          source: revision, canAttribute, pendingShell: pendingShell(running),
        });
      }
      receipt = turn.capture.finish({ source: revision, canAttribute, pendingShell: turn.pending.size > 0 });
    } catch (error) {
      await persistReceipt(turn.capture.finish({ source: undefined }));
      throw error;
    } finally {
      group.delete(turn);
      if (!group.size) active.delete(id);
    }
    return { ...source, ...await persistReceipt(receipt) };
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
      if (record.binaryEdit) throw new ToolInputError({ message: binaryUndoMessage });
      const source = await read();
      const receipt = { turnId, changes: record.changes.map(({ path, ...change }) => ({ id: path, ...change })),
        ...(record.untrackedNativeEdit ? { untrackedChanges: true as const } : {}) };
      const current = new Map(receipt.changes.map(({ id }) =>
        [id, Object.hasOwn(source.files, id) ? source.files[id] : null] as const));
      let plan = planTurnUndo({ receipt, current });
      if (plan.status === 'confirm') {
        const paths = [...plan.paths].sort();
        if (!approve?.(paths)) return { conflicts: [], needsDelete: [], confirmationRequired: paths };
        plan = planTurnUndo({ receipt, current, approvedUnverifiedPaths: paths });
      }
      if (plan.status === 'blocked' && plan.untracked) throw new ToolInputError({ message: untrackedMessage });
      if (plan.status === 'blocked') return { conflicts: [...new Set(plan.conflicts)].sort(), needsDelete: [] };
      if (plan.status === 'confirm') return { conflicts: [], needsDelete: [], confirmationRequired: [...plan.paths].sort() };
      const patch = Object.fromEntries(plan.writes.map(({ path, after }) => [path, after]));
      const workspace = plan.writes.length ? await apply(source, patch) : undefined;
      record.undone = true;
      const done = { conflicts: [], needsDelete: [...plan.needsDelete], workspace };
      try { await persist(id, turns); }
      catch (error) {
        if (!workspace) throw error;
        reporter?.record({ error: error as Error, step: 'Save an undone turn', operation: 'jenzi.workspace' });
        return { ...done, warning: 'The files were restored, but Jenzi could not save this in the turn history.' };
      }
      return done;
    });
  }
  function deletionFacts(id: string, turnId: string | undefined, paths: string[]) {
    const turn = [...(active.get(id) ?? [])].find(item => item.turnId === turnId);
    const preview = turn?.capture.preview();
    return {
      undoAvailable: !!turn && !turn.binaryEdit && !pendingShell(turn) && Boolean(preview?.undoAvailable),
      createdThisTurn: Boolean(preview && paths.every(path => preview.createdPaths.includes(path) &&
        preview.receipt.changes.some(change => change.id === path && !change.unverified && !change.interleaved))),
    };
  }

  return { list, begin, committed, finish, undo, deletionFacts };
}
