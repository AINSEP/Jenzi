import { useToolConfirmation } from './hooks';
import type { ConfirmationTransport } from './ports';
import './agy-approval.css';

/** Display the same server-rendered Jini card as Expo. Only this iframe can
 * answer its exact one-shot request. The preview iframe never sees the token. */
export function ToolConfirmationCard({ token, html, onClose, transport }: { token: string; html: string; onClose: () => void; transport: ConfirmationTransport }) {
  const { dialog, frame, answer, height, error } = useToolConfirmation({ token, onClose, transport });

  return <dialog ref={dialog} className="jenzi-tool-confirmation" aria-label="Confirm action" onCancel={event => {
    event.preventDefault();
    answer.current('deny');
  }}>
    {error && <p role="alert">{error}</p>}
    <iframe ref={frame} title="Confirm action" sandbox="allow-scripts" srcDoc={html} style={{ height }} />
  </dialog>;
}
