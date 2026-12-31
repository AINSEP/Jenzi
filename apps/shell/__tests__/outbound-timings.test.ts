import { createBrowserObservabilityPort } from '@jini-ai/observability';
import { createTracedFetch } from '@jini-ai/ui/browser';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createObservability } from '../server/composition/observability.ts';
import { createObservabilityRoutes } from '../server/composition/observability-routes.ts';
import { browserObservabilityPath } from '../src/shared/paths.ts';

async function recordCalls(origin: string) {
  vi.stubGlobal('location', new URL(origin + '/settings?private=hidden-page'));
  const deliveries: number[] = [];
  const browser = createBrowserObservabilityPort({ path: browserObservabilityPath }, {
    fetch: async (_input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('origin', origin);
      headers.set('sec-fetch-site', 'same-origin');
      const response = await fetch(origin + browserObservabilityPath, { ...init, headers });
      deliveries.push(response.status);
      return response;
    },
  });
  const send = createTracedFetch({ observability: browser, fetch: vi.fn()
    .mockResolvedValueOnce(new Response('{}'))
    .mockRejectedValueOnce(Object.assign(new Error('hidden-detail'), { code: 'ECONNREFUSED' })) });
  try {
    await send('/api/tools/call?private=hidden-local', { method: 'POST' });
    await expect(send('https://outside.example.test/hidden-path?private=hidden-query', {
      method: 'POST', headers: { authorization: 'Bearer hidden-header' },
    })).rejects.toThrow('hidden-detail');
    await browser.flush();
    expect(deliveries.length).toBeGreaterThan(0);
    expect(deliveries.every(status => status >= 200 && status < 300)).toBe(true);
  } finally { browser.dispose(); }
}

async function outboundRows() {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-outbound-'));
  const server = createServer();
  vi.stubEnv('JENZI_TRACE_SQLITE', join(dir, 'trace.sqlite'));
  vi.stubEnv('JENZI_TRACE_SCENARIO', undefined);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test port');
    const origin = 'http://127.0.0.1:' + address.port;
    const obs = await createObservability(join(dir, 'data'));
    try {
      const routes = createObservabilityRoutes(origin, obs, 'fixture', () => []);
      server.on('request', (request, response) => { void routes.handle(request, response); });
      await recordCalls(origin);
      const report = await obs.traceReader!.readTimings();
      return report.rows.filter(row => row.kind === 'http.outbound');
    } finally { await obs.close(); }
  } finally {
    server.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
}

const outsideName = 'POST outside.example.test';

it('records one outside failure and keeps private request text out of the timing rows', async () => {
  const rows = await outboundRows();
  expect(rows.map(row => row.failed).sort()).toEqual([0, 1]);
  expect(rows.find(row => row.name === outsideName)?.failed).toBe(1);
  expect(JSON.stringify(rows)).not.toMatch(/hidden-|private=|\?/);
});

// The shared observability package does not record this yet; remove .fails when it does.
it.fails('names the local destination in the timing rows', async () => {
  expect(await outboundRows()).toContainEqual(expect.objectContaining({ name: 'POST 127.0.0.1', failed: 0 }));
});

// The shared observability package does not record this yet; remove .fails when it does.
it.fails('gives the refused reason for the outside failure', async () => {
  const outside = (await outboundRows()).find(row => row.name === outsideName);
  expect(outside?.failure?.reasons[0]?.text).toMatch(/refused/i);
});
