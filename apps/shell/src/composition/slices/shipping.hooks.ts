import { useEffect, useState } from 'react';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { createRespawnPolicy } from '@jini-ai/sidecar/respawn-policy';
import { watchSourcePushReceipt, type CloudflareStatus, type SourcePushReceipt } from '@jenzi/shipping/react';
import { shellWindowId } from '../../shared/api';
import { subscribeWorkspace } from '../../shared/workspace-events';

export function usePublishedUrls(id: string) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => subscribeWorkspace({ topic: 'published', id }, value => {
    if (Array.isArray(value)) setUrls(value.filter(url => typeof url === 'string' && url.startsWith('https://')));
  }), [id]);
  return urls;
}

export function useSourcePushReceipt(id: string) {
  const [published, setPublished] = useState<{ id: string; urls: string[] }>();
  const [pages, setPages] = useState<{ id: string; result: CloudflareStatus }>();
  const [received, setReceived] = useState<{ id: string; receipt: SourcePushReceipt | null }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const backoffScheduleMs = [1000, 2000, 4000, 8000];
    const backoff = createRespawnPolicy({ now: () => performance.now() }, {
      backoffScheduleMs, crashLoopMaxFailures: backoffScheduleMs.length + 1,
    });
    let retriesLeft = backoffScheduleMs.length;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function watch() {
      if (signal.aborted) return;
      try {
        const response = await fetch('/api/tools/call', { method: 'POST', signal,
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({ tool: watchSourcePushReceipt, input: { id, windowId: shellWindowId() } }) });
        if (!response.ok && response.status !== 429 && response.status < 500) return;
        if (response.ok && response.body) {
          const source = response.body as ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>;
          for await (const frame of decodeSseStream({ source })) {
            if (frame.event === 'published' && !signal.aborted) {
              const urls: unknown = JSON.parse(frame.data);
              if (Array.isArray(urls)) setPublished({ id, urls: urls.filter(url => typeof url === 'string' && url.startsWith('https://')) });
            }
            if (frame.event === 'pages' && !signal.aborted) setPages({ id, result: JSON.parse(frame.data) });
            if (frame.event !== 'receipt' || signal.aborted) continue;
            setReceived({ id, receipt: JSON.parse(frame.data) });
            // A live receipt frame restores the outage budget. Jini's rolling cap still
            // stops a stream that repeatedly opens and drops in quick succession.
            retriesLeft = backoffScheduleMs.length;
          }
        }
      } catch { /* Reconnect if the stream was interrupted while the app is open. */ }
      if (signal.aborted || retriesLeft === 0) return;
      const decision = backoff.recordFailure({ isPortConflict: false });
      if (decision.action === 'retry') {
        retriesLeft--;
        retry = setTimeout(() => void watch(), decision.delayMs);
      }
    }
    void watch();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [id]);
  return { urls: published?.id === id ? published.urls : [], receipt: received?.id === id ? received.receipt ?? undefined : undefined, pagesReceipt: pages?.id === id ? pages.result : undefined };
}
