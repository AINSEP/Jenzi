import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@jini-ai/ui-kit/react';
import { invoke } from '../../shared/api';
import './agy-approval.css';

type Offer = { answer: (decision: 'approve' | 'cancel') => Promise<void> };

/** Pause the original send until the owner answers in the shell. No agent receives the token. */
export function useAgyApproval() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const request = useCallback(async (signal: AbortSignal) => {
    const { token } = await invoke('agent.agy_setup_offer', {}, signal);
    if (!token) return;
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: unknown) => {
        signal.removeEventListener('abort', abort);
        setOffer(null);
        if (error === undefined) resolve();
        else reject(error);
      };
      const abort = () => finish(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      setOffer({ async answer(decision) {
        try {
          await invoke('agent.agy_setup_answer', { token, decision }, signal);
          finish(decision === 'cancel' ? new Error('Antigravity setup canceled. Send again when you’re ready.') : undefined);
        } catch (error) { finish(error); }
      } });
    });
  }, []);
  return { offer, request };
}

export function AgyApprovalCard({ offer }: { offer: Offer }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const [answering, setAnswering] = useState(false);
  const title = useId();
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  function answer(decision: 'approve' | 'cancel') {
    if (busy.current) return;
    busy.current = true;
    setAnswering(true);
    void offer.answer(decision);
  }
  return <dialog ref={dialog} className="jenzi-agy-approval" aria-labelledby={title} data-testid="agy-setup-approval"
    onCancel={(event) => { event.preventDefault(); answer('cancel'); }}>
    <h2 id={title}>Let Antigravity use Jenzi tools?</h2>
    <p>Jenzi will register its app tools and AINSEP browser connector in your global Antigravity configuration.</p>
    <ul>
      <li><code>~/.gemini/config/mcp_config.json</code> gets the <code>jenzi</code> and <code>jenzi-ainsep</code> entries.</li>
      <li><code>~/.gemini/antigravity-cli/settings.json</code> grants access to tools under those two names.</li>
    </ul>
    <p>Your existing entries stay in place. Jenzi remembers your approval and continues this chat.</p>
    <div className="jenzi-agy-approval-actions">
      <Button variant="secondary" agentHandle={false} disabled={answering} onPress={() => answer('cancel')}>Cancel</Button>
      <Button agentHandle={false} disabled={answering} onPress={() => answer('approve')}>Allow once</Button>
    </div>
  </dialog>;
}
