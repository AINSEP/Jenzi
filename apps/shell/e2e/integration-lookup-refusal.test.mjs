import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { tmpdir } from 'node:os';
import { ClientFacingError } from '@jini-ai/core/contracts/server';
import * as integrations from '@jenzi/integrations';

let refuse = false;
mock.module('@jenzi/integrations', { namedExports: { ...integrations, openIntegrationsStore(...args) {
  const store = integrations.openIntegrationsStore(...args);
  const find = store.repo.findByServerId.bind(store.repo);
  store.repo.findByServerId = async input => {
    if (refuse) throw new ClientFacingError({ apiError: { code: 'CONFLICT', message: 'The saved integrations are locked.' } });
    return find(input);
  };
  return store;
} } });
const { actionFixture } = await import('./action-fixture.mjs');

test('a refused integration lookup gives the assistant its code and reason and stores nothing', { timeout: 120_000 }, async t => {
  const app = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), sandbox: true });
  refuse = true;
  const outcome = await app.turn([{ toolId: 'external_mcp_save', input: { id: 'probe', label: 'Probe', transport: 'streamable_http',
    authMode: 'none', url: 'https://example.org/mcp' } }], undefined, { message: 'Propose adding this integration.' });
  const [result] = outcome.results;
  assert.match(JSON.stringify(result), /CONFLICT/, JSON.stringify(result));
  assert.match(JSON.stringify(result), /The saved integrations are locked\./);
  assert.equal(outcome.approvals, 0);
  refuse = false;
  const listed = await fetch(app.url + '/api/admin/v1/workspaces/local/mcp-servers', { headers: { ...app.sessionHeaders?.(), origin: app.url, 'sec-fetch-site': 'same-origin' } });
  assert.deepEqual((await listed.json()).servers, []);
});
