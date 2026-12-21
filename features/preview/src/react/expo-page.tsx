import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, Dialog, Select, Switch } from '@jini-ai/ui-kit/react';
import { buildName, buildProfiles, platformNames, profileNames, type ExpoPlatform, type ExpoProfile } from '../expo-readiness.ts';
import { useExpoChecks, useProfileReview } from './expo-readiness.hooks';
import { ExpoDownloadApproval } from './expo-approval';
import type { PreviewApp, PreviewHost } from './host.ts';
import { useCloudBuild, useExpoPhonePage, useExpoSection, useWhatIsExpo } from './hooks.ts';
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

const tabs = [
  { id: 'account', label: 'Account' },
  { id: 'development', label: 'Development builds' },
  { id: 'preview', label: 'Test builds' },
  { id: 'production', label: 'Store release' },
  { id: 'updates', label: 'Updates' },
  { id: 'notifications', label: 'Notifications' },
];

type ExpoProps = { app: PreviewApp; host: PreviewHost; storePath?: string; draft: (text: string) => void };
const questions: Record<string, string> = {
  development: 'Read expo-dev-client and check the requirements for a development build on Android and iPhone.',
  preview: 'Read eas-workflows and plan test builds for testers: an Android APK, and an iPhone build for registered devices.',
  production: 'Read eas-app-stores and check release readiness for Google Play and the App Store, including signing for each.',
  updates: 'Read eas-update and eas-update-insights and check Android runtime and channel compatibility.',
  notifications: 'Read expo-dev-client and check Android push notification setup, device permissions and Firebase requirements.',
};

export function ExpoPhonePanel({ app, host, storePath, draft }: ExpoProps) {
  if (host.appKind(app) === 'web') {
    return <p className="expo-page-none">{`${app.name} is a web app, so it has no Expo part to open on a phone.`}</p>;
  }
  return <ExpoSections key={app.id} app={app} host={host} storePath={storePath} draft={draft} />;
}

function ExpoSections({ app, host, storePath, draft }: ExpoProps) {
  const { section, select } = useExpoSection();
  return <>
    <TabBar tabs={tabs} activeId={section} ariaLabel="Expo tools" onChange={select} />
    <section className="expo-section" role="tabpanel" aria-label={tabs.find(tab => tab.id === section)?.label}>
      {section === 'account' && <ExpoPhoneBody app={app} host={host} />}
      {section !== 'account' && <AppChecks key={section} app={app} host={host} section={section} draft={draft} />}
      {section === 'development' && <>
        <h2>Build a development client</h2>
        <p>Use a development build for custom native modules or remote push notifications. Install <code>expo-dev-client</code> in your mobile project first.</p>
        <CloudBuild key={app.id} app={app} host={host} />
        <BuildProfile profile="development" />
        <p>Install the build on your phone: the APK on Android, or from the Expo build page on a registered iPhone. Start Expo with <code>npx expo start --dev-client</code> and scan its QR code. The Account tab uses Expo Go.</p>
      </>}
      {section === 'preview' && <>
        <h2>Share a test build</h2>
        <p>Internal distribution gives testers a build that runs without your computer. Android testers get an APK. iPhones must be registered before the build.</p>
        <BuildProfile profile="preview" />
        <p>Review access to the build link in Expo before you share it. Install the build and check the main tasks on a phone.</p>
      </>}
      {section === 'production' && <>
        <h2>Release to the app stores</h2>
        <p>For Android, check the package name, signing key and version code, and build an App Bundle. For iPhone, check the bundle identifier, Apple signing and build number.</p>
        <BuildProfile profile="production" />
        <p>Upload the bundle to an internal track in <a href="https://play.google.com/console/" target="_blank" rel="noopener noreferrer">Google Play Console</a>. Review the listing and tester feedback before a public release.</p>
        <h3>Then prepare for the App Store</h3>
        <p>For iPhone, arrange Apple Developer membership and signing, then test in <a href="https://appstoreconnect.apple.com/" target="_blank" rel="noopener noreferrer">TestFlight</a> before App Review.</p>
        {storePath && <a className="text-link" href={storePath}>Open the store rehearsal in Secrets</a>}
      </>}
      {section === 'updates' && <>
        <h2>Deliver compatible changes with EAS Update</h2>
        <ol className="expo-page-steps">
          <li>Configure expo-updates and make a build that includes your update channel and runtime version.</li>
          <li>Match the Android build’s runtime version and check the changes on the preview channel.</li>
          <li>Review the audience and rollback plan before publishing. Native changes need a new build.</li>
        </ol>
        <a className="text-link" href="https://docs.expo.dev/eas-update/getting-started/" target="_blank" rel="noopener noreferrer">Set up EAS Update</a>
      </>}
      {section === 'notifications' && <>
        <h2>Set up push notifications</h2>
        <ol className="expo-page-steps">
          <li>Use expo-notifications and an Android development build on a real phone. Expo Go cannot receive remote Android pushes.</li>
          <li>Match the Firebase project to your package name. Configure FCM credentials in Expo and keep private keys out of chat and source control.</li>
          <li>Request permission, register the device and send a test only to that device. For iPhone, configure Apple push credentials separately.</li>
        </ol>
        <a className="text-link" href="https://docs.expo.dev/push-notifications/push-notifications-setup/" target="_blank" rel="noopener noreferrer">Set up Expo push notifications</a>
      </>}
    </section>
  </>;
}

function AppChecks({ app, host, section, draft }: ExpoProps & { section: string }) {
  const { state, message, refresh } = useExpoChecks(app.id, host);
  const prompt = `Review this app’s saved mobile files using the Expo plugin. ${questions[section]} Give me a checklist only. Do not edit files, run commands, sign in, upload, send, publish or spend. Never request secret values.`;
  return <div className="expo-checks">
    <h2>Saved settings for {app.name}</h2>
    {message && <p role="status">{message}</p>}
    {state && <ul>
      <li>Expo project folder: {state.root}</li>
      <li>Android package name: {state.androidPackage ? 'present' : 'missing from app.json'}</li>
      <li>iPhone bundle identifier: {state.iosBundleIdentifier ? 'present' : 'missing from app.json'}</li>
      <li>EAS project ID: {state.projectId ? 'present' : 'missing from app.json'}</li>
      {section === 'development' && <li>expo-dev-client: {state.development ? 'declared' : 'missing from dependencies'}</li>}
      {section === 'updates' && <li>expo-updates: {state.updates ? 'declared' : 'missing from dependencies'}</li>}
      {section === 'notifications' && <li>expo-notifications: {state.notifications ? 'declared' : 'missing from dependencies'}</li>}
    </ul>}
    <div className="jini-page-actions">
      <Button variant="secondary" onPress={refresh}>Check again</Button>
      <Button variant="secondary" onPress={() => draft(prompt)}>Draft a review in chat</Button>
    </div>
  </div>;
}

const profiles = JSON.stringify({ build: buildProfiles }, null, 2);

/** One button starts the chosen Expo cloud build with the Expo token saved on the Secrets page. */
function CloudBuild({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  const { target, setTarget, build, usage, suggestTests, checked, setChecked, busy, error, ask, cancel, start, refresh } = useCloudBuild({ app, host });
  return <div className="expo-cloud-build">
    <h3>Start a cloud build</h3>
    <p>Expo builds your phone app in the cloud using the Expo access token saved on the Secrets page. iPhone and store builds also need signing credentials set up in your Expo account.</p>
    <Select label="Platform" value={target.platform} disabled={busy}
      options={Object.entries(platformNames).map(([value, label]) => ({ value, label }))}
      onValueChange={({ value }) => setTarget({ ...target, platform: value as ExpoPlatform })} />
    <Select label="Build type" value={target.profile} disabled={busy}
      options={Object.entries(profileNames).map(([value, label]) => ({ value, label }))}
      onValueChange={({ value }) => setTarget({ ...target, profile: value as ExpoProfile })} />
    <div className="jini-page-actions">
      <Button variant="primary" onPress={() => void ask()} disabled={busy}>Start cloud build</Button>
      {build && <Button variant="secondary" onPress={() => void refresh()} disabled={busy}>Check status</Button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {build && <p role="status">{`${platformNames[build.platform ?? 'android']} build ${build.status ?? 'started'}. `}
      <a className="text-link" href={build.url} target="_blank" rel="noopener noreferrer">Open the build on Expo</a>
      {build.installUrl && <> · <a className="text-link" href={build.installUrl} target="_blank" rel="noopener noreferrer">{build.profile === 'production' || build.platform === 'ios' ? 'Download the build file' : 'Install on your phone'}</a></>}
      {build.installUrl && build.platform === 'ios' && build.profile !== 'production' &&
        ' To install, open the build on Expo on your registered iPhone. The downloaded file cannot be installed by opening it.'}
    </p>}
    <Dialog open={usage !== undefined} title="Start an Expo cloud build?" closeLabel="Cancel" onClose={cancel}>
      <p>Expo will build {app.name} in the cloud.</p>
      <p>Platform: {platformNames[target.platform]}. Build: {buildName(target)}.</p>
      {suggestTests && <p>Want tests before you build? (unit, integration, e2e)</p>}
      <p>Builds used this month · {usage?.used} in this Jenzi profile (UTC). Other devices and tools are excluded.</p>
      <p>This uses your Expo build quota, and Expo may charge for it. Nothing is published to a store.</p>
      {usage?.pending && <>
        <p>Expo may have accepted the last request. Check your builds before spending credits again.</p>
        <Switch label="I checked expo.dev and confirmed no build is running for this app."
          checked={checked} onCheckedChange={({ checked }) => setChecked(checked)} />
      </>}
      <div className="jini-page-actions">
        <Button variant="primary" onPress={() => void start()} disabled={busy || (!!usage?.pending && !checked)}>Start build</Button>
      </div>
    </Dialog>
  </div>;
}

function BuildProfile({ profile }: { profile: ExpoProfile }) {
  const { message, review } = useProfileReview(profile);
  return <div className="expo-profile">
    <h3>Prepare the EAS Build profile</h3>
    <p>Review and merge the sample into your mobile project’s eas.json. Keep your existing profiles and exclude private files from the upload.</p>
    <label>Check your existing eas.json locally
      <input type="file" accept=".json" onChange={event => void review(event.currentTarget.files?.[0])} />
    </label>
    {message && <p role="status">{message}</p>}
    <details><summary>Example for build.{profile}</summary><pre>{JSON.stringify(buildProfiles[profile], null, 2)}</pre></details>
    <a className="text-link" download="eas.json" href={'data:application/json;charset=utf-8,' + encodeURIComponent(profiles)}>Download sample eas.json</a>
    <p>Check <a href="https://expo.dev/pricing" target="_blank" rel="noopener noreferrer">Expo plan limits</a> before you run this in a configured project. EAS Build uploads source and may use paid credits.</p>
    <code>eas build --platform android --profile {profile}</code>
    <p>If Expo cannot accept the build, review the Mac setup and any required downloads before choosing a local build.</p>
  </div>;
}

function ExpoPhoneBody({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  const { preview } = useExpoPhonePage({ app, host });
  return <>
    <h2>Use your Expo account</h2>
    <p>Enter your details only on Expo’s website. Then use <code>eas login</code> and <code>eas whoami</code> in your configured project to confirm the account before building.</p>
    <div className="jini-page-actions">
      <a className="text-link" href="https://expo.dev/login" target="_blank" rel="noopener noreferrer">Sign in to Expo</a>
      <a className="text-link" href="https://expo.dev/signup" target="_blank" rel="noopener noreferrer">Create an Expo account</a>
    </div>
    <PreviewError error={preview.error} />
    {preview.needsExpoSdk && <ExpoDownloadApproval host={host} key={app.id} id={app.id} />}
    <ol className="expo-page-steps">
      <li>Install Expo Go on your phone.</li>
      <li>Connect your phone to the same Wi-Fi as this computer.</li>
      <li>Scan the QR code below: from Expo Go on Android, or with the Camera app on iPhone. It opens this app in Expo Go.</li>
    </ol>
    <PhonePreview setupPending={preview.setupPending} sourceRevision={preview.sourceRevision} host={host} key={app.id} id={app.id} surface="expo" showStatus needsExpoSdk={preview.needsExpoSdk}
      assistantPhoneSession={preview.assistantPhoneSession}
      autoStart={!preview.updating} />
  </>;
}
