import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { bindIntegrationsHooks } from '../src/react/hooks';

vi.mock('@jini-ai/ui/fetch-query', async original => ({
  ...await original<object>(), useInvalidate: () => vi.fn(),
}));

test('connector save survives reload, a rejected add keeps the roster and removal persists', async () => {
  const url = 'https://tools.invalid/mcp';
  const rows = new Map();
  const request = vi.fn(async ({ path }, { init }: { init?: RequestInit } = {}) => {
    const serverId = path.split('/').at(-1);
    if (init?.method === 'DELETE') {
      rows.delete(serverId);
      return { restartRequired: false };
    }
    if (init?.method !== 'PUT') return { servers: [...rows.values()] };
    if (serverId === 'extra') throw new Error('Unavailable');
    const server = { ...JSON.parse(String(init.body)), serverId, version: 1, args: [], envNames: [], oauth: { scopes: [] },
      allowedToolNames: [], writeAllowedToolNames: [] };
    rows.set(serverId, server);
    return { server };
  });
  const { useRoster } = bindIntegrationsHooks(request as never);
  const page = () => hookView(useRoster, createElement, createRoot, flushSync).read().dependencies.port;
  const roster = page();
  const add = (id: string) => roster.addSource({ fields: { id, label: 'Notes', url } } as never);
  expect(await add('notes')).toMatchObject({ ok: true });
  expect(await add('extra')).toMatchObject({ ok: false, message: expect.any(String) });
  const reopened = page();
  expect(await reopened.fetchSources()).toMatchObject([{ id: 'notes', fields: { url, transport: 'streamable_http' } }]);
  expect(await reopened.removeSource('notes')).toBe(true);
  expect(await page().fetchSources()).toEqual([]);
});
