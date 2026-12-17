import { Button, TextField } from '@jini-ai/ui-kit/react';
import type { AndroidPhoneAction } from '../contract.ts';
import type { PreviewHost } from './host.ts';
import { useAndroidGesture, useAndroidPhone } from './android-phone.hooks';
import { PhoneDiagnosticsPanel } from './phone-diagnostics';

function Gestures({ busy, act }: { busy: boolean; act: (input: AndroidPhoneAction) => Promise<unknown> }) {
  const { point, setPoint, tap, swipe, text, setText } = useAndroidGesture();
  const fields = [['x', 'X'], ['y', 'Y'], ['toX', 'End X'], ['toY', 'End Y'], ['durationMs', 'Duration (ms)']] as const;
  return <details>
    <summary>Tap, swipe or type</summary>
    <p>Use screen pixels from the top left. Type only test data, never passwords.</p>
    <div className="phone-share-actions">
      {fields.map(([key, label]) => <TextField key={key} type="number" label={label} value={point[key]} disabled={busy}
        onValueChange={({ value }) => setPoint(previous => ({ ...previous, [key]: value }))} />)}
    </div>
    <div className="phone-share-actions">
      <Button variant="secondary" disabled={busy || !tap} onPress={() => { if (tap) void act({ action: 'tap', ...tap }); }}>Tap</Button>
      <Button variant="secondary" disabled={busy || !swipe} onPress={() => { if (swipe) void act({ action: 'swipe', ...swipe }); }}>Swipe</Button>
    </div>
    <div className="phone-share-actions">
      <TextField label="Test text" value={text} disabled={busy} onValueChange={({ value }) => setText(value)} />
      <Button variant="secondary" disabled={busy || !text} onPress={() => void act({ action: 'type', text })}>Type</Button>
    </div>
  </details>;
}

export function AndroidPhone({ id, sessionId, host }: { id: string; sessionId: string; host: PreviewHost }) {
  const { device, devices, choose, screen, logs, error, busy, act } = useAndroidPhone(id, sessionId, host);
  const capture = async () => (await act({ action: 'screenshot' }))?.screenshot;
  return <section className="phone-share-body phone-diagnostics" aria-label="Android via wireless debugging">
    <div className="phone-share-actions">
      <strong>Android via wireless debugging</strong>
      <Button variant="secondary" disabled={busy} onPress={() => void act({ action: 'list' })}>List Android phones</Button>
    </div>
    <p>Pair your phone with this computer using Wireless debugging. Real iPhones are not supported by adb. Use Expo Go above for iPhone.</p>
    {devices?.length === 0 && <p>No connected Android phones. Check Wireless debugging, then list phones again.</p>}
    {!!devices?.length && <div className="phone-share-actions">
      {devices.map((item, index) => <Button key={item.id} disabled={busy}
        variant={item.id === device?.id ? 'primary' : 'secondary'} onPress={() => choose(item.id)}>
        {item.name}{devices.length > 1 && ' · ' + (index + 1)}{item.enabled && ' · Enabled'}
      </Button>)}
    </div>}
    {device && <>
      <p>Opening this preview lets Jenzi and this app’s assistant see the screen and app logs, tap, swipe and type while Expo Go is in front. Hide private notifications first.</p>
      <div className="phone-share-actions">
        <Button variant="secondary" disabled={busy} onPress={() => void act({ action: 'open' })}>Open in Expo Go</Button>
        {device.enabled && <>
          <Button variant="secondary" disabled={busy} onPress={() => void act({ action: 'disconnect' })}>Disable control</Button>
          <Button variant="secondary" disabled={busy} onPress={() => void capture()}>Screenshot</Button>
          <Button variant="secondary" disabled={busy} onPress={() => void act({ action: 'logs' })}>Read logs</Button>
        </>}
      </div>
    </>}
    {busy && <span role="status">Contacting Android…</span>}
    {error && <p role="alert">{error}</p>}
    {device?.enabled && <>
      {screen && <img alt="Android screenshot" src={'data:image/png;base64,' + screen} />}
      <Gestures key={device.id} busy={busy} act={act} />
      <PhoneDiagnosticsPanel key={'report-' + device.id} id={id} host={host} capture={capture}
        device={{ ...device, platform: 'android', diagnostics: { logs } }} />
    </>}
  </section>;
}
