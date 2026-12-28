import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ByokConfig, ExecutionCardAgent, ExecutionConfig, ExecutionPort } from '@jini-ai/core/contracts/execution';
import { decodeSseStream } from '@jini-ai/core/primitives';
import { EXECUTION_NAMESPACE, reconcileExecutionConfigRefresh } from '@jini-ai/admin/shell/lib/execution-settings-ledger';
import { publishSettingsRefresh, subscribeToSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { useSettingsSlice, type SettingsSliceRefreshPort } from '@jini-ai/ui/panel-kit';
import { defaultExecution, settingsPath } from '../config.ts';
import { providerProbes } from './settings-credential.hooks.ts';

export { defaultExecution };

const refreshPort: SettingsSliceRefreshPort = {
  publish: ({ namespaces }) => publishSettingsRefresh(namespaces),
  subscribe: ({ listener }) => subscribeToSettingsRefresh(listener),
};

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : undefined);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? 'Could not load execution settings.');
  return value;
}

// jini-first: glue — Jini's execution ledger returns only the selected CLI's model and effort, so keep the
// others that this window already holds when a saved copy is read back.
export function reconcileKeepingCliPicks({ current, loaded }: { current: ExecutionConfig; loaded: ExecutionConfig }): ExecutionConfig {
  const next = reconcileExecutionConfigRefresh({ current, loaded });
  const { agentId } = next.localCli;
  function keep(held: Record<string, string> = {}, saved: Record<string, string> = {}) {
    const others = { ...held };
    if (agentId) delete others[agentId]; // The saved copy decides the selected CLI, including "no pick".
    return { ...others, ...saved };
  }
  return { ...next, localCli: { agentId,
    modelByAgentId: keep(current.localCli.modelByAgentId, next.localCli.modelByAgentId),
    reasoningByAgentId: keep(current.localCli.reasoningByAgentId, next.localCli.reasoningByAgentId) } };
}

// Project only non-secret fields across the autosave boundary.
function nonSecret(config: ExecutionConfig) {
  const { providerId, protocol, baseUrl, model, maxTokens } = config.byok;
  const { agentId, modelByAgentId, reasoningByAgentId } = config.localCli;
  return { mode: config.mode, byok: { providerId, protocol, baseUrl, model, maxTokens, apiKey: '' },
    localCli: { agentId, modelByAgentId, reasoningByAgentId } };
}

export function useExecutionSettings() {
  // Jini coalesces edits for 600ms before its saveState changes to "saving".
  // Track the actual value passed to that queue, including the debounce interval.
  const pending = useRef<{ value: ExecutionConfig; saved: Promise<boolean>; finish: (ok: boolean) => void } | null>(null);
  const settings = useSettingsSlice({
    defaultValue: defaultExecution,
    load: () => request<ExecutionConfig>(settingsPath),
    async save({ next, previous }) {
      const edit = pending.current;
      let saved = false;
      try {
        const written = await request<string[]>(settingsPath, { next: nonSecret(next), previous: nonSecret(previous) });
        saved = true;
        return written;
      } finally {
        if (edit?.value === next) edit.finish(saved);
      }
    },
    namespaces: [EXECUTION_NAMESPACE], refreshPort,
    reconcileRefresh: reconcileKeepingCliPicks,
  });
  const onChange = useCallback((value: ExecutionConfig) => {
    pending.current?.finish(false);
    let finish!: (ok: boolean) => void;
    const saved = new Promise<boolean>(resolve => { finish = resolve; });
    pending.current = { value, saved, finish };
    settings.onChange(value);
  }, [settings.onChange]);
  const waitForSave = useCallback(async () => {
    const edit = pending.current;
    if (edit && !await edit.saved) throw new Error('The AI selection changed or could not be saved. Check the picker and try again.');
  }, []);
  useLayoutEffect(() => () => pending.current?.finish(false), []);
  return { ...settings, onChange, waitForSave };
}

type ListModels = NonNullable<ExecutionPort['listModels']>;

export function useByokModelDiscovery(config: ExecutionConfig, change: (next: ExecutionConfig) => void, canDiscover: boolean) {
  const { mode, byok: { providerId, protocol, baseUrl } } = config;
  const active = useRef<{ listModels: ListModels; config: ExecutionConfig; change: typeof change } | null>(null);
  const listModels = useMemo(() => {
    const load = providerProbes.listModels;
    if (!canDiscover || mode !== 'byok' || !load) return;
    let latestRequest = 0;
    return async function discover(request: ByokConfig) {
      const ticket = ++latestRequest;
      const models = await load(request);
      const current = active.current;
      // The owner may select a model or change providers while live discovery is in flight.
      if (current?.listModels === discover && ticket === latestRequest && models[0] &&
          request.providerId === providerId && request.protocol === protocol && request.baseUrl === baseUrl &&
          !current.config.byok.model.trim()) {
        current.change({ ...current.config, byok: { ...current.config.byok, model: models[0] } });
      }
      return models;
    };
  }, [canDiscover, mode, providerId, protocol, baseUrl]);
  useLayoutEffect(() => {
    active.current = listModels ? { listModels, config, change } : null;
    return () => { active.current = null; };
  }, [listModels, config, change]);
  return listModels;
}

type Inventory = { id: string; name: string; available: boolean; needsSetup?: boolean; unsupportedReason?: string;
  authStatus?: 'ok' | 'missing' | 'unknown'; models?: { id: string; label: string }[] };
type LocalAgent = ExecutionCardAgent & Pick<Inventory, 'available' | 'unsupportedReason'>;

async function streamInventory(rescan: boolean, signal: AbortSignal, onAgent: (row: LocalAgent) => void) {
  const response = await fetch('/api/tools/call', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ tool: 'agent.inventory', input: { rescan } }), signal,
  });
  const failure = 'Could not scan local CLIs.';
  if (!response.ok || !response.body) throw new Error(failure);
  const publish = (row: Inventory) => onAgent({ ...row, label: row.name, installed: row.available && !row.unsupportedReason });
  // An older inventory endpoint can still return a single, complete JSON snapshot.
  if (response.headers.get('content-type')?.startsWith('application/json')) {
    const rows: Inventory[] = await response.json();
    if (!Array.isArray(rows)) throw new Error(failure);
    rows.forEach(publish);
    return;
  }
  const source = response.body as ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>;
  let order: Map<string, number> | undefined;
  for await (const frame of decodeSseStream({ source })) {
    if (frame.event === 'end') {
      const { orderedIds = [] } = JSON.parse(frame.data);
      if (!Array.isArray(orderedIds) || !orderedIds.every(id => typeof id === 'string')) throw new Error(failure);
      order = new Map(orderedIds.map((id, index) => [id, index]));
    }
    if (frame.event === 'error') throw new Error(JSON.parse(frame.data).message || failure);
    if (frame.event === 'agent') publish(JSON.parse(frame.data));
  }
  if (!order) throw new Error(failure);
  return order;
}

type Rows = readonly LocalAgent[];
type Scan = { controller: AbortController; firstRows: Promise<Rows> };
type Snapshot = { scan: Scan } & ({ rows: Rows; pending: boolean } | { error: unknown });

/** Show ready cards immediately, but keep the scan open until the last CLI has reported. */
export function useLocalAgentInventory(enabled: boolean) {
  const active = useRef<Scan | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useLayoutEffect(() => () => {
    active.current?.controller.abort();
    active.current = null;
  }, [enabled]);

  const start = useCallback((rescan: boolean): Promise<Rows> => {
    const controller = new AbortController();
    let resolveFirst!: (rows: Rows) => void;
    let rejectFirst!: (error: unknown) => void;
    const firstRows = new Promise<Rows>((resolve, reject) => { resolveFirst = resolve; rejectFirst = reject; });
    const scan = { controller, firstRows };
    active.current?.controller.abort();
    active.current = scan;
    // A forced scan can queue behind a detached observer's probe. Retire its cards
    // immediately so the old CLI cannot be selected before the first fresh row.
    if (rescan) setSnapshot({ scan, rows: [], pending: true });
    const rows = new Map<string, LocalAgent>();
    const stillCurrent = () => active.current === scan && !controller.signal.aborted;
    void streamInventory(rescan, controller.signal, row => {
      if (!stillCurrent()) return;
      rows.set(row.id, row);
      const found = [...rows.values()];
      resolveFirst(found);
      setSnapshot({ scan, rows: found, pending: true });
    }).then(order => {
      if (!stillCurrent()) return;
      const found = [...rows.values()];
      // Live cards arrive as each CLI finishes. Use the final chat order only once the scan completes.
      if (order?.size) found.sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size));
      resolveFirst(found);
      setSnapshot({ scan, rows: found, pending: false });
    }, error => {
      rejectFirst(error);
      if (stillCurrent()) setSnapshot({ scan, error });
    });
    return firstRows;
  }, []);

  // ExecutionTab refreshes its existing Jini cards when the port changes. Hand it the latest
  // snapshot without launching another probe, polling, or replacing any of its controls.
  const inventory = useMemo((): Pick<ExecutionPort, 'detectLocalAgents' | 'rescanLocalAgents'> => ({
    detectLocalAgents() {
      const scan = active.current;
      if (!scan) return start(false);
      if (snapshot?.scan !== scan) return scan.firstRows;
      return 'rows' in snapshot ? Promise.resolve(snapshot.rows) : Promise.reject(snapshot.error);
    },
    rescanLocalAgents: () => start(true),
  }), [snapshot, start]);
  const current = enabled && snapshot && 'rows' in snapshot ? snapshot : undefined;
  // Jini collapses uninstalled cards. Name those engines without making them selectable.
  const unavailable = current?.rows.filter(row => !row.available).map(row => row.label) ?? [];
  const unsupported = current?.rows.filter(row => row.available && row.unsupportedReason) ?? [];
  const firstAvailable = current?.rows.find(row => row.installed)?.id;
  return { inventory, pending: current?.pending, unavailable, unsupported, firstAvailable };
}

/** The Jini tab rechecks discovery when the port changes. Only a matching committed key (not the draft) enables it. */
export function useExecutionPort(inventory: ReturnType<typeof useLocalAgentInventory>['inventory'],
  listModels: ReturnType<typeof useByokModelDiscovery>) {
  return useMemo(() => ({
    ...inventory, testConnection: providerProbes.testConnection,
    ...(listModels ? { listModels } : {}),
  }), [inventory, listModels]);
}
