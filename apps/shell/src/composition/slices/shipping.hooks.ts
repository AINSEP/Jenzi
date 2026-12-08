import { useEffect, useRef, useState } from 'react';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import type { ShippingBackupPort } from '@jenzi/shipping/react';
import { invoke, shellWindowId } from '../../shared/api';
import type { WindowEvent } from '../../shared/contracts';

export function useShippingPush(id: string) {
  const current = useRef<AbortController>(null);
  const [confirmation, setConfirmation] = useState<{ token: string; html: string }>();
  useEffect(() => () => current.current?.abort(), [id]);
  const port: ShippingBackupPort = {
    plan: ({ owner, repo, branch }) => invoke('shipping.push_plan', { id, windowId: shellWindowId(), repo: owner + '/' + repo, branch }),
    async push({ planId }) {
      const controller = new AbortController();
      current.current?.abort();
      current.current = controller;
      try {
        const response = await fetch('/api/tools/call', { method: 'POST', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({ tool: 'shipping.push', input: { id, planId, windowId: shellWindowId() } }) });
        if (!response.ok || !response.body) throw new Error('Ship could not open the source push.');
        // Chromium has iterable response bodies. The shell's DOM types omit DOM.AsyncIterable.
        const source = response.body as ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>;
        for await (const frame of decodeSseStream({ source })) {
          if (frame.event === 'window') {
            const event: WindowEvent = JSON.parse(frame.data);
            if (event.type === 'confirmation') setConfirmation(event.html ? { token: event.token, html: event.html } : undefined);
          }
          if (frame.event === 'error') throw new Error(JSON.parse(frame.data).error);
          if (frame.event === 'result') return JSON.parse(frame.data);
        }
        throw new Error('No push result returned. Check the GitHub branch before planning again.');
      } finally {
        if (current.current === controller) {
          current.current = null;
          setConfirmation(undefined);
        }
      }
    },
  };
  return { port, confirmation, close: () => setConfirmation(undefined) };
}
