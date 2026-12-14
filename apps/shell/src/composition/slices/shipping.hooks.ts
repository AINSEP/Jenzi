import { useEffect, useState } from 'react';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { createRespawnPolicy } from '@jini-ai/sidecar/respawn-policy';
import { watchSourcePushReceipt, type ShippingBackupPort, type SourcePushReceipt } from '@jenzi/shipping/react';
import { invoke, shellWindowId } from '../../shared/api';
import { useConfirmedAction } from './confirmation.hooks';

function useSourcePushReceipt(id: string) {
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
            if (frame.event !== 'receipt' || signal.aborted) continue;
            setReceived({ id, receipt: JSON.parse(frame.data) });
            // A live receipt frame restores the outage budget. Jini's rolling cap still
            // stops a stream that repeatedly opens and drops in quick succession.
            retriesLeft = backoffScheduleMs.length;
          }
        }
      } catch { /* Reconnect if the stream was interrupted while Ship is open. */ }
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
  return received?.id === id ? received.receipt ?? undefined : undefined;
}

export function useShippingPush(id: string) {
  const receipt = useSourcePushReceipt(id);
  const action = useConfirmedAction(id);
  const port: ShippingBackupPort = {
    plan: ({ owner, repo, branch }) => invoke('shipping.push_plan', { id, windowId: shellWindowId(), repo: owner + '/' + repo, branch }),
    push: ({ planId }) => action.run('shipping.push', { id, planId }, {
      open: 'Ship could not open the source push.',
      incomplete: 'No push result returned. Check the GitHub branch before planning again.',
    }),
  };
  const status = () => invoke('shipping.publish_status', { id });
  const pages = {
    plan: () => invoke('shipping.publish_plan', { id, windowId: shellWindowId() }),
    publish: (planId: string) => action.run<Awaited<ReturnType<typeof status>>>('shipping.publish', { id, planId }, {
      open: 'Ship could not open the Pages approval request.',
      incomplete: 'No publish result returned. Check GitHub Pages before planning again.',
    }),
    status,
  };
  return { port, pages, receipt, confirmation: action.confirmation, close: action.close };
}
