import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { withFileLock, writeFileAtomicAsync } from '@jini-ai/platform/fs';
import { changedFiles, type Files, type WorkspaceSnapshot, type WorkspaceSource, type WorkspaceTurn } from '../src/shared/contracts.ts';
import { reverseChanges, type ReversibleChange } from '../src/shared/reverse-changes.ts';

type Change = ReversibleChange & { interleaved?: true };
type ActiveTurn = {
  turnId: string; at: string; last: Files; generation: number;
  own: Map<string, ReversibleChange>; foreign: Set<string>;
};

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

  function begin(id: string, source: WorkspaceSource) {
    const turn: ActiveTurn = { turnId: randomUUID(), at: new Date().toISOString(), last: source.files,
      generation: source.revision.generation, own: new Map(), foreign: new Set() };
    let group = active.get(id);
    if (!group) active.set(id, group = new Set());
    group.add(turn);
    return turn.turnId;
  }

  function observe(turn: ActiveTurn, changes: ReversibleChange[], origin: 'own' | 'foreign' | 'unknown') {
    for (const change of changes) {
      if (origin === 'unknown' || origin === 'foreign' && turn.own.has(change.path)) turn.foreign.add(change.path);
      if (origin !== 'foreign') {
        const first = turn.own.get(change.path);
        turn.own.set(change.path, { ...change, before: first ? first.before : change.before });
      }
    }
  }

  function committed(id: string, before: Files, result: WorkspaceSource, actor?: string) {
    const group = active.get(id);
    if (!group) return;
    for (const turn of group) {
      // Reconcile native edits up to the transaction boundary, then attribute the
      // saved batch only to its author. Other turns and the owner are foreign.
      observe(turn, changedFiles(turn.last, before), group.size > 1 ? 'unknown' : 'own');
      observe(turn, result.changes, turn.turnId === actor ? 'own' : 'foreign');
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
        observe(running, changedFiles(running.last, source.files), group.size > 1 ? 'unknown' : 'own');
        running.last = source.files;
        running.generation = source.revision.generation;
      }
      changes = [...turn.own.values()].sort((a, b) => a.path.localeCompare(b.path)).flatMap(change =>
        turn.foreign.has(change.path) ? [{ ...change, interleaved: true as const }] :
          change.before === change.after ? [] : [change]);
    } finally {
      group.delete(turn);
      if (!group.size) active.delete(id);
    }
    if (changes.length) {
      await locked(id, async () => persist(id, [{ turnId, at: turn.at, changes }, ...await list(id)]));
    }
    return { ...source, changes };
  }

  async function undo(id: string, turnId: string, signal: AbortSignal, read: () => Promise<WorkspaceSource>,
    apply: (source: WorkspaceSource, patch: Files) => Promise<WorkspaceSnapshot>) {
    return locked(id, async () => {
      signal.throwIfAborted();
      const turns = await list(id);
      const record = turns.find(turn => turn.turnId === turnId && !turn.undone);
      if (!record) throw new ToolInputError({ message: 'This AI turn is not available to undo.' });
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
