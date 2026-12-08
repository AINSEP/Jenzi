import { useEffect, useRef, useState } from 'react';
import type { ConfirmationTransport } from './ports';
import './agy-approval.css';

/** Display the same server-rendered Jini card as Expo. Only this iframe can
 * answer its exact one-shot request. The preview iframe never sees the token. */
export function ToolConfirmationCard({ token, html, onClose, transport }: { token: string; html: string; onClose: () => void; transport: ConfirmationTransport }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const answer = useRef<(decision: 'approve' | 'deny') => void>(() => {});
  const closed = useRef(onClose);
  closed.current = onClose;
  const [height, setHeight] = useState(300);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current!;
    const controller = new AbortController();
    const windowId = transport.shellWindowId();
    let ready = false;
    let busy = false;
    answer.current = decision => {
      if (busy) return;
      busy = true;
      void transport.invoke('workspace.confirmation_answer', { token, windowId, decision }, controller.signal)
        .then(() => closed.current()).catch((failure: Error) => {
          if (controller.signal.aborted) return;
          setError(failure.message);
          busy = false;
        });
    };
    function receive(event: MessageEvent) {
      const sender = frame.current?.contentWindow;
      if (!sender || event.source !== sender || event.origin !== 'null' || event.data?.jsonrpc !== '2.0') return;
      const { method, params, id } = event.data;
      if (method === 'ui/initialize') {
        sender.postMessage({ jsonrpc: '2.0', id, result: {
          protocolVersion: params?.protocolVersion, hostCapabilities: {}, hostInfo: { name: 'Jenzi', version: '1' },
        } }, '*');
      } else if (method === 'ui/notifications/initialized') ready = true;
      else if (method === 'ui/notifications/size-changed' && ready && Number.isSafeInteger(params?.height) && params.height > 0) {
        setHeight(params.height);
      } else if (method === 'tools/call' && ready && params?.name === 'workspace.confirmation_answer'
        && params.arguments?.token === token && params.arguments?.windowId === windowId) {
        const decision = params.arguments.decision;
        if (decision === 'approve' || decision === 'deny') answer.current(decision);
      }
    }
    window.addEventListener('message', receive);
    element.showModal();
    return () => { controller.abort(); window.removeEventListener('message', receive); element.close(); };
  }, [token, transport]);

  return <dialog ref={dialog} className="jenzi-tool-confirmation" aria-label="Confirm action" onCancel={event => {
    event.preventDefault();
    answer.current('deny');
  }}>
    {error && <p role="alert">{error}</p>}
    <iframe ref={frame} title="Confirm action" sandbox="allow-scripts" srcDoc={html} style={{ height }} />
  </dialog>;
}
