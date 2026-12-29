import { EXTERNAL_MCP_DRIFT_COPY } from '@jini-ai/admin/screens/settings/external-mcp-drift-copy';
import { expect, it } from 'vitest';
import { describeRosterDrift } from '../src/react/roster-drift.ts';

const drift = (allowedToolNames: string) => describeRosterDrift({
  snapshot: { connections: [{ connectionId: 'shop', isPreset: false, refused: [], allowlistedButAbsent: [],
    writeAllowedButNotAllowlisted: [], admitted: [{ remoteName: 'lookup' }, { remoteName: 'order' }] }], configFailures: [] } as never,
  savedById: { shop: { enabled: true, allowedToolNames, transport: 'streamable_http' } as never },
  copy: EXTERNAL_MCP_DRIFT_COPY,
});

it('reports no removed tools for a server saved with every tool allowed', () => {
  expect(drift('*')).toEqual([]);
  // A real narrowing still shows.
  expect(drift('lookup').flatMap(connection => connection.entries.map(entry => entry.remoteName))).toEqual(['order']);
});
