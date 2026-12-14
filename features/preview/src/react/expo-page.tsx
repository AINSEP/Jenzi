import { Button, Dialog } from '@jini-ai/ui-kit/react';
import { ExpoDownloadApproval } from './expo-approval';
import type { PreviewApp, PreviewHost } from './host.ts';
import { useExpoPhonePage, useWhatIsExpo } from './hooks.ts';
import { PhonePreview } from './phone-preview';
import { PreviewError } from './preview';

/** A small button that explains Expo to a beginner in the shared Jini modal (owner 12-10). */
export function WhatIsExpo() {
  const about = useWhatIsExpo();
  return <>
    <Button variant="secondary" onPress={about.show}>What is Expo?</Button>
    <Dialog open={about.open} title="What is Expo?" closeLabel="Close" onClose={about.close}>
      <p>Expo lets you build a real iPhone and Android app with React.</p>
      <p>Expo Go is a free phone app. It opens your app on your phone while you build it.</p>
      <p>An Expo account is optional for Android. You need one for iPhone, and to publish to the App Store or Google Play.</p>
    </Dialog>
  </>;
}

/** The Expo page body for one app: how to open it with Expo Go, then the phone QR panel and its link status. */
export function ExpoPhonePanel({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  if (host.appKind(app) === 'web') {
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
      <li>Scan the QR code below: from Expo Go on Android, or with the Camera app on iPhone. It opens this app in Expo Go.</li>
    </ol>
    <PhonePreview setupPending={preview.setupPending} sourceRevision={preview.sourceRevision} startPhone={host.startPhone} key={app.id} id={app.id} surface="expo" showStatus needsExpoSdk={preview.needsExpoSdk}
      autoStart={!preview.updating} />
  </>;
}
