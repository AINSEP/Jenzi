import { useEffect, useRef, useState } from 'react';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { ApiError, shellWindowId, toolResponseError } from '../../shared/api';
import type { WindowEvent } from '../../shared/contracts';

export function useConfirmedAction(id: string) {
  const current = useRef<AbortController>(null);
  const [confirmation, setConfirmation] = useState<{ token: string; html: string }>();
  useEffect(() => () => current.current?.abort(), [id]);
  async function run<T>(tool: 'store.fixture' | 'shipping.push' | 'shipping.publish' | 'settings.local_access.set', input: Record<string, string>,
    errors: { open: string; incomplete: string }): Promise<T> {
    const controller = new AbortController();
    current.current?.abort();
    current.current = controller;
    try {
      const response = await fetch('/api/tools/call', { method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ tool, input: { ...input, windowId: shellWindowId() } }) });
      if (!response.ok || !response.body) {
        if (tool !== 'settings.local_access.set') throw new Error(errors.open);
        const failure = await response.json();
        throw toolResponseError(failure, response.status, errors.open);
      }
      // Chromium has iterable response bodies. The shell's DOM types omit DOM.AsyncIterable.
      const source = response.body as ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>;
      for await (const frame of decodeSseStream({ source })) {
        if (frame.event === 'window') {
          const event: WindowEvent = JSON.parse(frame.data);
          if (event.type === 'confirmation') setConfirmation(event.html ? { token: event.token, html: event.html } : undefined);
        }
        if (frame.event === 'error') throw toolResponseError(JSON.parse(frame.data), response.status, errors.open);
        if (frame.event === 'result') return JSON.parse(frame.data);
      }
      throw new ApiError(errors.incomplete, response.status);
    } finally {
      if (current.current === controller) {
        current.current = null;
        setConfirmation(undefined);
      }
    }
  }
  return { run, confirmation, close: () => setConfirmation(undefined) };
}
