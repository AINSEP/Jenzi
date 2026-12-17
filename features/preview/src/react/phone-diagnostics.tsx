import { usePhoneDiagnostics } from './phone-diagnostics.hooks';
import { Button } from '@jini-ai/ui-kit/react';
import type { PhoneDevice } from '../contract.ts';
import type { PreviewHost } from './host.ts';

export function PhoneDiagnosticsPanel({ id, device, capture }: {
  id: string; device: PhoneDevice; capture: () => Promise<string | undefined>; host: PreviewHost;
}) {
  const { logs, error } = device.diagnostics;
  const { prepare, busy, notice, available } = usePhoneDiagnostics(id, device, capture);
  return <div className="phone-diagnostics">
    {error && <div role="alert"><strong>Phone error</strong><pre>{error}</pre></div>}
    <strong>Phone console</strong>
    <pre role="log" aria-label="Phone console">{logs || 'Waiting for console output…'}</pre>
    {!logs && device.platform === 'unknown' &&
      <p>Reopen this preview in Expo Go to connect the phone console.</p>}
    <div className="phone-share-actions">
      <Button variant="secondary" disabled={busy || !available} onPress={() => void prepare()}>Send to assistant</Button>
      {notice ? <strong role={notice.failed ? 'alert' : 'status'}>{notice.message}</strong>
        : <span>Prepares a draft with recent logs and a screenshot when available.</span>}
    </div>
  </div>;
}
