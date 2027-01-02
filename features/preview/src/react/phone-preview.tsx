import { RemixIcon } from '@jini-ai/ui';
import { Button, Spinner } from '@jini-ai/ui-kit/react';
import { QRCodeCanvas } from 'qrcode.react';
import type { PreviewHost } from './host.ts';
import { PhoneDev } from './phone-dev';
import { useExpoPackages } from './expo-download.hooks.ts';
import { usePhonePreview } from './phone-preview.hooks';

const expoGoStores = [
  { name: 'App Store', href: 'https://apps.apple.com/app/expo-go/id982107779' },
  { name: 'Google Play', href: 'https://play.google.com/store/apps/details?id=host.exp.exponent' },
];

/** One plain failure message, with the incident reference kept small under it. */
function PhoneStartFailure({ message }: { message: string }) {
  const reference = /\s*\(error (ERR-[^)]+)\)/.exec(message);
  return <div role="alert" className="phone-share-failure">
    <p><strong>The phone preview did not start</strong></p>
    <p>{reference ? message.replace(reference[0], '') : message}</p>
    {reference && <small>Reference {reference[1]}</small>}
  </div>;
}

/**
 * The phone QR panel. With `autoStart`, it starts the phone preview on its own once the Expo download is approved.
 * `prompted` marks an agent landing: the panel offers Start and the owner decides whether to share on the network.
 */
export function PhonePreview({ id, sourceRevision, assistantPhoneSession, setupPending, needsExpoSdk, prompted, showStatus, autoStart, host, surface }: {
  assistantPhoneSession?: number;
  id: string; sourceRevision?: string; setupPending?: boolean; needsExpoSdk?: boolean; prompted?: boolean; showStatus?: boolean; autoStart?: boolean;
  host: PreviewHost; surface?: 'preview' | 'expo';
}) {
  const { preview, open, close, restart, clearCache, link } = usePhonePreview(id, host, Boolean(autoStart && !setupPending && !needsExpoSdk), surface, assistantPhoneSession);
  const starting = preview.state === 'starting';
  const downloading = useExpoPackages({ id, host, starting });
  const showing = starting || preview.state === 'ready';
  const ready = preview.state === 'ready';
  const failed = preview.state === 'error';
  const stale = ready && (preview.restartRequired || preview.previous && preview.revision !== sourceRevision);
  const refreshing = ready && !stale && sourceRevision && preview.revision && preview.revision !== sourceRevision;
  return <section data-checked-revision={ready ? preview.revision : undefined} className="phone-share phone-share-main" aria-label="Real phone preview">
    <h2>Preview on your phone</h2>
    {showStatus && <p className="phone-share-status" aria-live="polite">{`Phone link: ${stale ? 'earlier version' : link}`}</p>}
    {preview.state === 'error' && <PhoneStartFailure message={preview.message} />}
    <div className="phone-share-actions">
      <Button variant="secondary" disabled={Boolean((setupPending || needsExpoSdk) && !showing)} onPress={showing ? close : () => void open()}>
        <RemixIcon name={showing ? 'close-line' : failed ? 'refresh-line' : 'qr-code-line'} size={16} />
        {starting ? 'Cancel starting' : showing ? 'Stop phone preview' : failed ? 'Retry' : prompted ? 'Start phone preview' : 'Show phone preview'}
      </Button>
      {stale && <Button variant="secondary" onPress={restart}>Restart phone preview</Button>}
      {preview.state === 'error' && preview.busyPhone && <Button variant="secondary"
        onPress={() => void open(undefined, undefined, undefined, preview.busyPhone)}>
        Stop {preview.busyPhone.name} and start this app
      </Button>}
      {preview.state === 'error' && preview.lastGood && !needsExpoSdk &&
        <Button variant="secondary" onPress={() => void open(preview.lastGood)}>Open last checked version</Button>}
      {needsExpoSdk && !showing && <span>Waiting for the Expo download.</span>}
    </div>
    {stale && !preview.previous && <p role="status">This QR opens an earlier version. Restart to check your latest edits.</p>}
    {refreshing && <p role="status">Checking your latest edits on Android and iPhone…</p>}
    {starting && <div role="status" className="phone-share-starting">
      <Spinner label="Starting phone preview" />
      <div>
        <p><strong>{downloading.length ? `Downloading ${downloading.join(', ')} for this app…` : 'Starting… building the app for Android and iPhone'}</strong></p>
        <p>{downloading.length ? 'This happens once. Then the app is built for Android and iPhone.'
          : 'This can take a minute or two. The QR code appears here when both are ready.'}</p>
      </div>
    </div>}
    {!failed && <div className={`phone-share-body${ready ? ' phone-share-with-qr' : ''}`}>
      {ready && <QRCodeCanvas value={preview.url} size={164} marginSize={4} level="M" role="img" aria-label="Phone preview QR code" />}
      <div>
        {!starting && <p><strong>{stale ? 'Earlier version in Expo Go' : ready ? 'Scan to open this app in Expo Go' : 'The QR code appears here when the phone app is built'}</strong></p>}
        {ready && preview.previous && <p role="status">Showing the last checked phone version ({preview.previous.slice(0, 10)}). Your latest edits are still saved.</p>}
        {ready && preview.notice && <p role="status">{preview.notice}</p>}
        {ready && <p>Checked: the app builds for Android and iPhone.</p>}
        <p>Install Expo Go first: {expoGoStores.map(({ name, href }, index) => <span key={name}>{index ? ' · ' : ''}
          <a href={href} target="_blank" rel="noopener noreferrer">{name}</a></span>)}</p>
        <p>On Android, scan the code from the Expo Go app. On iPhone, use the Camera app.</p>
        <p>Use the same Wi-Fi as this computer.</p>
        <p>Android works without an Expo account. An iPhone needs the same Expo account in Expo Go and on this computer.</p>
        <p>Allow Jenzi or Node if the macOS firewall asks. Closing this panel stops the phone preview.</p>
      </div>
    </div>}
    {ready && preview.restartError && <p role="alert" className="page-error">{preview.restartError}</p>}
    {ready && preview.sessionId && <PhoneDev key={preview.sessionId} id={id} sessionId={preview.sessionId} devices={preview.devices ?? []}
      host={host} clearCache={clearCache} />}
    {preview.state === 'stopped' && <p role="alert" className="page-error">{preview.message}</p>}
  </section>;
}
