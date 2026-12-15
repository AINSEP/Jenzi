import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { maxTitleLength } from './logic.ts';
import type { BoardModel, BoardPort, BoardStore, Command, Feedback, Filter, Telemetry } from './types.ts';

type Input = Pick<BoardModel, 'board' | 'filter'>;
type HookActions = Omit<BoardModel, keyof Input | 'visible' | 'total' | 'completed' | 'progress'>;
type Integration = Input & HookActions;

/** Keep telemetry failures away from app control flow.
 * @param deliver - Optional user-supplied telemetry call.
 * @returns Nothing.
 */
export function isolate({ deliver }: { deliver: () => void }): void {
  try { deliver(); } catch { /* A reporting adapter cannot break the app. */ }
}

/** Coordinate request effects and retain actionable feedback.
 * @param deps - Injected ports, store and title normalization.
 * @returns Board snapshot, UI-local state, and intent handlers.
 */
export function useBoard({
  api, store, telemetry, normalize,
}: { api: BoardPort; store: BoardStore; telemetry: Telemetry; normalize: (input: { title: unknown }) => string | null }): Integration {
  const board = useSyncExternalStore(store.subscribe, store.read);
  const [filter, setFilter] = useState<Filter>('all');
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [loadError, setLoadError] = useState<Feedback | null>(null);
  const [actionError, setActionError] = useState<Feedback | null>(null);
  const inFlight = useRef(false);
  const writing = useRef(false);
  const readFailed = useRef(false);

  const execute = useCallback(async (operation: string, request: BoardPort['read']): Promise<void> => {
    const start = Date.now();
    let result: 'ok' | 'failed' = 'ok';
    try { store.accept(await request()); }
    catch (error) { result = 'failed'; throw error; }
    finally {
      isolate({ deliver: () => telemetry.observability.record({ operation, result, elapsedMs: Date.now() - start }) });
    }
  }, [store, telemetry]);

  const retry = useCallback(async (): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await execute('board.read', api.read);
      readFailed.current = false;
      setLoadError(null);
    } catch (error) {
      if (!readFailed.current) isolate({ deliver: () => telemetry.errors.capture(error, { operation: 'board.read' }) });
      readFailed.current = true;
      setLoadError({ tone: 'error', message: 'Couldn’t connect to the shared board.' });
    } finally { inFlight.current = false; }
  }, [api, execute, telemetry]);

  useEffect(() => {
    void retry();
    const timer = setInterval(() => void retry(), 1000);
    return () => clearInterval(timer);
  }, [retry]);

  const write = async (command: Command): Promise<boolean> => {
    if (writing.current) return false;
    writing.current = true;
    setPending(true);
    setActionError(null);
    try {
      await execute('board.' + command.type, () => api.write(command));
      setLoadError(null);
      return true;
    } catch (error) {
      isolate({ deliver: () => telemetry.errors.capture(error, { operation: 'board.' + command.type }) });
      setActionError({ tone: 'error', message: 'Change not saved. Try again when the board is connected.' });
      return false;
    } finally { writing.current = false; setPending(false); }
  };

  return {
    board, filter, setFilter, draft, setDraft, pending, feedback: loadError ?? actionError, retry,
    async add() {
      const title = normalize({ title: draft });
      if (!title) {
        setActionError({ tone: 'error', message: `Enter a task title of 1–${maxTitleLength} characters.` });
        return;
      }
      if (await write({ type: 'add', title })) { setDraft((current) => current === draft ? '' : current); setFilter('all'); }
    },
    async toggle(id) { await write({ type: 'toggle', id }); },
    async chooseTheme(id) { await write({ type: 'theme', id }); },
  };
}
