import { expect, it, vi } from 'vitest';
import { providerRoutes, providerRoutesPrefix } from '../server/composition/provider-routes.ts';
import { presets } from '@jenzi/ai-providers';

const probe = vi.hoisted(() => vi.fn());
vi.mock('@jini-ai/agent-runtime', () => ({ listProviderModels: probe, testProviderConnection: probe }));

async function answer(path: string, record = vi.fn()) {
  const { id, protocol, baseUrl } = presets.find(row => row.protocol === 'anthropic')!;
  const routes = providerRoutes({
    credentials: { status: vi.fn(), save: vi.fn(), disconnect: vi.fn(), open: async () => ({ apiKey: 'fixture', baseUrl }) },
    operator: { id: 'fixture', roles: ['owner'] },
    reporter: { record } as never,
    host: { jsonBodyMaxBytes: 4096, reportInternalError: vi.fn(), context: { originPolicy: { isSameOrigin: () => true } } },
  });
  const route = routes.find(row => row.path === providerRoutesPrefix + path)!;
  const request = new Request('https://example.test' + route.path, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ providerId: id, protocol, baseUrl, model: 'fixture', useAdminStoredCredential: true }),
  });
  const response = await route.handler({ request, params: {} });
  expect(response.status).toBe(200);
  return response.json();
}

it.each(['models', 'test-connection'])('explains refused keys on %s and preserves other failures', async path => {
  probe.mockResolvedValueOnce({ ok: false, kind: 'timeout', detail: 'Timed out' });
  expect(await answer(path)).toMatchObject({ ok: false, message: 'Timed out' });
  probe.mockResolvedValueOnce({ ok: false, kind: 'auth_failed', detail: 'invalid x-api-key' });
  expect(await answer(path)).toMatchObject({ ok: false, message: 'The provider rejected the saved key. Check the key and save it again.' });
});

it.each(['upstream_unavailable', 'unknown'])('keeps the original %s category for diagnostics without recording provider detail', async kind => {
  const record = vi.fn(() => ({ errorId: 'incident' }));
  probe.mockResolvedValueOnce({ ok: false, kind, status: 502, detail: 'private fixture text' });
  const response = await answer('models', record);
  expect(record).toHaveBeenCalledWith(expect.objectContaining({
    error: expect.objectContaining({ cause: { kind, status: 502 } }),
  }));
  expect(JSON.stringify(record.mock.calls)).not.toContain('private fixture text');
  if (kind === 'upstream_unavailable') expect(JSON.stringify(response)).not.toContain('private fixture text');
});

it.each([
  ['test-connection', 402, 'Insufficient credits'],
  ['test-connection', 200, 'Expected smoke test reply "ok"; got "no"'],
  ['models', 400, 'Workspace is disabled'],
])('shows the reply of an unclassified %s answer with HTTP %i', async (path, status, detail) => {
  probe.mockResolvedValueOnce({ ok: false, kind: 'unknown', status, detail });
  const response = await answer(path, vi.fn(() => ({ errorId: 'incident' })));
  expect(response.message).toContain(detail.split('"')[0]);
});

it.each([
  ['test-connection', undefined, 'fetch failed'],
  ['models', 200, 'Unexpected token < in JSON at position 0'],
])('replaces a raw exception from %s with plain copy', async (path, status, detail) => {
  probe.mockResolvedValueOnce({ ok: false, kind: 'unknown', status, detail });
  const response = await answer(path, vi.fn(() => ({ errorId: 'incident' })));
  expect(response.message).toContain('The provider is unavailable.');
  expect(response.message).not.toContain(detail);
});
