// jini-first: glue — reads Jenzi's plugin switch tools out of a reply so the chat can offer to undo them.
import { foldDelegatedWrapperCalls, type AgentEvent } from '@jini-ai/chat/core';

export interface SwitchedOn { family: 'plugins' | 'agent_plugins'; id: string; name: string }
type Row = { id: string; enabled: boolean };

/** Whether a `.list` result (rows, or `{ plugins: rows }`) still has the plugin on. */
export function isStillOn(listed: unknown, id: string): boolean {
  const rows = (Array.isArray(listed) ? listed : (listed as { plugins?: Row[] } | null)?.plugins ?? []) as Row[];
  return rows.some(row => row.id === id && row.enabled);
}

// The bridge saves a tool's output as JSON text.
function outcome(content: string): { changed?: unknown; name?: unknown } | null {
  try { return JSON.parse(content); } catch { return null; }
}

/** Plugins a reply switched on: enable calls that changed one from off to on, direct or through a delegated-tool wrapper. */
export function switchedOn(events: AgentEvent[]): SwitchedOn[] {
  const folded = foldDelegatedWrapperCalls({ events });
  const succeeded = new Map(folded.flatMap(event =>
    event.kind === 'tool_result' && !event.isError ? [[event.toolUseId, event.content] as const] : []));
  const found = new Map<string, SwitchedOn>();
  for (const event of folded) {
    if (event.kind !== 'tool_use' || !succeeded.has(event.id)) continue;
    const input = event.input as { toolId?: unknown; input?: unknown; id?: unknown } | null | undefined;
    const tool = typeof input?.toolId === 'string' ? input.toolId : event.name.replace(/^mcp__.+?__/, '');
    const family = /^(plugins|agent_plugins)[._]enable$/.exec(tool)?.[1] as SwitchedOn['family'] | undefined;
    const args = (typeof input?.toolId === 'string' ? input.input : input) as { id?: unknown } | null | undefined;
    if (!family || typeof args?.id !== 'string') continue;
    const done = outcome(succeeded.get(event.id)!);
    if (done?.changed !== true) continue;
    found.set(`${family}:${args.id}`, { family, id: args.id, name: typeof done.name === 'string' && done.name ? done.name : args.id });
  }
  return [...found.values()];
}
