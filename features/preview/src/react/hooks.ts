import { useEffect, useRef, useState, type RefObject } from 'react';
import type { PreviewHost } from './host.ts';

type CardMessage = {
  method: string; id: string | number;
  params?: { protocolVersion?: string; height?: number; name?: string; arguments?: { token?: unknown; decision?: unknown } };
};

function readCardMessage({ event, frame }: { event: MessageEvent; frame: RefObject<HTMLIFrameElement | null> }) {
  const sender = frame.current?.contentWindow;
  if (!sender || event.source !== sender || event.origin !== 'null' || event.data?.jsonrpc !== '2.0') return;
  return { sender, message: event.data as CardMessage };
}

function connectExpoApproval({ id, host, frame, setHeight, setHtml, setError, setAttempt }: {
  id: string; host: PreviewHost; frame: RefObject<HTMLIFrameElement | null>;
  setHeight: (height: number) => void; setHtml: (html?: string) => void;
  setError: (message: string) => void; setAttempt: (attempt: number) => void;
}) {
  const controller = new AbortController();
  const { signal } = controller;
  let ready = false;
  let busy = false;
  function answer({ params, result }: { params: CardMessage['params']; result: (value: unknown) => void }) {
    if (busy || params?.name !== 'workspace.expo_answer') return;
    const { token, decision } = params.arguments ?? {};
    if (typeof token !== 'string' || (decision !== 'download' && decision !== 'cancel')) return;
    busy = true;
    void host.answerExpoApproval(id, token, decision, signal).then(() => {
      result({});
      setHtml(undefined);
      setAttempt(0);
    }).catch((failure: Error) => {
      if (signal.aborted) return;
      setHtml(undefined);
      setAttempt(0);
      setError(failure.message);
    });
  }
  function receive(event: MessageEvent) {
    const card = readCardMessage({ event, frame });
    if (!card) return;
    const { sender, message: { method, params, id: requestId } } = card;
    const result = (value: unknown) => sender.postMessage({ jsonrpc: '2.0', id: requestId, result: value }, '*');
    if (method === 'ui/initialize') {
      result({ protocolVersion: params?.protocolVersion, hostCapabilities: {}, hostInfo: { name: 'Jenzi', version: '1' } });
    } else if (method === 'ui/notifications/initialized') {
      ready = true;
    } else if (method === 'ui/notifications/size-changed' && ready) {
      const height = params?.height;
      if (typeof height === 'number' && Number.isFinite(height)) setHeight(Math.max(120, Math.min(520, height)));
    } else if (method === 'tools/call' && ready) answer({ params, result });
  }
  window.addEventListener('message', receive);
  void host.requestExpoApproval(id, signal).then(({ html }) => {
    setHtml(html);
    if (!html) setAttempt(0);
  }).catch((failure: Error) => {
    if (signal.aborted) return;
    setError(failure.message);
    setAttempt(0);
  });
  return () => { controller.abort(); window.removeEventListener('message', receive); };
}

export function useExpoDownloadApproval({ id, host }: { id: string; host: PreviewHost }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [attempt, setAttempt] = useState(1);
  const [html, setHtml] = useState<string>();
  const [height, setHeight] = useState(300);
  const [error, setError] = useState('');
  useEffect(() => {
    if (attempt) return connectExpoApproval({ id, host, frame, setHeight, setHtml, setError, setAttempt });
  }, [host, id, attempt]);
  function retry() { setError(''); setAttempt(1); }
  return { frame, html, height, error, canRetry: !attempt, retry };
}
