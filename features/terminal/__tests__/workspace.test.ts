import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { publishTerminalAction, useWorkspaceTerminal, type TerminalPort } from '../src/react/hooks';

test('queued open, command, interrupt and exit all belong to the same terminal', async () => {
  const appId = 'notes';
  const listen = vi.fn<ReturnType<TerminalPort['connect']>['listen']>();
  const write = vi.fn(async () => ({ ok: true }));
  const port = {
    open: vi.fn(async () => ({ id: 'session', status: 'running' as const })),
    connect: () => ({ listen, close: vi.fn() }), close: async () => ({ ok: true }), write,
  };
  publishTerminalAction({ appId, action: 'open' });
  const page = hookView(() => useWorkspaceTerminal({ appId, port }), createElement, createRoot, flushSync);
  await vi.waitFor(() => expect(page.read().running).toBe(true));
  const [output, exit] = listen.mock.calls[0];
  flushSync(() => page.read().setCommand('status'));
  flushSync(() => page.read().submit());
  expect(page.read().command).toBe('');
  flushSync(() => output('\x1b[32mReady\x1b[0m'));
  expect(page.read().output).toBe('Ready');
  publishTerminalAction({ appId, action: 'interrupt' });
  flushSync(exit);
  expect(page.read().running).toBe(false);
  page.read().interrupt();
  expect(write.mock.calls).toEqual([['session', 'status\r'], ['session', '\x03']]);
  page.read().closeTerminal();
  await vi.waitFor(() => expect(page.read().session).toBeNull());
});
