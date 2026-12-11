import { RemixIcon } from '@jini-ai/ui';
import { Button } from '@jini-ai/ui-kit/react';
import { QRCodeCanvas } from 'qrcode.react';
import type { PreviewHost } from './host.ts';
import { usePhonePreview } from './phone-preview.hooks';

const expoGoStores = [
  { name: 'App Store', href: 'https://apps.apple.com/app/expo-go/id982107779' },
  { name: 'Google Play', href: 'https://play.google.com/store/apps/details?id=host.exp.exponent' },
];

/**
 * The phone QR panel. With `autoStart`, it starts the phone preview on its own once the Expo download is approved.
 * `prompted` marks an agent landing: the panel offers Start and the owner decides whether to share on the network.
 */
export function PhonePreview({ id, needsExpoSdk, prompted, standalone, showStatus, autoStart, startPhone }: {
  id: string; needsExpoSdk?: boolean; prompted?: boolean; standalone?: boolean; showStatus?: boolean; autoStart?: boolean;
  startPhone: PreviewHost['startPhone'];
}) {
  const { preview, open, close, link } = usePhonePreview(id, startPhone, Boolean(autoStart && !needsExpoSdk));
  const showing = preview.state === 'starting' || preview.state === 'ready';
  const ready = preview.state === 'ready';
  return <section className={`phone-share${standalone ? ' phone-share-main' : ''}`} aria-label="Real phone preview">
    {standalone && <h2>Preview on your phone</h2>}
    {showStatus && <p className="phone-share-status" aria-live="polite">{`Phone link: ${link}`}</p>}
    <div className="phone-share-actions">
      <Button variant="secondary" disabled={Boolean(needsExpoSdk && !showing)} onPress={showing ? close : () => void open()}>
        <RemixIcon name={showing ? 'close-line' : 'qr-code-line'} size={16} />
        {showing ? 'Stop phone preview' : prompted ? 'Start phone preview' : standalone ? 'Show phone preview' : 'Open on a real phone'}
      </Button>
      {needsExpoSdk && !showing && <span>Approve the Expo download first.</span>}
    </div>
    {preview.state === 'starting' && <p role="status">Starting Expo on your local network…</p>}
    {(ready || standalone) && <div className={`phone-share-body${ready ? ' phone-share-with-qr' : ''}`}>
      {ready && <QRCodeCanvas value={preview.url} size={164} marginSize={4} level="M" role="img" aria-label="Phone preview QR code" />}
      <div>
        <p><strong>{ready ? 'Scan to open this app in Expo Go' : 'The QR code appears here when Expo is ready'}</strong></p>
        <p>Install Expo Go first: {expoGoStores.map(({ name, href }, index) => <span key={name}>{index ? ' · ' : ''}
          <a href={href} target="_blank" rel="noopener noreferrer">{name}</a></span>)}</p>
        <p>On Android, scan the code from the Expo Go app. On iPhone, use the Camera app.</p>
        <p>Use the same Wi-Fi as this computer.</p>
        <p>Android works without an Expo account. An iPhone needs the same Expo account in Expo Go and on this computer.</p>
        <p>Allow Jenzi or Node if the macOS firewall asks. Closing this panel stops the phone preview.</p>
      </div>
    </div>}
    {(preview.state === 'stopped' || preview.state === 'error') && <p role="alert" className="page-error">{preview.message}</p>}
  </section>;
}
