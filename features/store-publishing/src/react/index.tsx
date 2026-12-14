import { useRef } from 'react';
import { Button, SecretInput } from '@jini-ai/ui-kit/react';
import { effects, type Store } from '../index.ts';
import { useStore } from './hooks';

export { stores, type Store, type StoreView } from '../index.ts';

export function StorePanel({ store, request }: { store: Store; request: Parameters<typeof useStore>[0] }) {
  const { view, busy, error, send } = useStore(request);
  const key = useRef<HTMLInputElement>(null);
  const title = store === 'google-play-publishing' ? 'Google Play' : 'Apple App Store';
  return <section className="site-transfer" aria-label={title}>
    <h2>{title}</h2>
    <p role="status">{view ? (view.version ? view.version + ' · ' + view.status : 'Disabled') : 'Loading…'}</p>
    {error && <p role="alert">No action confirmed. Refresh status before trying again.</p>}
    <Button disabled={busy} onPress={() => void send('status')}>Refresh status</Button>
    {view && <>
      {(['0.1.0', '0.1.1'] as const).filter(version => version !== view.version).map(version =>
        <Button key={version} disabled={busy} onPress={() => void send('select', { version })}>Use {version}</Button>)}
      {view.version && <>
        <Button disabled={busy} onPress={() => void send('disable')}>Disable</Button>
        <details><summary>Selected plugin guidance</summary><pre>{view.guidance}</pre></details>
        <p>{view.credential.accountRef} · {view.credential.ready ? 'Connected' : 'Key required'}</p>
        <form onSubmit={event => {
          event.preventDefault();
          if (busy || !key.current?.value) return;
          const value = key.current.value;
          key.current.value = '';
          void send('save', { value });
        }}>
          <SecretInput ref={key} disabled={busy} label="Synthetic store key" aria-label="Synthetic store key" autoComplete="off" required />
          <button type="submit" disabled={busy}>{view.credential.ready ? 'Rotate key' : 'Save key'}</button>
        </form>
        {view.credential.ready && <Button disabled={busy} onPress={() => void send('revoke')}>Revoke key</Button>}
        {view.next && <Button variant="primary" disabled={busy || error} onPress={() => void send('review')}>{effects[view.next]}</Button>}
      </>}
    </>}
  </section>;
}
