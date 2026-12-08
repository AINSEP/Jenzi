import { useEffect, useRef, useState } from 'react';
import { Button } from '@jini-ai/ui-kit/react';
import type { PreviewHost } from './host.ts';

/** Host only the fixed server-rendered Jini approval card. App preview frames cannot answer it. */
export function ExpoDownloadApproval({ id, host }: { id: string; host: PreviewHost }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [attempt, setAttempt] = useState(1);
  const [html, setHtml] = useState<string>();
  const [height, setHeight] = useState(300);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!attempt) return;
    const controller = new AbortController();
    const { signal } = controller;
    let ready = false;
    let busy = false;
    function receive(event: MessageEvent) {
      const sender = frame.current?.contentWindow;
      if (!sender || event.source !== sender || event.origin !== 'null' || event.data?.jsonrpc !== '2.0') return;
      const { method, params, id: requestId } = event.data;
      const result = (value: unknown) => sender.postMessage({ jsonrpc: '2.0', id: requestId, result: value }, '*');
      if (method === 'ui/initialize') {
        result({ protocolVersion: params?.protocolVersion, hostCapabilities: {}, hostInfo: { name: 'Jenzi', version: '1' } });
      } else if (method === 'ui/notifications/initialized') {
        ready = true;
      } else if (method === 'ui/notifications/size-changed' && ready && Number.isFinite(params?.height)) {
        setHeight(Math.max(120, Math.min(520, params.height)));
      } else if (method === 'tools/call' && ready && !busy && params?.name === 'workspace.expo_answer') {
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
  }, [host, id, attempt]);

  return <div className="expo-download-approval">
    {error && <p role="alert">{error}</p>}
    {html ? <iframe ref={frame} title="Expo download approval" sandbox="allow-scripts" srcDoc={html} style={{ height }} />
      : !attempt && <Button variant="secondary" onPress={() => { setError(''); setAttempt(1); }}>Set up Expo preview</Button>}
  </div>;
}
