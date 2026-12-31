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

it.each(['upstream_unavailable', 'unknown'])('keeps the original %s category for diagnostics without copying provider detail', async kind => {
  const record = vi.fn(() => ({ errorId: 'incident' }));
  probe.mockResolvedValueOnce({ ok: false, kind, status: 502, detail: 'private fixture text' });
  const response = await answer('models', record);
  expect(record).toHaveBeenCalledWith(expect.objectContaining({
    error: expect.objectContaining({ cause: { kind, status: 502 } }),
  }));
  expect(JSON.stringify(record.mock.calls)).not.toContain('private fixture text');
  expect(JSON.stringify(response)).not.toContain('private fixture text');
});
