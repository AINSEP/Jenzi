import { usePhoneDiagnostics } from './phone-diagnostics.hooks';
import { Button } from '@jini-ai/ui-kit/react';
import type { PhoneDevice } from '../contract.ts';
import type { PreviewHost } from './host.ts';

export function PhoneDiagnosticsPanel({ id, device, capture }: {
  id: string; device: PhoneDevice; capture: () => Promise<string | undefined>; host: PreviewHost;
}) {
  const { logs, error } = device.diagnostics;
  const { prepare, busy, notice, available } = usePhoneDiagnostics(id, device.diagnostics, capture);
  return <div className="phone-diagnostics">
    {error && <div role="alert"><strong>Phone error</strong><pre>{error}</pre></div>}
    <strong>Phone console</strong>
    <pre role="log" aria-label="Phone console">{logs || 'Waiting for console output…'}</pre>
    {!logs && device.platform === 'unknown' &&
      <p>If the debugger stays disconnected, reopen Expo Go or attach a screenshot manually.</p>}
    <div className="phone-share-actions">
      <Button variant="secondary" disabled={busy || !available} onPress={() => void prepare()}>Send to assistant</Button>
      <span>Prepares a draft with the current phone screen and recent logs.</span>
    </div>
    {notice && <p role="status">{notice}</p>}
  </div>;
}
