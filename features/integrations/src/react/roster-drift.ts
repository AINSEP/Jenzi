import { describeAdmissionDrift } from '@jini-ai/admin/screens/settings/external-mcp-connection-drift';
import { parseSavedToolNames } from '@jini-ai/admin/screens/settings/external-mcp-tool-drift';

// jini-first: glue — Jini reads a saved "*" (every tool allowed) as a tool name, so it reports all live tools of
// such a server as removed. This spells "*" out as the live names. todo#6275: delete once Jini honours "*".
export const describeRosterDrift: typeof describeAdmissionDrift = (input, options) => describeAdmissionDrift({
  ...input,
  savedById: Object.fromEntries(Object.entries(input.savedById).map(([id, saved]) => {
    if (!parseSavedToolNames({ value: saved.allowedToolNames }).includes('*')) return [id, saved];
    const live = input.snapshot?.connections.find(connection => connection.connectionId === id)?.admitted ?? [];
    return [id, { ...saved, allowedToolNames: live.map(tool => tool.remoteName).join(', ') }];
  })),
}, options);
