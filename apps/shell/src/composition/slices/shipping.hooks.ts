import { useEffect, useState } from 'react';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { createRespawnPolicy } from '@jini-ai/sidecar/respawn-policy';
import { watchSourcePushReceipt, type CloudflarePort, type CloudflareStatus, type ShippingBackupPort, type SourcePushReceipt } from '@jenzi/shipping/react';
import { invoke, shellWindowId } from '../../shared/api';
import { useConfirmedAction } from './confirmation.hooks';

function useSourcePushReceipt(id: string) {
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
            if (frame.event === 'pages' && !signal.aborted) setPages({ id, result: JSON.parse(frame.data) });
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
  return { receipt: received?.id === id ? received.receipt ?? undefined : undefined, pagesReceipt: pages?.id === id ? pages.result : undefined };
}

export function useShippingPush(id: string) {
  const { receipt, pagesReceipt } = useSourcePushReceipt(id);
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
    async plan() {
      const plan = await invoke('shipping.publish_plan', { id, windowId: shellWindowId() });
      if (!('repository' in plan)) throw new Error('Unexpected Pages target.');
      return plan;
    },
    publish: (planId: string) => action.run<Awaited<ReturnType<typeof status>>>('shipping.publish', { id, planId }, {
      open: 'Ship could not open the Pages approval request.',
      incomplete: 'No publish result returned. Check GitHub Pages before planning again.',
    }),
    status,
  };
  const target = 'cloudflare-pages';
  const cloudflare: CloudflarePort = {
    connection: signal => invoke('shipping.cloudflare_connection', { id }, signal),
    save: input => invoke('shipping.cloudflare_save', { id, ...input }),
    async plan() {
      const plan = await invoke('shipping.publish_plan', { id, windowId: shellWindowId(), target });
      if (!('target' in plan)) throw new Error('Unexpected Pages target.');
      return plan;
    },
    publish: planId => action.run<CloudflareStatus>('shipping.publish', { id, target, planId }, {
      open: 'Ship could not open the Cloudflare review.', incomplete: 'No deployment result. Check Cloudflare status.',
    }),
    async status() {
      const status = await invoke('shipping.publish_status', { id, target });
      if (!('target' in status)) throw new Error('Unexpected Pages target.');
      return status;
    },
  };
  return { port, pages, receipt, cloudflare, pagesReceipt, confirmation: action.confirmation, close: action.close };
}
