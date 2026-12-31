import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { defaultExecution, useByokModelDiscovery } from '../src/react/hooks';

test('model discovery waits for a connected key and never replaces a newer manual choice', async () => {
  const results = Promise.withResolvers<string[]>();
  const client = { listModels: vi.fn(() => results.promise) };
  const change = vi.fn();
  let config = { ...defaultExecution, mode: 'byok' as const };
  let connected = false;
  const picker = hookView(() => useByokModelDiscovery(config, change, connected, client as never),
    createElement, createRoot, flushSync);
  expect(picker.read()).toBeUndefined();
  connected = true;
  picker.render();
  const loading = picker.read()!(config.byok);
  config = { ...config, byok: { ...config.byok, model: 'manual' } };
  picker.render();
  results.resolve(['suggested']);
  await expect(loading).resolves.toEqual(['suggested']);
  expect(change).not.toHaveBeenCalled();
});
