import { useEffect, useRef, useState } from 'react';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { watchSourcePushReceipt, type ShippingBackupPort, type SourcePushReceipt } from '@jenzi/shipping/react';
import { invoke, shellWindowId } from '../../shared/api';
import type { WindowEvent } from '../../shared/contracts';

function useSourcePushReceipt(id: string) {
  const [received, setReceived] = useState<{ id: string; receipt: SourcePushReceipt | null }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function watch() {
      try {
        const response = await fetch('/api/tools/call', { method: 'POST', signal,
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({ tool: watchSourcePushReceipt, input: { id, windowId: shellWindowId() } }) });
        if (!response.ok || !response.body) return;
        const source = response.body as ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>;
        for await (const frame of decodeSseStream({ source })) {
          if (frame.event === 'receipt' && !signal.aborted) setReceived({ id, receipt: JSON.parse(frame.data) });
        }
      } catch { /* Reconnect if the stream was interrupted while Ship is open. */ }
      if (!signal.aborted) retry = setTimeout(() => void watch(), 1000);
    }
    void watch();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [id]);
  return received?.id === id ? received.receipt ?? undefined : undefined;
}

export function useShippingPush(id: string) {
  const receipt = useSourcePushReceipt(id);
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
  return { port, confirmation, receipt, close: () => setConfirmation(undefined) };
}
