// jini-first: glue — reads Jenzi's plugin switch tools out of a reply so the chat can offer to undo them.
import { foldDelegatedWrapperCalls, type AgentEvent } from '@jini-ai/chat/core';

export interface SwitchedOn { family: 'plugins' | 'agent_plugins'; id: string }

/** Plugins a reply switched on: successful enable calls, direct or through a delegated-tool wrapper. */
export function switchedOn(events: AgentEvent[]): SwitchedOn[] {
  const folded = foldDelegatedWrapperCalls({ events });
  const succeeded = new Set(folded.flatMap(event => event.kind === 'tool_result' && !event.isError ? [event.toolUseId] : []));
  const found = new Map<string, SwitchedOn>();
  for (const event of folded) {
    if (event.kind !== 'tool_use' || !succeeded.has(event.id)) continue;
    const input = event.input as { toolId?: unknown; input?: unknown; id?: unknown } | null | undefined;
    const tool = typeof input?.toolId === 'string' ? input.toolId : event.name.replace(/^mcp__.+?__/, '');
    const family = /^(plugins|agent_plugins)[._]enable$/.exec(tool)?.[1] as SwitchedOn['family'] | undefined;
    const args = (typeof input?.toolId === 'string' ? input.input : input) as { id?: unknown } | null | undefined;
    if (family && typeof args?.id === 'string') found.set(`${family}:${args.id}`, { family, id: args.id });
  }
  return [...found.values()];
}
