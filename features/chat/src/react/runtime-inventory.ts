import { resolveChatPaneSelection } from '@jini-ai/chat/react';
import type { AgentInventory, ChatInvoke } from '../contract.ts';

export type BlockedAgent = Pick<AgentInventory, 'id' | 'name'> & { reason: string };

function inventory(rows: AgentInventory[]) {
  const runnable: AgentInventory[] = [];
  const blocked: BlockedAgent[] = [];
  for (const row of rows) {
    if (!row.available) continue;
    const { name, id, models, defaultModel } = row;
    // The package picker also has its own eligibility rule. Never promote a row it rejects.
    const accepted = resolveChatPaneSelection({ agents: [row], requested: { agentId: id } }).agentId === id;
    if (row.unsupportedReason || !accepted) {
      blocked.push({ name, id, reason: row.unsupportedReason || 'The installed Jini picker cannot select this runtime.' });
      continue;
    }
    // With no structured resolution the picker takes the first concrete option on a fresh pick.
    const preferred = defaultModel && models?.find(model => model.id === defaultModel);
    runnable.push(preferred && models ? { ...row, models: [preferred, ...models.filter(model => model !== preferred)] } : row);
  }
  return { runnable, blocked };
}

/** Share the picker's one sweep with permissions, sign-in hints and transport preflight. */
export function createRuntimeAccess(invoke: ChatInvoke) {
  let snapshot = inventory([]);
  let generation = 0;
  const listeners = new Set<() => void>();
  async function load(rescan: boolean) {
    const current = ++generation;
    const rows = await invoke('agent.inventory', { rescan });
    if (current === generation) {
      snapshot = inventory(rows);
      for (const notify of listeners) notify();
    }
    return snapshot.runnable;
  }
  return {
    listAgents: () => load(false),
    rescanAgents: () => load(true),
    daemonOnline: async () => true,
    current: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export type RuntimeAccess = ReturnType<typeof createRuntimeAccess>;
