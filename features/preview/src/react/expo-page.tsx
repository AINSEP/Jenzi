import { ExpoDownloadApproval } from './expo-approval';
import type { PreviewApp, PreviewHost } from './host.ts';
import { useExpoPhonePage } from './hooks.ts';
import { PhonePreview } from './phone-preview';
import { PreviewError } from './preview';

/** The Expo page body for one app: how to open it with Expo Go, then the phone QR panel and its link status. */
export function ExpoPhonePanel({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  if (app.platform !== 'expo' && app.platform !== 'linked') {
    return <p className="expo-page-none">{`${app.name} is a web app, so it has no Expo part to open on a phone.`}</p>;
  }
  return <ExpoPhoneBody app={app} host={host} />;
}

function ExpoPhoneBody({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  const { preview } = useExpoPhonePage({ app, host });
  return <>
    <PreviewError error={preview.error} />
    {preview.needsExpoSdk && <ExpoDownloadApproval host={host} key={app.id} id={app.id} />}
    <ol className="expo-page-steps">
      <li>Install Expo Go on your phone.</li>
      <li>Connect your phone to the same Wi-Fi as this computer.</li>
      <li>Select Show phone preview, then scan the QR code with your phone’s camera to open this app in Expo Go.</li>
    </ol>
    <PhonePreview startPhone={host.startPhone} key={app.id} id={app.id} standalone showStatus needsExpoSdk={preview.needsExpoSdk} />
  </>;
}
