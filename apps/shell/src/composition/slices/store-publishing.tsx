import { StorePanel, stores, type StoreView, type Store } from '@jenzi/store-publishing/react';
import { shellWindowId } from '../../shared/api';
import { useConfirmedAction } from './confirmation.hooks';
import { ShellToolConfirmation } from './chat';

function StoreSection({ id, store }: { id: string; store: Store }) {
  const review = useConfirmedAction(id);
  async function request(fields: Record<string, string>): Promise<StoreView> {
    const input = { ...fields, id, store, windowId: shellWindowId() };
    if (fields.action === 'review') return review.run('store.fixture', input, {
      open: 'Could not open the approval card.', incomplete: 'Refresh to check the last submission.',
    });
    const response = await fetch('/api/tools/call', { method: 'POST', mode: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool: 'store.fixture', input }) });
    if (!response.ok) throw new Error('Refresh the fixture status before continuing.');
    return response.json();
  }
  return <>
    <StorePanel store={store} request={request} />
    {review.confirmation && <ShellToolConfirmation key={review.confirmation.token} {...review.confirmation} onClose={review.close} />}
  </>;
}

export function StorePublishingPage({ id }: { id: string }) {
  return <section className="jini-page jenzi-ship" aria-label="Mobile store fixtures">
    <h1>Mobile store fixtures</h1>
    <p>Only local test consoles and synthetic keys are supported. Nothing is published.</p>
    {stores.map(store => <StoreSection key={store} id={id} store={store} />)}
  </section>;
}
