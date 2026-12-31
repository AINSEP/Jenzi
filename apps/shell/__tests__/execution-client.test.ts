import { expect, test } from 'vitest';
import { defaultExecution, settingsPath } from '@jenzi/ai-providers';
import { createExecutionClient } from '../src/composition/slices/execution-client';

test('settings and provider requests preserve methods, selection and stored-key discovery', async () => {
  const calls: unknown[] = [];
  const client = createExecutionClient({ fetch: async (url, init) => {
    calls.push([url, init?.method ?? 'GET', init?.body && JSON.parse(String(init.body))]);
    return Response.json({ ok: true, models: ['one'] });
  } });
  await client.load();
  await client.save(defaultExecution, defaultExecution);
  expect(await client.listModels?.({ ...defaultExecution.byok, apiKey: 'draft' })).toEqual(['one']);
  const { protocol, providerId, baseUrl, model } = defaultExecution.byok;
  expect(calls).toEqual([[settingsPath, 'GET', undefined], [settingsPath, 'POST', { next: defaultExecution, previous: defaultExecution }],
    ['/api/ai-providers/models', 'POST', { protocol, providerId, baseUrl, model, useAdminStoredCredential: true }]]);
});
