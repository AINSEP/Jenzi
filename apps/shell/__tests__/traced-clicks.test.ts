import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createObservability } from '../server/composition/observability.ts';

afterEach(() => vi.unstubAllGlobals());

it('writes the trace ID of a click into the server error log', async () => {
  let sent = '';
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/tools/call') sent = new Headers(init?.headers).get('traceparent') ?? '';
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  });
  const { invoke } = await import('../src/shared/api.ts');
  await invoke('workspace.apps', {});
  const dataDir = await mkdtemp(join(tmpdir(), 'jenzi-trace-'));
  const observability = await createObservability(dataDir);
  try {
    const record = () => observability.reporter.record({ error: new Error('boom'), step: 'Open app', operation: 'jenzi.tools' }, { tracker: 'skip' });
    observability.withTraceparent(sent, record);
    observability.withTraceparent('not-a-trace', record);
    const [traced, untraced] = observability.source().read().entries as { traceId?: string }[];
    expect(traced?.traceId).toMatch(/^[a-f0-9]{32}$/);
    expect(traced?.traceId).toBe(sent.split('-')[1]);
    expect(untraced?.traceId).toBeUndefined();
  } finally {
    await observability.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
