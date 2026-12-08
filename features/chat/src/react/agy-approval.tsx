import { Button } from '@jini-ai/ui-kit/react';
import { useAgyApprovalCard, type AgyApprovalOffer } from './hooks';
import './agy-approval.css';

export function AgyApprovalCard({ offer }: { offer: AgyApprovalOffer }) {
  const { dialog, answer, answering, title } = useAgyApprovalCard(offer);
  return <dialog ref={dialog} className="jenzi-agy-approval" aria-labelledby={title} data-testid="agy-setup-approval"
    onCancel={(event) => { event.preventDefault(); answer('cancel'); }}>
    <h2 id={title}>Let Antigravity use Jenzi tools?</h2>
    <p>Jenzi will register its app tools and AINSEP browser connector in your global Antigravity configuration.</p>
    <ul>
      <li><code>~/.gemini/config/mcp_config.json</code> gets the <code>jenzi</code> entry.</li>
      <li><code>~/.gemini/antigravity-cli/settings.json</code> grants access to tools under those two names.</li>
    </ul>
    <p>Your existing entries stay in place. Jenzi remembers your approval and continues this chat.</p>
    <div className="jenzi-agy-approval-actions">
      <Button variant="secondary" agentHandle={false} disabled={answering} onPress={() => answer('cancel')}>Cancel</Button>
      <Button agentHandle={false} disabled={answering} onPress={() => answer('approve')}>Allow once</Button>
    </div>
  </dialog>;
}
