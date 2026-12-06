import { RemixIcon } from '@jini-ai/ui';
import { Button } from '@jini-ai/ui-kit/react';
import { QRCodeCanvas } from 'qrcode.react';
import { usePhonePreview } from './phone-preview.hooks';

export function PhonePreview({ id, needsExpoSdk, prompted }: { id: string; needsExpoSdk?: boolean; prompted?: boolean }) {
  const { preview, open, close } = usePhonePreview(id);
  const showing = preview.state === 'starting' || preview.state === 'ready';
  return <section className="phone-share" aria-label="Real phone preview">
    <div className="phone-share-actions">
      <Button variant="secondary" disabled={Boolean(needsExpoSdk && !showing)} onPress={showing ? close : () => void open()}>
        <RemixIcon name={showing ? 'close-line' : 'qr-code-line'} size={16} />
        {showing ? 'Stop phone preview' : prompted ? 'Start phone preview' : 'Open on a real phone'}
      </Button>
      {needsExpoSdk && !showing && <span>Approve the Expo download first.</span>}
    </div>
    {preview.state === 'starting' && <p role="status">Starting Expo on your local network…</p>}
    {preview.state === 'ready' && <div className="phone-share-body">
      <QRCodeCanvas value={preview.url} size={164} marginSize={4} level="M" role="img" aria-label="Phone preview QR code" />
      <div>
        <p><strong>Scan with your phone’s camera</strong></p>
        <p>Use the same Wi-Fi. The link helps you install Expo Go and open this app.</p>
        <p>Android works without an Expo account. Physical iPhones require the same Expo login in the CLI and on the phone.</p>
        <p>Allow Jenzi or Node if the macOS firewall asks. Closing this panel stops the link.</p>
      </div>
    </div>}
    {(preview.state === 'stopped' || preview.state === 'error') && <p role="alert" className="page-error">{preview.message}</p>}
  </section>;
}
