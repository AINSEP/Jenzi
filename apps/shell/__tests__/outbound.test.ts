import { afterEach, expect, it, vi } from 'vitest';
import { browserObservability, invoke } from '../src/shared/api';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('traces a failed tool POST with its own host and no page query', async () => {
  vi.stubGlobal('location', new URL('http://127.0.0.1:4321/settings?private=value'));
  const start = vi.spyOn(browserObservability, 'trackOutboundCall');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  await expect(invoke('workspace.apps', {})).rejects.toThrow('Failed to fetch');
  expect(start).toHaveBeenCalledWith({ method: 'POST', url: 'http://127.0.0.1:4321/api/tools/call' });
});
